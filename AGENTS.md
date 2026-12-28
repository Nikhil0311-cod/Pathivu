# AGENTS.md — Guide for AI Coding Systems

This file gives AI coding assistants (Cursor, Claude Code, Copilot, Codex, Gemini, Antigravity, etc.) the exact architecture, invariants, and conventions for working on **Pathivu**.

## Overview

**Pathivu** is a serverless, multi-tier campus **On-Duty (OD) Management Portal** built for **Cloudflare Workers** + **Cloudflare D1 (SQLite)** + **Workers Static Assets** + native **VAPID ES256 Web Push**.

- Zero build step for frontend (vanilla HTML, CSS, and JavaScript).
- Zero external frameworks or paid services required.
- Designed to be cloned and deployed via `npm run setup`.

## File Map

| Path | Responsibility |
|---|---|
| `src/auth.js` | Modular security core: PBKDF2 hashing, fail-closed HMAC-SHA256 tokens (`VISION_TOKEN_SECRET` required), header-only token extraction, strict DB-backed `requireAdmin` / `requireStudent`, class scoping, and evidence validation. |
| `src/index.js` | Cloudflare Worker entrypoint: REST API, D1 queries, Web Push ES256 sender, Service Worker generator (`/service-worker.js`, `/student/service-worker.js`), and hostname/path routing (`/student`, `/admin`). |
| `tests/security.test.mjs` | Zero-dependency Node unit test suite (`npm test`) covering fail-closed secrets, header-only token extraction, revoked/deleted account rejection, password hashing, class scoping, and evidence validation. |
| `public/student.html` | Single-file Student OD Portal (login/register, forgot-password request, semester OD balance, application form with evidence upload, live history, Web Push subscription, Light/Dark themes). |
| `public/admin.html` | Single-file Admin Portal for Teachers, HODs, Deans, and Superusers (pending OD queue with bulk approve/reject, audit history + CSV/XLS/DOC/PDF Export dialog, Class Student List + Student OD History modal, Access Requests & Teacher Class Assignment, semester quota reset, Light/Dark themes). |
| `public/static/logo.jpg` | Pathivu seal logo used as favicon, topbar/sidebar trigger, and login icon. |
| `public/static/js/icons.js` | Shared SVG UI icon dictionary (`UI_ICONS`). |
| `schema.sql` | Cloudflare D1 SQLite schema (`od_requests`, `student_notifications`, `admin_notifications`, `roster_cache`, `staff_cache`, `timetable_cache`, `app_config`, `system_keys`, `student_password_reset_requests`, `classes`, `push_subscriptions`). |
| `scripts/setup.mjs` | Interactive CLI wizard (`npm run setup`) that prompts for institution details, creates the D1 DB, applies `schema.sql`, generates secrets + VAPID keys, seeds the initial Superuser, and deploys. |
| `wrangler.jsonc` | Cloudflare Workers configuration, D1 binding (`DB`), Static Assets binding (`ASSETS`), optional custom domain routes, observability settings, and environment variables. |

## Core Invariants & Security Rules

Preserve these invariants when editing `src/index.js`, `public/admin.html`, or `public/student.html`:

1. **Strict Two-Tier Approval Workflow:**
   - New student requests start as `PENDING_TEACHER`.
   - Class Teachers approve/forward (`FORWARDED_TO_HOD`) or reject (`REJECTED_TEACHER`).
   - HODs/Deans see and act **only** on `FORWARDED_TO_HOD` requests in their pending queue (never `PENDING_TEACHER`), and approve (`APPROVED`) or reject (`REJECTED_HOD`).
2. **Role & Class Scoping:**
   - Always enforce `canAdminViewOd(...)` / `parseClassAccess(classAccess, defaultDept)` on admin read/write endpoints (`teacher-action`, `hod-action`, evidence previews, student lists, and password resets).
   - Teachers must only access their assigned class's data. Plain section tokens (e.g., `"A"`) must be scoped to the teacher's `department`.
   - HODs filter across classes within their department; Superusers can create HOD/Dean accounts directly without delegation keys.
3. **Authentication & Account Takeover Protection:**
   - `POST /api/student/register` must return `409 Conflict` if the student already has a password set.
   - Student password resets go through `student_password_reset_requests` and are resolved by the student's Class Teacher / HOD / Superuser.
   - Never log, echo, or commit `VISION_TOKEN_SECRET`, `VAPID_PRIVATE_JWK`, passwords, or user tokens.
4. **OD Categories & Semester Quotas:**
   - Categories: `TECHNICAL` (default limit `7`), `NON_TECHNICAL` (default limit `5`), `CLUB_VOLUNTEER`, `IN_CAMPUS`, and `OTHER` (requires custom reason text).
   - Limits are configurable via Worker env vars and reset/started per semester by HOD/Dean/Superuser.
5. **Evidence Uploads (D1 Free Tier):**
   - Allowed formats only: `PNG`, `JPG/JPEG`, `DOC/DOCX`, `PDF`.
   - Max file size: **512 KB** (stored as base64 in D1 so no credit card / R2 bucket is required). Reject unsupported formats client-side **and** server-side.

## Frontend Conventions

- **No infinite render loops:** Never call `fetchX().then(render)` unconditionally inside `render()` or page-builder functions like `odPage()`. Always guard initial fetches with a one-shot flag (`window._odInitialFetched` / `window._odFetching`) and reset on login/logout.
- **Polling:** Background auto-refresh runs every 4–5s, pauses when `document.hidden`, when modals are open, or when the sidebar / mobile More sheet is open.
- **Mobile UI:**
  - The slide-out sidebar drawer (`#sidebar`, `z-index: 950`, backdrop `z-index: 940`) works identically on desktop and mobile via `#sidebarLogoTrigger`.
  - `.modal-backdrop` must remain at `z-index: 1100` (above topbar `100`, bottom nav `800`, and sidebar `950`).
  - Wrap wide tables in `.table-wrap` or `.od-queue-wrap` with horizontal touch scrolling (`overflow-x: auto`).
- **Theming:** Support both Light and **Deep Black Carbon** Dark themes (`#050506` canvas, `#101013` surface, `#F4F4F5` primary buttons with `#09090B` `--color-on-primary` ink).
- **Compact Chrome:** Keep top bars slim (`h-12`) without redundant subtitles, institutional eyebrow labels, `Live`/`Sync` status pills, or `HttpOnly` auth-screen tags. Keep the brand icon/favicon as a true `1:1` squircle (`aspect-ratio: 1 / 1; object-fit: cover`).
- **Evidence Preview Security:** Scope `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'self'` strictly to evidence preview routes so inline PDF iframes load cleanly while all other routes stay `DENY` / `frame-ancestors 'none'`.
- **Settings List Pattern:** Use a single compact vertical list — inline clickable `Light` / `Dark` preview cards (no separate switch button), a single-row `Mobile Notifications` toggle switch with unsubscribe + opt-out persistence + Service Worker auto-refresh, and an expandable `Password` row.
- **HTML escaping:** Always pass user-supplied strings through `escapeHTML(...)` before injecting into template literals.

## Verification & Commands

```bash
# Local development with Wrangler + local D1
npm run dev

# Interactive first-time setup & deploy
npm run setup

# Deploy updates after setup
npm run deploy

# Syntax-check Worker and setup script
node --check src/index.js
node --check scripts/setup.mjs
```

When modifying `public/admin.html` or `public/student.html`, also verify all inline `<script>` blocks parse cleanly using Node's `vm.Script`.

## Open-Source & Privacy Rules

- Do **not** hardcode real college names, domains, Google Client IDs, D1 database IDs, VAPID keys, personal emails, or student register numbers in source files, docs, or screenshots.
- Keep `observability.enabled: true` and `observability.traces.enabled: true` in `wrangler.jsonc`.
- Keep changes minimal, readable, and dependency-free.
