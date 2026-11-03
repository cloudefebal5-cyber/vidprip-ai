import { AI_CONFIG, AI_MODELS } from './config.js';

const providers = {
  groq: {
    apiKeys: () => [
      process.env.GROQ_API_KEY,
      process.env.GROQ_API_KEY_2,
      process.env.GROQ_API_KEY_3
    ].map((apiKey, index) => ({ apiKey, keyNumber: index + 1 })).filter(({ apiKey }) => apiKey),
    models: () => AI_MODELS.groq,
    url: 'https://api.groq.com/openai/v1/chat/completions'
  },
  gemini: {
    apiKeys: () => [
      process.env.GEMINI_API_KEY,
      process.env.GEMINI_API_KEY_2,
      process.env.GEMINI_API_KEY_3
    ].map((apiKey, index) => ({ apiKey, keyNumber: index + 1 })).filter(({ apiKey }) => apiKey),
    models: () => AI_MODELS.gemini,
    url: 'https://generativelanguage.googleapis.com/v1beta/models'
  },
  cloudflare: {
    apiKeys: () => [
      process.env.CLOUDFLARE_API_TOKEN,
      process.env.CLOUDFLARE_API_TOKEN_2,
      process.env.CLOUDFLARE_API_TOKEN_3
    ].map((apiKey, index) => ({ apiKey, keyNumber: index + 1 })).filter(({ apiKey }) => apiKey),
    isConfigured: () => Boolean(
      process.env.CLOUDFLARE_ACCOUNT_ID &&
      [process.env.CLOUDFLARE_API_TOKEN, process.env.CLOUDFLARE_API_TOKEN_2, process.env.CLOUDFLARE_API_TOKEN_3].some(Boolean)
    ),
    models: () => AI_MODELS.cloudflare,
    url: 'https://api.cloudflare.com/client/v4/accounts'
  }
};

const configuredTimeout = Number(process.env.AI_PROVIDER_TIMEOUT_MS);
const requestTimeoutMs = Number.isFinite(configuredTimeout) && configuredTimeout > 0
  ? Math.min(configuredTimeout, AI_CONFIG.maxTimeoutMs)
  : AI_CONFIG.timeoutMs;

// ---- reliability helpers (per warm serverless instance) ----
const cooldowns = new Map();   // "provider:key:model" -> timestamp until which it is skipped
const badModels = new Map();   // "provider:model" -> timestamp until which it is skipped
const rotation = new Map();    // provider -> round-robin counter
const keyCooldowns = new Map(); // "provider:key" -> timestamp until which the whole key is skipped (quota/auth)

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stripThinking(text) {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*?<\/think>/i, '').trim();
}

class ProviderHttpError extends Error {
  constructor(status, body, retryAfterMs) {
    super(`Provider returned HTTP ${status}`);
    this.status = status;
    this.body = body;
    this.retryAfterMs = retryAfterMs;
  }
}

function rotated(list, name) {
  if (list.length < 2) return list;
  const n = (rotation.get(name) || 0) % list.length;
  rotation.set(name, n + 1);
  return [...list.slice(n), ...list.slice(0, n)];
}

export class AIError extends Error {
  constructor(message, code, statusCode) {
    super(message);
    this.name = 'AIError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function messagesForGemini(messages) {
  const system = messages.find((message) => message.role === 'system');
  return {
    systemInstruction: system ? { parts: [{ text: system.content }] } : undefined,
    contents: messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts: [
          ...(message.media || []).map((item) => item.fileUri
            ? { file_data: { file_uri: item.fileUri } }
            : { inline_data: { mime_type: item.mimeType, data: item.base64 } }),
          { text: message.content }
        ]
      }))
  };
}

async function requestProvider(name, provider, apiKey, model, messages, jsonMode, timeoutMs, temperature = 0.4) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let url = provider.url;
  let headers = { 'Content-Type': 'application/json' };
  let body;

  if (name === 'gemini') {
    url = `${url}/${encodeURIComponent(model)}:generateContent`;
    headers['x-goog-api-key'] = apiKey;
    body = {
      ...messagesForGemini(messages),
      generationConfig: {
        temperature,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {})
      }
    };
  } else if (name === 'cloudflare') {
    url = `${url}/${encodeURIComponent(process.env.CLOUDFLARE_ACCOUNT_ID)}/ai/run/${model}`;
    headers.Authorization = `Bearer ${apiKey}`;
    body = { messages, temperature, max_tokens: 8192 };
  } else {
    headers.Authorization = `Bearer ${apiKey}`;
    body = {
      model,
      messages,
      temperature,
      max_tokens: 8192,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {})
    };
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    });
    if (!response.ok) {
      let bodyText = '';
      try { bodyText = (await response.text()).slice(0, 400); } catch { /* ignore */ }
      const retryAfter = Number(response.headers.get('retry-after'));
      console.warn(`[ai] ${name}/${model} returned HTTP ${response.status}`);
      throw new ProviderHttpError(response.status, bodyText, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0);
    }

    const result = await response.json();
    const text = name === 'gemini'
      ? result.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('')
      : name === 'cloudflare'
        ? result.result?.response
        : result.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) {
      throw new Error('Provider returned an empty response');
    }
    const cleaned = stripThinking(text);
    if (!cleaned) throw new Error('Provider returned an empty response');
    return { text: cleaned, provider: name, model };
  } finally {
    clearTimeout(timeout);
  }
}

export async function extractImageTextWithFallback({ mimeType, base64 }) {
  const providerName = 'gemini';
  const provider = providers[providerName];
  const apiKeys = provider.apiKeys();
  if (!apiKeys.length) {
    throw new AIError('No Gemini API key is configured for image-based quizzes.', 'AI_NOT_CONFIGURED', 503);
  }

  const url = `${provider.url}/${encodeURIComponent(provider.models()[0])}:generateContent`;
  for (const { apiKey, keyNumber } of rotated(apiKeys, 'gemini-ocr')) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), AI_CONFIG.visionTimeoutMs);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [
              {
                text: 'Read this study image. Transcribe all readable text, numbers, labels, and equations accurately. If it is a diagram or chart, briefly describe the visible information without guessing. Return only the extracted study material.'
              },
              { inline_data: { mime_type: mimeType, data: base64 } }
            ]
          }],
          generationConfig: { temperature: 0.1 }
        }),
        signal: controller.signal
      });
      if (!response.ok) {
        console.warn(`[ai] Gemini image OCR key ${keyNumber} returned HTTP ${response.status}`);
        continue;
      }

      const result = await response.json();
      const text = result.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('');
      if (typeof text === 'string' && text.trim()) {
        return { text: text.trim(), provider: providerName, keyNumber };
      }
      console.warn(`[ai] Gemini image OCR key ${keyNumber} returned an empty response`);
    } catch (error) {
      console.error(
        `[ai] Gemini image OCR key ${keyNumber} failed`,
        error.name === 'AbortError' ? 'timeout' : 'request failed'
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new AIError(
    'Gemini could not read the attached image. Check the image or Gemini API keys and try again.',
    'AI_IMAGE_OCR_FAILED',
    502
  );
}

export function configuredProviders() {
  return Object.entries(providers)
    .filter(([, provider]) => provider.isConfigured ? provider.isConfigured() : provider.apiKeys().length > 0)
    .map(([name]) => name);
}

export async function generateWithFallback({
  provider: providerName,
  systemPrompt,
  userPrompt,
  conversation = [],
  jsonMode = false,
  media = [],
  models: modelOverride = null,
  hasVision = false,
  temperature = 0.4,
  deadline: sharedDeadline = null
}) {
  const provider = providers[providerName];
  if (!provider) {
    throw new AIError(`Unsupported AI provider: ${providerName || 'none'}.`, 'AI_CONFIGURATION_INVALID', 500);
  }
  if (provider.isConfigured && !provider.isConfigured()) {
    throw new AIError(
      'Cloudflare Workers AI requires both CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.',
      'AI_NOT_CONFIGURED',
      503
    );
  }
  const allKeys = provider.apiKeys();
  if (!allKeys.length) {
    throw new AIError(`No ${providerName} API key is configured. Add its keys to the server environment.`, 'AI_NOT_CONFIGURED', 503);
  }

  const messages = [
    { role: 'system', content: systemPrompt },
    ...conversation,
    { role: 'user', content: userPrompt, ...(media.length ? { media } : {}) }
  ];
  const models = (modelOverride || provider.models()).filter(Boolean);
  // JSON (quiz/content) answers are long, so they get a longer per-attempt timeout than short chat replies.
  const attemptTimeout = hasVision || media.length ? AI_CONFIG.visionTimeoutMs : jsonMode ? AI_CONFIG.jsonTimeoutMs : requestTimeoutMs;
  const deadline = sharedDeadline || Date.now() + AI_CONFIG.totalBudgetMs;
  const now = () => Date.now();
  const keys = rotated(allKeys, providerName);

  let sawRateLimit = false;
  let sawAuth = false;
  let sawTimeout = false;
  let tried = 0;

  const attempt = async (model, { apiKey, keyNumber }) => {
    const remaining = deadline - now();
    if (remaining < 2500) return null;
    tried += 1;
    try {
      const result = await requestProvider(
        providerName, provider, apiKey, model, messages, jsonMode, Math.min(attemptTimeout, remaining - 500), temperature
      );
      return { ...result, keyNumber };
    } catch (error) {
      if (error instanceof ProviderHttpError) {
        if (error.status === 429) {
          sawRateLimit = true;
          // Quota is per key: when a key is full, skip that key for every model and use the next key.
          const dailyQuota = /per day|daily|PerDay|quota/i.test(error.body || '') && !/per minute|PerMinute/i.test(error.body || '');
          const wait = dailyQuota ? 10 * 60 * 1000 : Math.min(Math.max(error.retryAfterMs || 30000, 10000), 90000);
          keyCooldowns.set(`${providerName}:${keyNumber}`, now() + wait);
        } else if (error.status === 401 || error.status === 403) {
          sawAuth = true;
          keyCooldowns.set(`${providerName}:${keyNumber}`, now() + 5 * 60 * 1000);
        } else if (error.status === 404 || (error.status === 400 && /model|decommission|not found|unsupported/i.test(error.body || ''))) {
          badModels.set(`${providerName}:${model}`, now() + 10 * 60 * 1000);
        } else if (error.status >= 500) {
          cooldowns.set(`${providerName}:${keyNumber}:${model}`, now() + 8000);
        }
      } else if (error.name === 'AbortError') {
        sawTimeout = true;
      }
      console.error(`[ai] ${providerName}/${model} key ${keyNumber} failed`, error.name === 'AbortError' ? 'timeout' : (error.status || 'request failed'));
      return null;
    }
  };

  // Pass 1 skips keys/models that are cooling down; pass 2 tries everything once more.
  for (let pass = 0; pass < 2; pass += 1) {
    for (const model of models) {
      if (pass === 0 && (badModels.get(`${providerName}:${model}`) || 0) > now()) continue;
      for (const key of keys) {
        if ((keyCooldowns.get(`${providerName}:${key.keyNumber}`) || 0) > now()) continue; // full/rejected key: never retry it
        if (pass === 0 && (cooldowns.get(`${providerName}:${key.keyNumber}:${model}`) || 0) > now()) continue;
        const result = await attempt(model, key);
        if (result) return result;
        if (deadline - now() < 2500) break;
        if (pass === 0 && (badModels.get(`${providerName}:${model}`) || 0) > now()) break;
      }
    }
    if (pass === 0 && tried > 0 && deadline - now() > 4000) await sleep(600);
    if (pass === 0 && tried === 0) continue;
    if (pass === 0 && deadline - now() < 4000) break;
  }

  if (sawRateLimit) {
    throw new AIError('AI servers are busy right now (rate limit). Please try again in a minute.', 'AI_RATE_LIMITED', 429);
  }
  if (sawAuth) {
    throw new AIError(`The ${providerName} API key was rejected. Check the key in Vercel environment variables.`, 'AI_KEY_REJECTED', 502);
  }
  if (sawTimeout) {
    throw new AIError('The AI took too long to answer. Please try again.', 'AI_TIMEOUT', 504);
  }
  throw new AIError(
    `All configured ${providerName} keys/models failed. Check the provider quota, API keys, and model names.`,
    'AI_PROVIDER_KEYS_FAILED',
    502
  );
}

const SWITCH_CODES = ['AI_RATE_LIMITED', 'AI_PROVIDER_KEYS_FAILED', 'AI_KEY_REJECTED', 'AI_TIMEOUT', 'AI_NOT_CONFIGURED'];

/**
 * Tries each provider in order (each provider rotates through its own 3 keys first).
 * With groq + gemini + cloudflare that is up to 9 keys in total, inside one shared time budget.
 * chain: [{ provider, models?, media?, hasVision? }, ...]
 */
export async function generateWithChain(chain, common) {
  const deadline = Date.now() + AI_CONFIG.totalBudgetMs;
  let lastError = null;
  for (const step of chain) {
    if (deadline - Date.now() < 3000) break;
    try {
      return await generateWithFallback({ ...common, ...step, deadline });
    } catch (error) {
      lastError = error;
      if (!(error instanceof AIError) || !SWITCH_CODES.includes(error.code)) throw error;
      console.warn(`[ai] ${step.provider} unavailable (${error.code}); switching provider`);
    }
  }
  throw lastError || new AIError('No AI provider is available right now.', 'AI_PROVIDER_KEYS_FAILED', 502);
}

export function parseJsonResponse(text) {
  const withoutFence = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = withoutFence.indexOf('{');
  const end = withoutFence.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The AI response was not a JSON object.');
  return JSON.parse(withoutFence.slice(start, end + 1));
}
