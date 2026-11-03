import { extractImageTextWithFallback, generateWithChain, parseJsonResponse } from '../lib/ai/providers.js';
import { readImageAttachment, readPrompt, requirePost, requireUser, reserveAIGeneration, respondWithAIError, styleInstructions } from '../lib/ai/http.js';
import { releaseDailyUsage, saveGeneratedHistory } from '../lib/supabase.js';

export default async function handler(req, res) {
  if (!requirePost(req, res)) return;
  const auth = await requireUser(req, res);
  if (!auth) return;
  const image = readImageAttachment(req.body, res);
  if (image === false) return;
  const prompt = image && !(typeof req.body?.prompt === 'string' && req.body.prompt.trim())
    ? 'Create a useful study quiz from the attached image.'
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
    if (image) {
      const extraction = await extractImageTextWithFallback(image);
      sourceText = [
        `Study material extracted from the attached image:\n${extraction.text.slice(0, 20000)}`,
        `Additional instructions: ${prompt}`
      ].join('\n\n');
      sourceExtractionProvider = extraction.provider;
    }

    const result = await generateWithChain([{ provider: 'cloudflare' }, { provider: 'gemini' }, { provider: 'groq' }], {
      systemPrompt: [
        'Create a useful study quiz from the supplied source. Do not invent unsupported facts.',
        `Return only a JSON object with shape {"title":"string","subject":"string","questions":[{"id":1,"q":"question","options":["A","B","C","D"],"correctIndex":0,"solution":"explanation"}]}.`,
        `Return exactly ${count} questions. Each question must have exactly four options and correctIndex must be a zero-based integer from 0 to 3.`,
        styleInstructions(req.body)
      ].join(' '),
      userPrompt: sourceText,
      jsonMode: true
    });
    const quiz = parseJsonResponse(result.text);
    if (
      typeof quiz.title !== 'string' ||
      quiz.title.length > 200 ||
      typeof quiz.subject !== 'string' ||
      quiz.subject.length > 120 ||
      !Array.isArray(quiz.questions) ||
      quiz.questions.length !== count ||
      quiz.questions.some((question, index) => (
        question.id !== index + 1 ||
        typeof question.q !== 'string' ||
        !question.q.trim() ||
        question.q.length > 1500 ||
        !Array.isArray(question.options) ||
        question.options.length !== 4 ||
        question.options.some((option) => typeof option !== 'string' || !option.trim() || option.length > 300) ||
        !Number.isInteger(question.correctIndex) ||
        question.correctIndex < 0 ||
        question.correctIndex > 3 ||
        typeof question.solution !== 'string' ||
        !question.solution.trim() ||
        question.solution.length > 3000
      ))
    ) {
      throw new Error('The generated quiz did not match the required question format.');
    }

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
