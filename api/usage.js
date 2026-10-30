import { requireUser, respondWithAIError } from '../lib/ai/http.js';
import { getDailyUsage } from '../lib/supabase.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const auth = await requireUser(req, res);
  if (!auth) return;
  try {
    res.status(200).json({ ok: true, usage: await getDailyUsage(auth.accessToken) });
  } catch (error) {
    respondWithAIError(res, error);
  }
}
