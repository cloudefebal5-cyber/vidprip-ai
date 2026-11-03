import { generateWithChain } from '../lib/ai/providers.js';
import { AI_MODELS } from '../lib/ai/config.js';
import { chatSystemPrompt, extractUrls, fetchPageText, isYouTubeUrl, looksLikeMath, readChatAttachments } from '../lib/ai/chat-context.js';
import { readPrompt, requirePost, requireUser, reserveAIGeneration, respondWithAIError, styleInstructions } from '../lib/ai/http.js';
import { appendChatExchange, getChatMessages, releaseDailyUsage, saveChatExchange } from '../lib/supabase.js';

export default async function handler(req, res) {
  if (!requirePost(req, res)) return;
  const auth = await requireUser(req, res);
  if (!auth) return;
  const prompt = readPrompt(req.body, res, 30000);
  if (!prompt) return;
  const attachments = readChatAttachments(req.body, res);
  if (attachments === false) return;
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
    const math = looksLikeMath(prompt);
    const urls = extractUrls(prompt);
    const youtube = urls.filter(isYouTubeUrl).slice(0, 1);
    const pages = await Promise.all(urls.filter((url) => !isYouTubeUrl(url)).slice(0, 2).map(fetchPageText));
    const media = attachments.map(({ mimeType, base64 }) => ({ mimeType, base64 }));
    youtube.forEach((fileUri) => media.push({ fileUri }));

    let userPrompt = prompt;
    const notes = [];
    for (const page of pages) {
      if (page.text) userPrompt += `\n\n[Content of ${page.url}${page.title ? ` — "${page.title}"` : ''}]\n${page.text}`;
      else notes.push(`The link ${page.url} could not be read (${page.error}); tell the user briefly and answer with what you can.`);
    }
    const useGemini = media.length > 0;
    // Files/videos need Gemini. Plain text tries Groq's 3 keys, then Gemini's 3 keys.
    const run = (withMedia) => useGemini
      ? generateWithChain([{ provider: 'gemini', media: withMedia, hasVision: true }], {
        systemPrompt: chatSystemPrompt(styleInstructions(req.body), { math, hasMedia: withMedia.length > 0, linkNotes: notes.join(' ') }),
        userPrompt,
        conversation
      })
      : generateWithChain([
        { provider: 'groq', models: math ? [...AI_MODELS.groqMath, ...AI_MODELS.groq] : undefined },
        { provider: 'gemini' }
      ], {
        systemPrompt: chatSystemPrompt(styleInstructions(req.body), { math, hasMedia: false, linkNotes: notes.join(' ') }),
        userPrompt,
        conversation
      });
    let result;
    try {
      result = await run(media);
    } catch (firstError) {
      // A private/unavailable YouTube video makes Gemini reject the whole request: retry without it.
      if (youtube.length && firstError?.code && firstError.code !== 'AI_NOT_CONFIGURED') {
        notes.push('The YouTube video could not be opened (it may be private or too long). Say so briefly.');
        result = await run(media.filter((item) => !item.fileUri));
      } else {
        throw firstError;
      }
    }
    if (result.text.length > 30000) throw new Error('The generated reply exceeded the response size limit.');
    const savedChatId = chatId
      ? await appendChatExchange(auth.accessToken, chatId, prompt.slice(0, 120), prompt.slice(0, 12000), result.text.slice(0, 20000))
      : await saveChatExchange(auth.accessToken, prompt.slice(0, 120), prompt.slice(0, 12000), result.text.slice(0, 20000));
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
