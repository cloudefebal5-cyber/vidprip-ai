export const AI_CONFIG = {
  apiBase: '/api',
  // Per-attempt timeout. Text is fast; vision/video needs longer.
  timeoutMs: 20000,
  visionTimeoutMs: 35000,
  maxTimeoutMs: 40000,
  // Quiz/content JSON answers are long; give each attempt more time.
  jsonTimeoutMs: 28000,
  // Whole request budget (Vercel maxDuration is 60s).
  totalBudgetMs: 52000
};

// Each provider has an ordered model list. A model that is unknown/decommissioned
// (HTTP 400/404) is skipped for a while and the next one is used. A model whose quota is
// finished is skipped only for THAT key, so the other models/keys keep working.
// Override the first model with GROQ_MODEL / GEMINI_MODEL / CEREBRAS_MODEL / OPENROUTER_MODEL / CLOUDFLARE_MODEL.
export const AI_MODELS = {
  groq: [
    process.env.GROQ_MODEL,
    'llama-3.3-70b-versatile',
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'qwen/qwen3-32b',
    'llama-3.1-8b-instant'
  ].filter(Boolean),
  groqMath: [
    'openai/gpt-oss-120b',
    'llama-3.3-70b-versatile',
    'qwen/qwen3-32b'
  ],
  groqVision: [
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'meta-llama/llama-4-maverick-17b-128e-instruct'
  ],
  gemini: [
    process.env.GEMINI_MODEL,
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash',
    'gemini-flash-lite-latest',
    'gemini-flash-latest'
  ].filter(Boolean),
  cerebras: [
    process.env.CEREBRAS_MODEL,
    'gpt-oss-120b',
    'llama-3.3-70b',
    'qwen-3-32b',
    'llama3.1-8b'
  ].filter(Boolean),
  openrouter: [
    process.env.OPENROUTER_MODEL,
    'meta-llama/llama-3.3-70b-instruct:free',
    'openai/gpt-oss-20b:free',
    'google/gemma-3-27b-it:free',
    'mistralai/mistral-small-3.2-24b-instruct:free'
  ].filter(Boolean),
  openrouterVision: [
    'google/gemma-3-27b-it:free',
    'mistralai/mistral-small-3.2-24b-instruct:free',
    'meta-llama/llama-4-maverick:free'
  ],
  cloudflare: [
    process.env.CLOUDFLARE_MODEL,
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast'
  ].filter(Boolean)
};
