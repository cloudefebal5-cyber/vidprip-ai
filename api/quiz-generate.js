import { AIError, extractMediaText, generateWithChain, parseJsonResponse } from '../lib/ai/providers.js';
import { readChatAttachments } from '../lib/ai/chat-context.js';
import { readLinks, textChain } from '../lib/ai/sources.js';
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
    ? 'Create a useful study quiz from the attached material.'
    : readPrompt(req.body, res);
  if (!prompt) return;

  const count = Number(req.body?.count ?? 10);
  if (!Number.isInteger(count) || count < 1 || count > 40) {
    res.status(400).json({ error: 'Question count must be an integer from 1 to 40.' });
    return;
  }

  const usage = await reserveAIGeneration(auth, res);
  if (!usage) return;

  try {
    let sourceText = prompt;
    let sourceExtractionProvider = null;
    if (hasFiles) {
      const extraction = await extractMediaText(attachments.map(({ mimeType, base64 }) => ({ mimeType, base64 })));
      sourceText = [
        `Study material extracted from the attached photos/files:\n${extraction.text.slice(0, 20000)}`,
        `Additional instructions: ${prompt}`
      ].join('\n\n');
      sourceExtractionProvider = extraction.provider;
    }
    const links = req.body?.readLinks === false ? { text: '', notes: [], urls: [] } : await readLinks(prompt);
    if (links.text) sourceText += `\n\nStudy material from the links:${links.text}`;
    if (!hasFiles && !links.text && links.urls.length && prompt.replace(/https?:\/\/\S+/g, '').trim().length < 10) {
      throw new AIError('I could not read that link. Paste the text, or attach a photo, and try again.', 'LINK_UNREADABLE', 422);
    }
    const image = hasFiles || Boolean(links.text);

    const topicMode = !image && prompt.length <= 400;
    const startedAt = Date.now();
    const chain = textChain({ first: 'cloudflare' });
    const shape = '{"title":"string","subject":"string","questions":[{"q":"question","options":["A","B","C","D"],"correctIndex":0,"solution":"short explanation"}]}';
    let lastAIError = null;

    // Small batches (10 questions) are far more reliable than one 30-question answer.
    const makeBatch = async (n, part, parts, avoid) => {
      const system = [
        topicMode
          ? `The user wants a quiz about this topic: "${prompt}". EVERY question must be directly about this topic, using accurate general knowledge. Never switch to another subject.`
          : 'Create questions only from the supplied study material. Do not invent facts that are not in it.',
        `Write exactly ${n} multiple-choice questions. This is part ${part} of ${parts}: cover different sub-topics / different sections than the other parts, so no two questions test the same fact.`,
        avoid.length ? `Do NOT repeat or rephrase any of these questions: ${avoid.join(' | ')}` : '',
        'Each question has exactly four distinct options and exactly one correct answer. correctIndex is the zero-based index (0-3) of the correct option; vary its position between questions.',
        'If the reply language is Auto, write in the same language and script the user used (Hinglish stays in Roman letters).',
        `Return only a JSON object with shape ${shape}.`,
        styleInstructions(req.body)
      ].filter(Boolean).join(' ');
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const result = await generateWithChain(chain, {
            systemPrompt: system,
            userPrompt: topicMode ? `Topic: ${prompt}` : sourceText,
            jsonMode: true,
            temperature: 0.7
          });
          const parsed = parseJsonResponse(result.text);
          if (Array.isArray(parsed.questions) && parsed.questions.length) return { ...parsed, provider: result.provider };
        } catch (error) {
          if (error instanceof AIError) lastAIError = error;
          if (['AI_NOT_CONFIGURED', 'AI_RATE_LIMITED'].includes(error?.code)) return null;
        }
      }
      return null;
    };

    const normalize = (text) => String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const seen = new Set();
    const questions = [];
    let meta = null;
    let provider = null;
    const addQuestions = (batch) => {
      if (!batch) return;
      provider = provider || batch.provider;
      if (!meta && typeof batch.title === 'string' && batch.title.trim()) {
        meta = { title: batch.title.trim().slice(0, 200), subject: String(batch.subject || 'General Study').trim().slice(0, 120) };
      }
      for (const item of batch.questions) {
        if (
          !item || typeof item.q !== 'string' || !item.q.trim() || item.q.length > 1500 ||
          !Array.isArray(item.options) || item.options.length !== 4 ||
          item.options.some((option) => typeof option !== 'string' || !option.trim() || option.length > 300) ||
          new Set(item.options.map(normalize)).size !== 4 ||
          !Number.isInteger(item.correctIndex) || item.correctIndex < 0 || item.correctIndex > 3
        ) continue;
        const key = normalize(item.q).slice(0, 80);
        if (seen.has(key)) continue;
        seen.add(key);
        // shuffle options so the right answer is not always in the same place
        const order = [0, 1, 2, 3].sort(() => Math.random() - 0.5);
        questions.push({
          q: item.q.trim(),
          options: order.map((index) => item.options[index].trim()),
          correctIndex: order.indexOf(item.correctIndex),
          solution: (typeof item.solution === 'string' && item.solution.trim() ? item.solution : 'Correct answer shown above.').trim().slice(0, 3000)
        });
      }
    };

    const parts = Math.ceil(count / 10);
    const sizes = Array.from({ length: parts }, (_, index) => (index < parts - 1 ? 10 : count - 10 * (parts - 1)));
    const batches = await Promise.all(sizes.map((size, index) => makeBatch(size, index + 1, parts, [])));
    batches.forEach(addQuestions);

    // Top up when some questions were duplicates/invalid (at most 2 extra rounds, inside the time limit).
    for (let round = 0; round < 2 && questions.length < count && Date.now() - startedAt < 32000; round += 1) {
      const missing = Math.min(10, count - questions.length + 2);
      const avoid = questions.slice(0, 40).map((item) => item.q.slice(0, 90));
      addQuestions(await makeBatch(missing, round + 1, round + 2, avoid));
    }

    if (questions.length < Math.min(count, 3)) {
      throw lastAIError || new Error('The generated quiz did not contain enough valid questions.');
    }
    const quiz = {
      title: meta?.title || prompt.slice(0, 60),
      subject: meta?.subject || 'General Study',
      questions: questions.slice(0, count).map((item, index) => ({ id: index + 1, ...item }))
    };
    const result = { provider };

    const historyId = await saveGeneratedHistory(
      auth.accessToken,
      auth.id,
      'quiz_history',
      quiz.title,
      { ...quiz, provider: result.provider, sourceExtractionProvider },
      null
    );
    res.status(200).json({
      ok: true,
      ...quiz,
      id: historyId,
      provider: result.provider,
      sourceExtractionProvider,
      usage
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
