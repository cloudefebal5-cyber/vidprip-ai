import { AIError, generateWithChain, parseJsonResponse } from '../lib/ai/providers.js';
import { readChatAttachments } from '../lib/ai/chat-context.js';
import { readLinks, textChain, visionChain } from '../lib/ai/sources.js';
import { readPrompt, requirePost, requireUser, reserveAIGeneration, respondWithAIError, styleInstructions } from '../lib/ai/http.js';
import { releaseDailyUsage, saveGeneratedHistory } from '../lib/supabase.js';

export default async function handler(req, res) {
  if (!requirePost(req, res)) return;
  const auth = await requireUser(req, res);
  if (!auth) return;
  const attachments = readChatAttachments(req.body, res);
  if (attachments === false) return;
  const hasFiles = attachments.length > 0;
  const prompt = hasFiles && !(typeof req.body?.prompt === 'string' && req.body.prompt.trim())
    ? 'Create the video outline from the attached material.'
    : readPrompt(req.body, res);
  if (!prompt) return;

  const kind = req.body?.kind;
  if (!['short', 'long'].includes(kind)) {
    res.status(400).json({ error: 'Content kind must be "short" or "long".' });
    return;
  }

  const usage = await reserveAIGeneration(auth, res);
  if (!usage) return;

  try {
    const links = req.body?.readLinks === false ? { text: '', notes: [], urls: [] } : await readLinks(prompt);
    if (!hasFiles && !links.text && links.urls?.length && prompt.replace(/https?:\/\/\S+/g, '').trim().length < 10) {
      throw new AIError('I could not read that link. Type the topic, or attach a photo, and try again.', 'LINK_UNREADABLE', 422);
    }
    const media = attachments.map(({ mimeType, base64 }) => ({ mimeType, base64 }));
    const chain = media.length ? visionChain(media) : textChain({ first: 'gemini' });
    const result = await generateWithChain(chain, {
      systemPrompt: [
        `Create a complete ${kind === 'short' ? 'YouTube Short' : 'long-form video'} outline based on the topic.`,
        'Return only a JSON object with shape {"title":"string","sections":[{"title":"Hook","text":"..."},{"title":"Script","text":"..."},{"title":"Call to action","text":"..."},{"title":"Description","text":"..."},{"title":"Tags","text":"..."}]}.',
        'Make the script specific, useful, and ready for a creator to adapt. Do not claim facts not supported by the prompt.',
        media.length ? 'Base the outline on the attached photos/files.' : '',
        links.text ? 'Base the outline on the linked material that follows the topic.' : '',
        links.notes.join(' '),
        styleInstructions(req.body)
      ].filter(Boolean).join(' '),
      userPrompt: prompt + links.text,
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
