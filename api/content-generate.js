import { generateWithChain, parseJsonResponse } from '../lib/ai/providers.js';
import { readPrompt, requirePost, requireUser, reserveAIGeneration, respondWithAIError, styleInstructions } from '../lib/ai/http.js';
import { releaseDailyUsage, saveGeneratedHistory } from '../lib/supabase.js';

export default async function handler(req, res) {
  if (!requirePost(req, res)) return;
  const auth = await requireUser(req, res);
  if (!auth) return;
  const prompt = readPrompt(req.body, res);
  if (!prompt) return;

  const kind = req.body?.kind;
  if (!['short', 'long'].includes(kind)) {
    res.status(400).json({ error: 'Content kind must be "short" or "long".' });
    return;
  }

  const usage = await reserveAIGeneration(auth, res);
  if (!usage) return;

  try {
    const result = await generateWithChain([{ provider: 'gemini' }, { provider: 'groq' }, { provider: 'cloudflare' }], {
      systemPrompt: [
        `Create a complete ${kind === 'short' ? 'YouTube Short' : 'long-form video'} outline based on the topic.`,
        'Return only a JSON object with shape {"title":"string","sections":[{"title":"Hook","text":"..."},{"title":"Script","text":"..."},{"title":"Call to action","text":"..."},{"title":"Description","text":"..."},{"title":"Tags","text":"..."}]}.',
        'Make the script specific, useful, and ready for a creator to adapt. Do not claim facts not supported by the prompt.',
        styleInstructions(req.body)
      ].join(' '),
      userPrompt: prompt,
      jsonMode: true
    });
    const content = parseJsonResponse(result.text);
    if (
      typeof content.title !== 'string' ||
      !content.title.trim() ||
      content.title.length > 200 ||
      !Array.isArray(content.sections) ||
      content.sections.length < 3 ||
      content.sections.length > 12 ||
      content.sections.some((section) => (
        typeof section.title !== 'string' ||
        !section.title.trim() ||
        section.title.length > 120 ||
        typeof section.text !== 'string' ||
        !section.text.trim() ||
        section.text.length > 5000
      ))
    ) {
      throw new Error('The generated outline did not match the required content format.');
    }

    const historyId = await saveGeneratedHistory(
      auth.accessToken,
      auth.id,
      'content_history',
      content.title,
      { ...content, kind, provider: result.provider },
      kind
    );
    res.status(200).json({ ok: true, kind, ...content, id: historyId, provider: result.provider, usage });
  } catch (error) {
    try {
      await releaseDailyUsage(auth.id);
    } catch (releaseError) {
      console.error('[usage] Unable to release a failed AI request', releaseError);
    }
    respondWithAIError(res, error);
  }
}
