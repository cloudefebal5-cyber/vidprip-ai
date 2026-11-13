# Progress

## Phase 0
- Saved the master prompt to docs/MASTER_PROMPT.md.
- Preserved the original locked UI in design/VidPrep_AI.original.html.
- Created the scaffold for the Vercel/Supabase project.
- Added a working static app prototype to the root app shell.

## Current state
- The approved home shell is retained in the runnable app; its incomplete watermark payload was removed so it no longer breaks HTML parsing.
- The static prototype supports mode selection, chat history and search, quiz selection/submission/review, content outlines and download, library history, settings persistence, text attachments, and browser-supported voice input.
- Quiz mode accepts JPEG, PNG, and WebP study photos; Gemini key rotation extracts the material before Cloudflare Workers AI generates the quiz.
- Added the user's supplied VidPrep logo as the homepage watermark, drawer identity, and favicon.
- Routed chat exclusively through Groq, quizzes exclusively through Cloudflare Workers AI, and content exclusively through Gemini. Each provider's configured credentials are tried in order; Cloudflare requires its account ID.
- Added Supabase email/password sign-up/sign-in and API bearer-token verification; AI provider secrets remain server-side.
- Added authenticated Supabase persistence for chat exchanges, quizzes, and generated content, plus account-history hydration after sign-in.
- Chat follow-up turns append to the existing signed-in conversation, restore from account history, and provide recent saved turns as model context.
- Signed-in quiz submissions now store the validated answers and server-calculated score with the quiz history, restoring completed attempts after reload.
- Added atomic per-user daily AI request accounting and enforcement at 20 requests per database day across all generation modes; failed generation attempts release their reservation when possible.
- Restricted usage reservation/refund RPCs to server-side service-role calls so authenticated clients cannot manipulate quota counts directly.
- The static-only server still runs in clearly labelled demo mode when Vercel functions or provider configuration are unavailable.
- User-provided text is escaped before it is rendered into dynamic screens.
- Repaired the app shell's truncated watermark markup, removed duplicate toast markup, and restored the composer inside the app layout.
- The mode selector, content submenu, settings persistence, and drawer/library interactions are wired to the static UI.
- API and server scaffold files are present for Vercel deployment.
- The signed-in drawer reports live daily usage retrieved from Supabase; the `/api/usage` endpoint returns account-scoped counts.

## Remaining deployment tasks
- Connect real Supabase credentials.
- Set real environment variables in Vercel.
- Run the schema on Supabase.
- Verify live login, all provider credentials, and model availability with real requests.
- Complete deployment and production monitoring checks.

## Validation
- Served the static app locally and exercised multi-turn chat rendering, quiz generation/submission/review, content generation, settings persistence, text attachment, and the unsupported-microphone fallback in a browser.
- Confirmed user-supplied HTML renders as text rather than markup.
- Mock-tested Groq, Gemini, and the previous Cerebras provider adapters and API handlers; the Cloudflare Workers AI replacement still needs live credential validation.
- Mock-tested per-feature routing and key rotation for the previous provider setup; Cloudflare quiz credentials and request/response behavior still need live validation.
- Mock-tested signed-in chat follow-up context and append-to-existing-chat persistence.
- Mock-tested quiz completion validation and server-side score persistence.
- Mock-tested photo OCR fallback from Gemini key 1 to key 2, then the previous Cerebras quiz generation, with one quota reservation for the combined request. Revalidate the quiz generation step with Cloudflare Workers AI.
- Browser-tested photo selection, automatic switch to Quiz mode, attachment preview/removal, and the explicit live-service requirement instead of a fake OCR result in static demo mode.
- Parsed all modified JavaScript sources in the browser runtime; Node.js/npm are unavailable for the package test runner.
- Confirmed the Gemini API key is sent in a request header, not included in its URL.
- SQL, Supabase RLS, persistence, and quota behavior still need validation against a configured Supabase project; no Supabase credentials are available in this workspace.
- The live provider path and Supabase sign-in cannot be exercised without the user's provider/Supabase credentials. Configure `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` for live quiz generation.

## Update: sign-in gate, attachments, math, PWA
- Sign-in/sign-up screen is shown on open when Supabase is configured; session is kept in localStorage and refreshed automatically.
- Chat accepts photos, PDFs (<2.5 MB), video (frames), YouTube links (Gemini) and web links (server-side page text).
- AI calls: key rotation, per-key cooldown on 429, model fallback lists, total time budget, friendlier errors.
- Markdown + KaTeX rendering; math prompts require step-by-step LaTeX with verification.
- Blinking logo while thinking; watermark only on empty home; keyboard only lifts the composer.
- PWA: manifest.webmanifest, sw.js, icons in assets/.

## Update: typing answers, generating card, 9-key switching
- Chat answers now type out word by word (math/code blocks appear when complete); KaTeX output is cached while typing.
- Quiz/content show a visible blinking-logo "Generating…" card with changing steps until the result is ready (no more disappearing toast).
- When a key's quota is full (429) the whole key is skipped and the next key is used; then the next provider. Quiz: Cloudflare→Gemini→Groq. Content: Gemini→Groq→Cloudflare. Chat: Groq→Gemini (files: Gemini). 3 keys x 3 providers = 9 keys.
- JSON (quiz/content) attempts get 28s instead of 12s so 30-question quizzes do not time out.

## Update 2 (reliability, copy/speak/delete, settings, dark mode)
- AI: Groq, Cerebras, Gemini, OpenRouter, Cloudflare in one fallback chain; quota is tracked per key AND per model; automatic wait-and-retry (server + app) so errors appear only when everything is used up.
- Chat, Quiz and Content now read photos, PDFs and links (web pages + YouTube).
- Copy buttons (each content section, Copy all, chat messages); read-aloud speaker on answers.
- Permanent delete: single chat, quiz, content, or everything (api/history.js actions delete-chat / delete-quiz / delete-content / delete-all).
- New Settings: Profile, Usage, Preferences, Capabilities, Permissions, Color mode, Font style, Voice, Haptics, Notifications, Time & focus, Privacy, Sharing, Log out.
- New optional env vars: CEREBRAS_API_KEY(_2/_3), OPENROUTER_API_KEY(_2/_3).

## Update: 3 providers x 6 keys, OpenRouter + Cerebras removed
- Active providers: Groq, Gemini, Cloudflare Workers AI. Each supports 6 keys (`KEY`, `KEY_2` ... `KEY_6`) = 18 total. OpenRouter and Cerebras code/env vars removed (paid).
- Cloudflare: optional per-key account id `CLOUDFLARE_ACCOUNT_ID_2.._6` (falls back to `CLOUDFLARE_ACCOUNT_ID`).

## Update: Chat / Image selector
- Composer has a Chat / Image selector (next to +). Image mode calls `/api/image` (lib/ai/image.js) with its OWN keys: `IMAGE_API_KEY` ... `_6` (+ `IMAGE_ACCOUNT_ID[_N]`, optional `IMAGE_MODEL`, default flux-1-schnell). It never uses the text provider keys.
- Pictures are stored on the device only (`vp_media`, newest 10) and shown in the sidebar Media row; they are not saved on the server.
