// ============================================================================
// FILE 2 of 2 (image mode)
// GITHUB PAR YE FILE YAHAN RAKHNI HAI:   lib/ai/image.js   (lib -> ai folder ke andar)
// (ye wahi folder hai jisme providers.js, config.js, sources.js hain)
//
// Ye kya karti hai: Cloudflare Workers AI se image banati hai. Iski apni alag keys hain,
// text chat wali Groq/Gemini/Cloudflare keys isme use nahi hoti.
//
// Vercel me ye variables daalo (Settings -> Environment Variables):
//   IMAGE_API_KEY      = pehla Cloudflare token (Workers AI permission wala)
//   IMAGE_ACCOUNT_ID   = us token ke account ki ID
//   IMAGE_API_KEY_2    = doosra token        (optional, 6 tak ho sakte hain)
//   IMAGE_ACCOUNT_ID_2 = doosre token ke account ki ID
//   IMAGE_MODEL        = (optional) model ka naam, na daalo to flux-1-schnell chalega
// ============================================================================
// Image generation (Cloudflare Workers AI) with its OWN keys: IMAGE_API_KEY, IMAGE_API_KEY_2 ... _6.
// These are separate from the text-chat provider keys, so image requests never use or slow down those.
const MAX_IMAGE_KEYS = 6;
const DEFAULT_IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';
const TOTAL_BUDGET_MS = 52000;

export class ImageError extends Error {
  constructor(message, statusCode = 502, code = 'IMAGE_FAILED') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function imageModel() {
  return (process.env.IMAGE_MODEL || '').trim() || DEFAULT_IMAGE_MODEL;
}

export function imageKeys() {
  const keys = [];
  for (let number = 1; number <= MAX_IMAGE_KEYS; number += 1) {
    const suffix = number === 1 ? '' : `_${number}`;
    const apiKey = (process.env[`IMAGE_API_KEY${suffix}`] || '').trim();
    // Each key can have its own Cloudflare account id; falls back to IMAGE_ACCOUNT_ID, then CLOUDFLARE_ACCOUNT_ID.
    const accountId = (
      process.env[`IMAGE_ACCOUNT_ID${suffix}`] || process.env.IMAGE_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || ''
    ).trim();
    if (apiKey && accountId) keys.push({ apiKey, accountId, keyNumber: number });
  }
  return keys;
}

export function imageConfigured() {
  return imageKeys().length > 0;
}

function sniffMime(base64) {
  if (base64.startsWith('/9j/')) return 'image/jpeg';
  if (base64.startsWith('iVBOR')) return 'image/png';
  if (base64.startsWith('UklGR')) return 'image/webp';
  return 'image/png';
}

export async function generateImage(prompt) {
  const keys = imageKeys();
  if (!keys.length) {
    throw new ImageError('Image generation is not set up yet. Add IMAGE_API_KEY on the server.', 503, 'IMAGE_NOT_CONFIGURED');
  }
  const model = imageModel();
  const start = Math.floor(Math.random() * keys.length);
  const ordered = keys.map((_, index) => keys[(start + index) % keys.length]);
  const deadline = Date.now() + TOTAL_BUDGET_MS;

  for (const { apiKey, accountId, keyNumber } of ordered) {
    const remaining = deadline - Date.now();
    if (remaining < 5000) break;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(40000, remaining));
    try {
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt }),
          signal: controller.signal
        }
      );
      const type = response.headers.get('content-type') || '';
      if (response.ok) {
        if (type.startsWith('image/')) {
          const base64 = Buffer.from(await response.arrayBuffer()).toString('base64');
          return { base64, mimeType: type.split(';')[0], model };
        }
        const json = await response.json().catch(() => null);
        const base64 = json?.result?.image || json?.image;
        if (typeof base64 === 'string' && base64) return { base64, mimeType: sniffMime(base64), model };
        console.error(`[image] key ${keyNumber}: unexpected response shape`);
        continue;
      }
      const text = await response.text().catch(() => '');
      console.error(`[image] key ${keyNumber} failed with status ${response.status}: ${text.slice(0, 200)}`);
      if (response.status === 400 || response.status === 422) {
        // The prompt itself was refused (safety filter or invalid input): other keys would refuse it too.
        throw new ImageError('This image could not be created for that prompt. Try different words.', 422, 'IMAGE_REFUSED');
      }
      if (response.status === 404) {
        throw new ImageError('The image model was not found. Check IMAGE_MODEL on the server.', 503, 'IMAGE_MODEL_MISSING');
      }
      // 401/403 (bad key), 429 (daily limit) and 5xx: try the next key.
    } catch (error) {
      if (error instanceof ImageError) throw error;
      console.error(`[image] key ${keyNumber} error: ${error?.name || 'Error'}`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new ImageError('Image service is busy or its free limit is finished for now. Try again later.', 503, 'IMAGE_BUSY');
}
