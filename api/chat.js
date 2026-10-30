import { generateWithFallback } from '../lib/ai/providers.js';
import { readPrompt, requirePost, requireUser, reserveAIGeneration, respondWithAIError, styleInstructions } from '../lib/ai/http.js';
import { appendChatExchange, getChatMessages, releaseDailyUsage, saveChatExchange } from '../lib/supabase.js';

export default async function handler(req, res) {
  if (!requirePost(req, res)) return;
  const auth = await requireUser(req, res);
  if (!auth) return;
  const prompt = readPrompt(req.body, res);
  if (!prompt) return;
  const chatId = req.body?.chatId;
  let conversation = [];
  if (chatId !== undefined && chatId !== null && chatId !== '') {
    if (typeof chatId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(chatId)) {
      res.status(400).json({ error: 'Chat ID is invalid.' });
      return;
    }
    try {
      const savedMessages = await getChatMessages(auth.accessToken, chatId);
      if (!savedMessages) {
        res.status(404).json({ error: 'Chat not found.' });
        return;
      }
      let totalCharacters = 0;
      conversation = [];
      for (const message of savedMessages.slice(-12).reverse()) {
        const content = message.content.slice(0, 12000);
        if (totalCharacters + content.length > 24000) break;
        conversation.unshift({ role: message.role, content });
        totalCharacters += content.length;
      }
    } catch (error) {
      respondWithAIError(res, error);
      return;
    }
  }
  const usage = await reserveAIGeneration(auth, res);
  if (!usage) return;

  try {
    const result = await generateWithFallback({
      provider: 'groq',
      systemPrompt: `You are VidPrep AI, a helpful tutor and video creator assistant. Give accurate, clear answers. ${styleInstructions(req.body)}`,
      userPrompt: prompt,
      conversation
    });
    if (result.text.length > 20000) throw new Error('The generated reply exceeded the response size limit.');
    const savedChatId = chatId
      ? await appendChatExchange(auth.accessToken, chatId, prompt.slice(0, 120), prompt, result.text)
      : await saveChatExchange(auth.accessToken, prompt.slice(0, 120), prompt, result.text);
    res.status(200).json({
      ok: true,
      mode: 'chat',
      chatId: savedChatId,
      reply: result.text,
      provider: result.provider,
      usage,
      generatedAt: new Date().toISOString()
    });
  } catch (error) {
    try {
      await releaseDailyUsage(auth.id);
    } catch (releaseError) {
      console.error('[usage] Unable to release a failed AI request', releaseError);
    }
    respondWithAIError(res, error);
  }
}
