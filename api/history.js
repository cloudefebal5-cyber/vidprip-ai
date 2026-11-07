import { requireUser, respondWithAIError } from '../lib/ai/http.js';
import { getUserHistory, supabaseRequest } from '../lib/supabase.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const auth = await requireUser(req, res);
  if (!auth) return;
  try {
    if (req.method === 'POST') {
      const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      const action = req.body?.action;
      // Permanent deletes. messages are removed together with their chat (ON DELETE CASCADE).
      const remove = (table, filter) => supabaseRequest(`${table}?${filter}`, auth.accessToken, {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' }
      });
      const uid = encodeURIComponent(auth.id);
      if (action === 'delete-chat' || action === 'delete-quiz' || action === 'delete-content') {
        const id = req.body.id;
        if (typeof id !== 'string' || !UUID.test(id)) {
          res.status(400).json({ error: 'Item ID is invalid.' });
          return;
        }
        const table = action === 'delete-chat' ? 'chats' : action === 'delete-quiz' ? 'quiz_history' : 'content_history';
        await remove(table, `id=eq.${encodeURIComponent(id)}&user_id=eq.${uid}`);
        res.status(200).json({ ok: true, deleted: id });
        return;
      }
      if (action === 'delete-all') {
        const scope = req.body.scope;
        if (!['chats', 'quizzes', 'contents', 'everything'].includes(scope)) {
          res.status(400).json({ error: 'Unknown delete scope.' });
          return;
        }
        if (scope === 'chats' || scope === 'everything') await remove('chats', `user_id=eq.${uid}`);
        if (scope === 'quizzes' || scope === 'everything') await remove('quiz_history', `user_id=eq.${uid}`);
        if (scope === 'contents' || scope === 'everything') await remove('content_history', `user_id=eq.${uid}`);
        res.status(200).json({ ok: true, scope });
        return;
      }
      if (action !== 'complete-quiz') {
        res.status(400).json({ error: 'Unsupported history action.' });
        return;
      }
      const quizId = req.body.quizId;
      const answers = req.body.answers;
      if (
        typeof quizId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(quizId) ||
        !answers ||
        typeof answers !== 'object' ||
        Array.isArray(answers)
      ) {
        res.status(400).json({ error: 'Quiz completion data is invalid.' });
        return;
      }

      const rows = await supabaseRequest(
        `quiz_history?id=eq.${encodeURIComponent(quizId)}&select=id,payload&limit=1`,
        auth.accessToken
      );
      const quiz = rows?.[0]?.payload;
      if (!quiz || !Array.isArray(quiz.questions) || !quiz.questions.length) {
        res.status(404).json({ error: 'Quiz not found.' });
        return;
      }
      const validAnswers = {};
      for (const question of quiz.questions) {
        const answer = answers[question.id];
        if (!Number.isInteger(answer) || answer < 0 || answer > 3) {
          res.status(400).json({ error: 'Answer every quiz question before submitting.' });
          return;
        }
        validAnswers[question.id] = answer;
      }
      const score = quiz.questions.reduce(
        (total, question) => total + (validAnswers[question.id] === question.correctIndex ? 1 : 0),
        0
      );
      const completedAt = new Date().toISOString();
      await supabaseRequest(`quiz_history?id=eq.${encodeURIComponent(quizId)}`, auth.accessToken, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          payload: { ...quiz, answers: validAnswers, score, completed: true, completedAt }
        })
      });
      res.status(200).json({ ok: true, quizId, score, total: quiz.questions.length, completedAt });
      return;
    }
    res.status(200).json({ ok: true, ...(await getUserHistory(auth.accessToken)) });
  } catch (error) {
    respondWithAIError(res, error);
  }
}
