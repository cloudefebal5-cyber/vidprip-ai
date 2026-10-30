import { AI_CONFIG, AI_MODELS } from './config.js';

const providers = {
  groq: {
    apiKeys: () => [
      process.env.GROQ_API_KEY,
      process.env.GROQ_API_KEY_2,
      process.env.GROQ_API_KEY_3
    ].map((apiKey, index) => ({ apiKey, keyNumber: index + 1 })).filter(({ apiKey }) => apiKey),
    model: () => AI_MODELS.groq,
    url: 'https://api.groq.com/openai/v1/chat/completions'
  },
  gemini: {
    apiKeys: () => [
      process.env.GEMINI_API_KEY,
      process.env.GEMINI_API_KEY_2,
      process.env.GEMINI_API_KEY_3
    ].map((apiKey, index) => ({ apiKey, keyNumber: index + 1 })).filter(({ apiKey }) => apiKey),
    model: () => AI_MODELS.gemini,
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
    model: () => AI_MODELS.cloudflare,
    url: 'https://api.cloudflare.com/client/v4/accounts'
  }
};

const configuredTimeout = Number(process.env.AI_PROVIDER_TIMEOUT_MS);
const requestTimeoutMs = Number.isFinite(configuredTimeout) && configuredTimeout > 0
  ? Math.min(configuredTimeout, AI_CONFIG.maxTimeoutMs)
  : AI_CONFIG.timeoutMs;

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
        parts: [{ text: message.content }]
      }))
  };
}

async function requestProvider(name, provider, apiKey, messages, jsonMode) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
  const model = provider.model();
  let url = provider.url;
  let headers = { 'Content-Type': 'application/json' };
  let body;

  if (name === 'gemini') {
    url = `${url}/${encodeURIComponent(model)}:generateContent`;
    headers['x-goog-api-key'] = apiKey;
    body = {
      ...messagesForGemini(messages),
      generationConfig: {
        temperature: 0.4,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {})
      }
    };
  } else if (name === 'cloudflare') {
    url = `${url}/${encodeURIComponent(process.env.CLOUDFLARE_ACCOUNT_ID)}/ai/run/${model}`;
    headers.Authorization = `Bearer ${apiKey}`;
    body = { messages, temperature: 0.4, max_tokens: 8192 };
  } else {
    headers.Authorization = `Bearer ${apiKey}`;
    body = {
      model,
      messages,
      temperature: 0.4,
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
      console.warn(`[ai] ${name} returned HTTP ${response.status}`);
      throw new Error(`Provider returned HTTP ${response.status}`);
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
    return { text: text.trim(), provider: name };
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

  const url = `${provider.url}/${encodeURIComponent(provider.model())}:generateContent`;
  for (const { apiKey, keyNumber } of apiKeys) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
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
  jsonMode = false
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
  const apiKeys = provider.apiKeys();
  if (!apiKeys.length) {
    throw new AIError(`No ${providerName} API key is configured. Add its three keys to the server environment.`, 'AI_NOT_CONFIGURED', 503);
  }

  const messages = [
    { role: 'system', content: systemPrompt },
    ...conversation,
    { role: 'user', content: userPrompt }
  ];
  for (const { apiKey, keyNumber } of apiKeys) {
    try {
      const result = await requestProvider(providerName, provider, apiKey, messages, jsonMode);
      return { ...result, keyNumber };
    } catch (error) {
      console.error(
        `[ai] ${providerName} key ${keyNumber} failed`,
        error.name === 'AbortError' ? 'timeout' : 'request failed'
      );
    }
  }

  throw new AIError(
    `All configured ${providerName} API keys failed. Check the provider quota, API keys, and model settings.`,
    'AI_PROVIDER_KEYS_FAILED',
    502
  );
}

export function parseJsonResponse(text) {
  const withoutFence = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = withoutFence.indexOf('{');
  const end = withoutFence.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The AI response was not a JSON object.');
  return JSON.parse(withoutFence.slice(start, end + 1));
}
