import { AI_MODELS } from './config.js';
import { extractUrls, fetchPageText, isYouTubeUrl } from './chat-context.js';
import { generateWithChain } from './providers.js';

/** Provider order for requests that include photos/files (Gemini reads PDFs and videos; the others read images). */
export function visionChain(media) {
  return [
    { provider: 'gemini', media, hasVision: true },
    { provider: 'groq', models: AI_MODELS.groqVision, media, hasVision: true },
    { provider: 'openrouter', models: AI_MODELS.openrouterVision, media, hasVision: true }
  ];
}

/** Provider order for plain text (quota is spread over every provider that has a key). */
export function textChain({ math = false, first = null } = {}) {
  const chain = [
    { provider: 'groq', ...(math ? { models: [...AI_MODELS.groqMath, ...AI_MODELS.groq] } : {}) },
    { provider: 'cerebras' },
    { provider: 'gemini' },
    { provider: 'openrouter' },
    { provider: 'cloudflare' }
  ];
  if (!first) return chain;
  return [...chain.filter((step) => step.provider === first), ...chain.filter((step) => step.provider !== first)];
}

/**
 * Reads every link in a prompt: web pages as text, YouTube videos through Gemini.
 * Returns { urls, text, notes } and never throws.
 */
export async function readLinks(prompt) {
  const urls = extractUrls(prompt);
  const youtube = urls.filter(isYouTubeUrl).slice(0, 1);
  const pages = await Promise.all(urls.filter((url) => !isYouTubeUrl(url)).slice(0, 2).map(fetchPageText));
  let text = '';
  const notes = [];
  for (const page of pages) {
    if (page.text) text += `\n\n[Content of ${page.url}${page.title ? ` — "${page.title}"` : ''}]\n${page.text}`;
    else notes.push(`The link ${page.url} could not be read (${page.error}); tell the user briefly and answer with what you can.`);
  }
  for (const fileUri of youtube) {
    try {
      const result = await generateWithChain([{ provider: 'gemini', media: [{ fileUri }], hasVision: true }], {
        systemPrompt: 'You turn a video into detailed study notes. Be accurate; never invent things that are not in the video.',
        userPrompt: 'Write detailed notes of this video: topic, every key point, facts, formulas, steps and examples, in the video\'s own language. Maximum 1200 words.',
        temperature: 0.2
      });
      text += `\n\n[Video ${fileUri}]\n${result.text.slice(0, 12000)}`;
    } catch (error) {
      notes.push(`The YouTube video ${fileUri} could not be opened (it may be private or too long). Say so briefly.`);
    }
  }
  return { urls, text, notes };
}
