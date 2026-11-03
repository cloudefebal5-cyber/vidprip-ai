export const AI_CONFIG = {
  apiBase: '/api',
  // Per-attempt timeout. Text is fast; vision/video needs longer.
  timeoutMs: 20000,
  visionTimeoutMs: 35000,
  maxTimeoutMs: 40000,
  // Quiz/content JSON answers are long; give each attempt more time.
  jsonTimeoutMs: 28000,
  // Whole request budget (Vercel maxDuration is 60s).
  totalBudgetMs: 50000
};

// Each provider has an ordered model list. If a model is unknown/decommissioned
// (HTTP 400/404) it is skipped for a while and the next model is used.
// Override the first model with GROQ_MODEL / GEMINI_MODEL / CLOUDFLARE_MODEL.
export const AI_MODELS = {
  groq: [
    process.env.GROQ_MODEL,
    'qwen/qwen3.8-27b',
    'llama-3.3-70b-versatile',
    'llama-3.1-8b-instant'
  ].filter(Boolean),
  groqMath: [
    'openai/gpt-oss-120b',
    'llama-3.3-70b-versatile'
  ],
  gemini: [
    process.env.GEMINI_MODEL,
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash'
  ].filter(Boolean),
  cloudflare: [
    process.env.CLOUDFLARE_MODEL,
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    '@cf/meta/llama-3.1-8b-instruct'
  ].filter(Boolean)
};
