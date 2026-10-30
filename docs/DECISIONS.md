# Decisions

- Kept the original UI locked and added overlay screens, drawers, and new functionality above it.
- Built a static prototype that runs immediately without installation or build steps.
- Kept settings and anonymous demo state in localStorage; signed-in generated history and usage are account-scoped in Supabase.
- Enforce a default cap of 20 AI requests per UTC day per account across all generation modes.
- Kept a static demo mode for local UI work while adding an authenticated server-side path for Groq, Gemini, and Cloudflare Workers AI.
- Store provider secrets only in server environment variables; Supabase access tokens are validated before API generation.
- Keep each generation mode on its assigned provider: rotate Groq and Gemini API keys and Cloudflare Workers AI tokens in priority order, and never fail over between unrelated providers.
- Use the user's supplied logo as a softly blended watermark and in app branding, without replacing the approved mobile-first layout.
- Removed the incomplete watermark embed from the runnable app shell; it had been truncated in the source and broke HTML parsing. The standalone original and its backup were left unchanged.
- Use fixed model IDs in code for Groq, Gemini, and Cloudflare Workers AI; credentials remain server environment variables. Provider availability, free tiers, and model support can change.
