import { AIError } from './providers.js';
import { consumeDailyUsage, SupabaseError } from '../supabase.js';

export function requirePost(req, res) {
  if (req.method === 'POST') return true;
  res.setHeader('Allow', 'POST');
  res.status(405).json({ error: 'Method not allowed' });
  return false;
}

export function readPrompt(body, res, maxLength = 12000) {
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) {
    res.status(400).json({ error: 'A non-empty prompt is required.' });
    return null;
  }
  if (prompt.length > maxLength) {
    res.status(413).json({ error: `Prompt must be ${maxLength.toLocaleString('en-US')} characters or fewer.` });
    return null;
  }
  return prompt;
}

export function readImageAttachment(body, res) {
  if (body?.image === undefined || body.image === null) return null;
  const image = body.image;
  const supportedTypes = ['image/jpeg', 'image/png', 'image/webp'];
  const maxEncodedLength = 2800000;
  if (
    !image ||
    typeof image !== 'object' ||
    !supportedTypes.includes(image.mimeType) ||
    typeof image.base64 !== 'string' ||
    image.base64.length === 0 ||
    image.base64.length > maxEncodedLength ||
    image.base64.length % 4 !== 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image.base64)
  ) {
    res.status(400).json({ error: 'Attach a valid JPEG, PNG, or WebP image no larger than 2 MB.' });
    return false;
  }
  const padding = image.base64.endsWith('==') ? 2 : image.base64.endsWith('=') ? 1 : 0;
  if (Math.floor(image.base64.length * 3 / 4) - padding > 2 * 1024 * 1024) {
    res.status(400).json({ error: 'Image attachments must be no larger than 2 MB.' });
    return false;
  }
  return { mimeType: image.mimeType, base64: image.base64 };
}

export function styleInstructions(body) {
  const language = ['Auto', 'English', 'Hindi', 'Hinglish'].includes(body?.language)
    ? body.language
    : 'Auto';
  const length = ['Short', 'Normal', 'Detailed'].includes(body?.length)
    ? body.length
    : 'Normal';
  const difficulty = ['Easy', 'Medium', 'Hard'].includes(body?.difficulty)
    ? body.difficulty
    : 'Medium';

  return [
    `Reply language: ${language}.`,
    `Response length: ${length}.`,
    `Difficulty: ${difficulty}.`
  ].join(' ');
}

export async function requireUser(req, res) {
  const supabaseUrl = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    res.status(503).json({ error: 'Supabase authentication is not configured.', code: 'AUTH_NOT_CONFIGURED' });
    return false;
  }

  const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) {
    res.status(401).json({ error: 'Sign in to use AI generation.', code: 'AUTH_REQUIRED' });
    return false;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/user`, {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${token}`
      },
      signal: controller.signal
    });
    if (!response.ok) {
      res.status(401).json({ error: 'Your session is invalid or expired. Sign in again.', code: 'AUTH_INVALID' });
      return false;
    }
    const user = await response.json();
    if (typeof user?.id !== 'string') {
      res.status(401).json({ error: 'Your session is invalid or expired. Sign in again.', code: 'AUTH_INVALID' });
      return false;
    }
    return { id: user.id, email: user.email || null, accessToken: token };
  } catch (error) {
    console.error('[auth] Supabase session verification failed', error);
    res.status(503).json({ error: 'Unable to verify your sign-in right now.', code: 'AUTH_UNAVAILABLE' });
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export async function reserveAIGeneration(auth, res) {
  try {
    const usage = await consumeDailyUsage(auth.id);
    if (!usage.allowed) {
      res.status(429).json({
        error: `Daily AI request limit reached (${usage.limit} requests). Try again after the daily reset.`,
        code: 'DAILY_LIMIT_REACHED',
        usage
      });
      return null;
    }
    return usage;
  } catch (error) {
    console.error('[usage] Unable to reserve an AI request', error);
    res.status(503).json({ error: 'Unable to check your AI usage right now. Please try again.' });
    return null;
  }
}

export function respondWithAIError(res, error) {
  if (error instanceof AIError) {
    res.status(error.statusCode).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof SupabaseError) {
    console.error('[supabase] Account data operation failed', error);
    res.status(503).json({ error: 'Unable to save or load your account data right now. Please try again.' });
    return;
  }
  console.error('[api] AI generation failed', error);
  res.status(502).json({ error: 'The AI response could not be processed. Please try again.' });
}
