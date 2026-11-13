// ============================================================================
// FILE 1 of 2 (image mode)
// GITHUB PAR YE FILE YAHAN RAKHNI HAI:   api/image.js      (api folder ke andar)
//
// Ye kya karti hai: app jab "Image" mode me prompt bhejta hai to ye endpoint
// (/api/image) chalta hai. Ye user ko check karta hai, daily limit ginta hai,
// aur asli image banane ka kaam lib/ai/image.js (FILE 2) se karwata hai.
// Isme koi API key nahi likhni. Keys Vercel ke Environment Variables me jati hain.
// ============================================================================
import { generateImage, imageConfigured, ImageError } from '../lib/ai/image.js';
import { readPrompt, requirePost, requireUser, reserveAIGeneration } from '../lib/ai/http.js';
import { releaseDailyUsage } from '../lib/supabase.js';

export default async function handler(req, res) {
  if (!requirePost(req, res)) return;
  const auth = await requireUser(req, res);
  if (!auth) return;
  const prompt = readPrompt(req.body, res, 1000);
  if (!prompt) return;
  if (!imageConfigured()) {
    res.status(503).json({ error: 'Image generation is not set up yet. Add IMAGE_API_KEY on the server.', code: 'IMAGE_NOT_CONFIGURED' });
    return;
  }
  const usage = await reserveAIGeneration(auth, res);
  if (!usage) return;
  try {
    const image = await generateImage(prompt);
    res.status(200).json({
      ok: true,
      mode: 'image',
      image: image.base64,
      mimeType: image.mimeType,
      model: image.model,
      usage,
      generatedAt: new Date().toISOString()
    });
  } catch (error) {
    try {
      await releaseDailyUsage(auth.id);
    } catch (releaseError) {
      console.error('[usage] Unable to release a failed image request', releaseError);
    }
    if (error instanceof ImageError) {
      res.status(error.statusCode).json({ error: error.message, code: error.code });
      return;
    }
    console.error('[image] Generation failed', error);
    res.status(502).json({ error: 'The image could not be created. Please try again.' });
  }
}
