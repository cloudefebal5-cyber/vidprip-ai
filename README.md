# VidPrep AI

Mobile-first HTML/CSS/JavaScript app with Vercel functions and Supabase Auth. The home screen follows the supplied reference and uses the supplied VidPrep logo as its soft watermark and drawer branding.

## Run the UI demo

The static demo needs no credentials:

```powershell
python -m http.server 8123
```

Open `http://localhost:8123/`. Without the Vercel APIs and credentials, generation is clearly labelled demo output and data stays in browser storage.

## Connect live AI

The browser sends authenticated requests to `/api/chat`, `/api/quiz-generate`, and `/api/content-generate`. Chat keeps follow-up messages in the same conversation and sends prior turns as context. Provider keys stay on the server. The API validates the Supabase access token, then each feature uses only its assigned provider and tries its configured keys in order: chat uses Groq keys 1→2→3, quizzes use Cerebras keys 1→2→3, and content uses Gemini keys 1→2→3. If one key fails (including quota/rate-limit errors), the next configured key for that same provider is tried. It does not switch a chat request to Cerebras or Gemini. For an image-based quiz, Gemini keys extract the study text first, then Cerebras generates the quiz; this combined action uses one daily request.

1. Create a Supabase project and configure email/password sign-in.
2. Create keys with each AI provider you want to use:
   - [Groq API keys](https://console.groq.com/keys)
   - [Google AI Studio API keys](https://aistudio.google.com/apikey)
   - [Cerebras Cloud](https://cloud.cerebras.ai/)
3. Copy `.env.example` to `.env` for local Vercel development, or configure the same values in Vercel Project Settings → Environment Variables.
4. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. Keep the service-role key only in server environment variables; never expose it to the browser. In Vercel Project Settings → Environment Variables, configure the three keys for each feature you want live:
   - Chat: `GROQ_API_KEY`, `GROQ_API_KEY_2`, `GROQ_API_KEY_3`
   - Quiz: `CEREBRAS_API_KEY`, `CEREBRAS_API_KEY_2`, `CEREBRAS_API_KEY_3`
   - Content: `GEMINI_API_KEY`, `GEMINI_API_KEY_2`, `GEMINI_API_KEY_3`
   
   Use three separate valid API keys from the same provider for each group. Keys are attempted in numeric order; unset slots are skipped. Quiz photos support JPEG, PNG, and WebP files smaller than 2 MB. Set the matching model ID if that provider has changed its available models.
5. Install Node.js, run `npm install`, then start the Vercel development server with `npx vercel dev`. Deploy after verifying sign-in and AI generation.

Provider free tiers, model availability, rate limits, and terms can change. They are controlled by each provider and are not guaranteed by this app. Never put AI keys or the Supabase service-role key in browser code. Do not share API keys in chat; enter them privately in Vercel.

## Supabase data

Run `supabase/schema.sql` in the Supabase SQL Editor before using live accounts. It creates the profile trigger, user-owned chat/quiz/content tables, row-level security policies, and atomic daily usage RPCs. Existing and new Auth users receive a matching profile.

Signed-in chat exchanges, quizzes, and content outlines are saved to Supabase and loaded from the account history endpoint. Chat turns append to their conversation, and submitted quiz answers and scores are saved with the quiz. AI generation is limited to 20 requests per account per UTC day across chat, quiz, and content. Server-only service-role RPCs reserve and release usage so browser users cannot edit or refund their own quota directly. The drawer shows the current usage after sign-in. Settings and anonymous demo history remain browser-local.

Live persistence and usage require the Vercel functions, the Supabase schema, and `SUPABASE_URL` plus `SUPABASE_ANON_KEY`. Verify the SQL setup and sign-in against your own Supabase project before deployment; this workspace does not contain project credentials.
