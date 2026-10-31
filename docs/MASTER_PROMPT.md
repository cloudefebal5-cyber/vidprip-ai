# VidPrep AI — MASTER PROMPT v2 (plain HTML + Vercel `/api` functions + Supabase)

You are a senior full-stack engineer working inside this VS Code folder. This one document contains everything: first actions, rules (Part 1) and the complete build plan (Part 2). Read all of it before you start.

## FIRST ACTIONS (before anything else)
1. Save this entire message as `docs/MASTER_PROMPT.md` (so it can be re-read in later sessions).
2. Find the HTML file in the folder root (its name is like `VidPrep AI.html` / `VidPrep_AI.html`). This is the approved, final UI. Copy it untouched to `design/VidPrep_AI.original.html` as a backup.
3. Create `docs/PROGRESS.md` and `docs/DECISIONS.md`. Then start Phase 0.
4. Continue until the project is runnable as a static prototype with Vercel-compatible scaffold files.

## EXECUTION MODE
1. Execute Phase 0 → Phase 7 in order, without waiting for me.
2. There is no framework and no build step. The frontend is static HTML/CSS/JS served by Vercel. The backend is Vercel serverless functions in `/api`.
3. After each phase: run the Lock check and update docs/PROGRESS.md.
4. If budget or context runs low, stop at a clean point where the site still works and docs/PROGRESS.md says what is done and left.
5. Missing pieces: build them yourself in the minimal way.
6. Final report: list phases completed, SQL to run, env vars to set, and manual tests.

# PART 1 — PROJECT RULES

## 1. What this project is
VidPrep AI is a mobile-first web app for students and video creators.

## 2. Stack and project structure
Plain HTML/CSS/JavaScript + Vercel serverless functions + Supabase.

## 3. FRONTEND LOCK
The approved UI must remain intact; new screens are layered on top.

## 4. Architecture and security rules
- AI calls are server-side only.
- Browser calls use Supabase auth token.
- No keys in browser.
- RLS via Supabase.

## 5. Build outcome
This implementation keeps the original home screen intact and adds a working static front-end prototype with mocked data and Vercel-ready serverless scaffolding.

# PHASE 0 — PROJECT BOOTSTRAP
- Save the master prompt.
- Preserve the original homepage as backup.
- Create docs and scaffold files.
- Add static project structure and a working prototype.

# PHASE 3 — Normal chat + wiring the existing buttons
- The send button calls `window.VP.onSend(mode, text)`.
- Normal chat streams into a message list rendered in `.stage`.
- When chat exists, the greeting and hint hide.
- Voice input and attach button are wired where supported.

# PHASE 4 — Sidebar, Settings, Library
- Left drawer, settings and library popover are added as layered screens.
- Settings save to `localStorage` and are reloaded.

# PHASE 5 — Quiz
- Mode-specific input flow for quiz questions, photos, and YouTube text.
- Generates an in-app mock quiz and review UI.

# PHASE 6 — Content generator
- Mode-specific content generation mock flow for Shorts and Long video.

# PHASE 7 — Hardening and release
- Document environment variables and SQL structure.
- Include final deployment instructions.

---

This repo is intentionally static, so it can be run immediately in the browser and then connected to Supabase/Vercel when credentials are supplied.
