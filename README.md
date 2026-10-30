# VidPrep AI

Mobile-first HTML/CSS/JavaScript app with Vercel functions and Supabase Auth. The home screen follows the supplied reference and uses the supplied VidPrep logo as its soft watermark and drawer branding.

## Run the UI demo

The static demo needs no credentials:

```powershell
python -m http.server 8123
```

Open `http://localhost:8123/`. Without the Vercel APIs and credentials, generation is clearly labelled demo output and data stays in browser storage.

## Connect live AI

The browser sends authenticated requests to `/api/chat`, `/api/quiz-generate`, and `/api/content-generate`. Chat keeps follow-up messages in the same conversation and sends prior turns as context. Provider credentials stay on the server. The API validates the Supabase access token and keeps each feature on its assigned provider: chat uses Groq keys 1→2→3, quizzes use Cloudflare Workers AI tokens 1→2→3, and content uses Gemini keys 1→2→3. If one credential fails, the next configured credential for that same provider is tried. It does not switch between unrelated providers. For an image-based quiz, Gemini keys extract the study text first, then Cloudflare Workers AI generates the quiz; this combined action uses one daily request.

1. Create a Supabase project and configure email/password sign-in.
2. Create keys with each AI provider you want to use:
   - [Groq API keys](https://console.groq.com/keys)
   - [Google AI Studio API keys](https://aistudio.google.com/apikey)
   - [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/)
3. Copy `.env.example` to `.env` for local Vercel development, or configure the same values in Vercel Project Settings → Environment Variables.
4. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. Keep the service-role key only in server environment variables; never expose it to the browser. In Vercel Project Settings → Environment Variables, configure:
   - Chat: `GROQ_API_KEY`, `GROQ_API_KEY_2`, `GROQ_API_KEY_3`
   - Quiz: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_API_TOKEN_2`, `CLOUDFLARE_API_TOKEN_3`
   - Content: `GEMINI_API_KEY`, `GEMINI_API_KEY_2`, `GEMINI_API_KEY_3`
   
   Create Cloudflare API tokens with Workers AI access and use the Account ID from your Cloudflare dashboard. Tokens share the same Cloudflare account quota; adding tokens does not increase that quota. The model IDs are set in code, so no model environment variables are needed. Provider credentials are attempted in numeric order; unset slots are skipped. Quiz photos support JPEG, PNG, and WebP files smaller than 2 MB.
5. Install Node.js, run `npm install`, then start the Vercel development server with `npx vercel dev`. Deploy after verifying sign-in and AI generation.

Provider free tiers, model availability, rate limits, and terms can change. They are controlled by each provider and are not guaranteed by this app. Never put AI keys or the Supabase service-role key in browser code. Do not share API keys in chat; enter them privately in Vercel.

## Supabase data

Run `supabase/schema.sql` in the Supabase SQL Editor before using live accounts. It creates the profile trigger, user-owned chat/quiz/content tables, row-level security policies, and atomic daily usage RPCs. Existing and new Auth users receive a matching profile.

Signed-in chat exchanges, quizzes, and content outlines are saved to Supabase and loaded from the account history endpoint. Chat turns append to their conversation, and submitted quiz answers and scores are saved with the quiz. AI generation is limited to 20 requests per account per UTC day across chat, quiz, and content. Server-only service-role RPCs reserve and release usage so browser users cannot edit or refund their own quota directly. The drawer shows the current usage after sign-in. Settings and anonymous demo history remain browser-local.

Live persistence and usage require the Vercel functions, the Supabase schema, and `SUPABASE_URL` plus `SUPABASE_ANON_KEY`. Verify the SQL setup and sign-in against your own Supabase project before deployment; this workspace does not contain project credentials.
