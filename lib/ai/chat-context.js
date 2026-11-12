import dns from 'node:dns/promises';
import net from 'node:net';

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MEDIA_TYPES = [...IMAGE_TYPES, 'application/pdf'];
const MAX_ATTACHMENTS = 6;
const MAX_TOTAL_BASE64 = 3_700_000; // stays under Vercel's 4.5 MB request body limit

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** Validates body.attachments -> [{ mimeType, base64, name }] or false (response already sent). */
export function readChatAttachments(body, res) {
  const raw = body?.attachments;
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_ATTACHMENTS) {
    res.status(400).json({ error: `You can attach up to ${MAX_ATTACHMENTS} files at once.` });
    return false;
  }
  let total = 0;
  const out = [];
  for (const item of raw) {
    if (
      !item || typeof item !== 'object' ||
      !MEDIA_TYPES.includes(item.mimeType) ||
      typeof item.base64 !== 'string' || !item.base64.length ||
      item.base64.length % 4 !== 0 || !BASE64_RE.test(item.base64)
    ) {
      res.status(400).json({ error: 'One of the attachments is not a valid image or PDF.' });
      return false;
    }
    total += item.base64.length;
    if (total > MAX_TOTAL_BASE64) {
      res.status(413).json({ error: 'Attachments are too large. Use fewer or smaller files.' });
      return false;
    }
    out.push({ mimeType: item.mimeType, base64: item.base64, name: String(item.name || '').slice(0, 80) });
  }
  return out;
}

export function extractUrls(text) {
  const found = String(text).match(/https?:\/\/[^\s<>"')\]]+/gi) || [];
  return [...new Set(found.map((url) => url.replace(/[.,;:!?]+$/, '')))].slice(0, 3);
}

export function isYouTubeUrl(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\.|^m\./, '');
    return host === 'youtube.com' || host === 'youtu.be' || host === 'music.youtube.com';
  } catch {
    return false;
  }
}

function isPrivateAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (net.isIPv6(address)) {
    const lower = address.toLowerCase();
    return lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') ||
      lower.startsWith('fe80') || lower.startsWith('::ffff:');
  }
  return true;
}

async function assertPublicUrl(rawUrl) {
  const url = new URL(rawUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported protocol');
  if (url.port && !['80', '443'].includes(url.port)) throw new Error('Unsupported port');
  const host = url.hostname;
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('Blocked host');
  const records = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (!records.length || records.some((record) => isPrivateAddress(record.address))) throw new Error('Blocked host');
  return url;
}

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/h[1-6]|\/li|\/tr)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

/** Fetches a public web page and returns readable text (max ~12k chars). Never throws. */
export async function fetchPageText(rawUrl) {
  try {
    let current = rawUrl;
    for (let hop = 0; hop < 4; hop += 1) {
      const url = await assertPublicUrl(current);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      let response;
      try {
        response = await fetch(url, {
          redirect: 'manual',
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; VidPrepAI/1.0)', Accept: 'text/html,text/plain,application/xhtml+xml' }
        });
      } finally {
        clearTimeout(timer);
      }
      if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
        current = new URL(response.headers.get('location'), url).toString();
        continue;
      }
      if (!response.ok) return { url: rawUrl, error: `HTTP ${response.status}` };
      const type = response.headers.get('content-type') || '';
      if (!/text\/|html|xml|json/i.test(type)) return { url: rawUrl, error: 'Not a readable web page' };
      const reader = response.body.getReader();
      const chunks = [];
      let size = 0;
      while (size < 400_000) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        size += value.length;
      }
      try { await reader.cancel(); } catch { /* ignore */ }
      const html = Buffer.concat(chunks).toString('utf8');
      const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim() || '';
      const text = htmlToText(html).slice(0, 12000);
      if (text.length < 40) return { url: rawUrl, error: 'No readable text found on the page' };
      return { url: rawUrl, title, text };
    }
    return { url: rawUrl, error: 'Too many redirects' };
  } catch (error) {
    return { url: rawUrl, error: error.name === 'AbortError' ? 'Timed out' : 'Could not open the link' };
  }
}

const MATH_RE = /(\d\s*[+\-*/^=×÷]\s*[\d(a-z])|[∫∑√∞≠≤≥π]|\b(solve|calculate|compute|evaluate|simplify|factori[sz]e|integrat|differentiat|derivative|equation|expression|prove|proof|probability|permutation|combination|matrix|determinant|theorem|trigonometr|logarithm|quadratic|polynomial|sin|cos|tan|log|sqrt|percent(?:age)?|ratio|profit|loss|interest|speed|average|mean|median|lcm|hcf|gcd|angle|triangle|area|volume|physics|numerical|math|maths|ganit|hal kar|nikalo)\b|हल|निकाल|सिद्ध|गणित|समीकरण|प्रतिशत|क्षेत्रफल/i;

export function looksLikeMath(text) {
  return MATH_RE.test(String(text).slice(0, 4000));
}

export const MATH_RULES = [
  'This looks like a math/numerical problem. Solve it properly and carefully:',
  '1) Write "Given" and "To find" briefly.',
  '2) Show every step in order, one calculation per line. Never skip algebra.',
  '3) Write ALL maths in LaTeX: inline as $...$ and important lines as $$...$$ on their own lines (e.g. $$x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}$$). Never use plain-text fractions like a/b for real maths.',
  '4) Verify the result (substitute back or re-compute) before answering.',
  '5) End with a line: **Answer:** followed by the final answer with units.',
  'Do not guess. If the question is ambiguous, state your assumption first.'
].join(' ');

export function chatSystemPrompt(styleText, { math, hasMedia, linkNotes, voice = false }) {
  const parts = [
    'You are VidPrep AI, a helpful tutor and video creator assistant. Give accurate, clear answers.',
    'Format answers in Markdown: short paragraphs, **bold** for key terms, bullet or numbered lists for steps. Use LaTeX ($...$ or $$...$$) for any maths or formulas.',
    styleText
  ];
  if (math) parts.push(MATH_RULES);
  if (hasMedia) parts.push('The user attached images/files (or a video link). Study them carefully and answer based on what is actually visible or written. If a photo contains a question, solve it fully.');
  if (linkNotes) parts.push(linkNotes);
  if (voice) {
    parts.push('IMPORTANT: this is a live VOICE conversation and your answer will be read aloud. This overrides the formatting rules above: reply in short natural spoken sentences (about 2 to 5), with no Markdown, no lists, no headings, no LaTeX, no emojis and no URLs. Say maths in words. Reply in the same language the user spoke (Hindi, Hinglish or English).');
  }
  return parts.join(' ');
}
