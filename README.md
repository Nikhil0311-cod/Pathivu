<div align="center">

<img src="assets/logo.jpg" width="132" alt="Pathivu Logo" />

# Pathivu

**Fast, multi-tier On-Duty management for students, faculty, and HODs.**

*Zero paper slips. Zero servers to babysit. Clone, answer a few prompts, and go live on Cloudflare's free tier in 2 minutes.*

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Cloudflare D1](https://img.shields.io/badge/Database-D1%20SQLite-0051C3?style=flat-square&logo=sqlite&logoColor=white)](https://developers.cloudflare.com/d1/)
[![Web Push PWA](https://img.shields.io/badge/Notifications-Web%20Push%20PWA-4F46E5?style=flat-square)](https://developer.mozilla.org/en-US/docs/Web/API/Push_API)
[![Free Tier Ready](https://img.shields.io/badge/Hosting-%240%20Free%20Tier-10B981?style=flat-square)](https://developers.cloudflare.com/workers/platform/pricing/)
[![License: MIT](https://img.shields.io/badge/License-MIT-amber?style=flat-square)](LICENSE)

[**Quickstart (2 Minutes)**](#-quickstart-clone--deploy) &nbsp;&bull;&nbsp; [**How It Works**](#-how-it-works) &nbsp;&bull;&nbsp; [**Features**](#-features) &nbsp;&bull;&nbsp; [**Custom Domains**](#-optional-configuration)

</div>

---

## Why Pathivu?

Managing campus On-Duty (OD) requests with paper forms, WhatsApp threads, and scattered spreadsheets slows everyone down. **Pathivu** (*Tamil for "record / registration"*) replaces the entire workflow with a single, edge-hosted web app that runs **24/7 on Cloudflare's free tier** — no VPS, no Docker, no credit card needed for D1 storage.

```
┌─────────────┐       ┌───────────────────┐       ┌────────────────┐
│   Student   │ ────► │   Class Teacher   │ ────► │      HOD       │
│  Submits OD │       │ Reviews Own Class │       │ Final Approval │
│  + Evidence │       │  (Bulk / Single)  │       │  + Mobile Push │
└─────────────┘       └───────────────────┘       └────────────────┘
```

---

## Features Built for Real Campuses

| Role | What They Get |
|---|---|
| **Students** | Submit OD requests with proof (PNG, JPG, DOC, PDF ≤ 512 KB), track **Technical / Non-Technical** semester balance, receive instant mobile push updates, and request password resets directly from their Class Teacher. |
| **Class Teachers** | Strict class-scoped view — see **only** their own class's OD queue, password reset requests, and student roster. Add students individually or via CSV import, bulk-recommend/reject requests, and export class reports. |
| **HODs & Deans** | Final approval queue receives requests **only after** Class Teacher approval. Bulk approve/reject multiple ODs in one click, create classes, assign teachers, and start/reset semester OD counts for all students. |
| **Superusers** | Directly create active **HOD** and **Dean** accounts with zero delegation keys required, manage all departments, and export institution-wide OD reports. |

### Highlights
- **5 OD Categories:** *Technical* (configurable limit, default 7), *Non-Technical* (default 5), *Club Organiser / Volunteer*, *In-Campus OD*, and *Other* (custom reason required).
- **One-Click Exports:** A single **Export** dialog exports filtered OD history by **Student**, **Class**, or **Department** over any **Date Range** as **CSV**, **Excel (`.xls`)**, **Word (`.doc`)**, or **PDF**.
- **Mobile Web Push (Built In):** Native VAPID ES256 Web Push notifications via Service Worker for students, teachers, and HODs — works on Android, desktop, and iOS Home Screen PWAs.
- **Near-Real-Time Updates:** Smart background polling (4–5s, pauses when tabs are hidden) keeps queues and statuses synced without manual refreshes.
- **Light & Dark Themes** across both Student and Admin portals.

---

## Quickstart (Clone & Deploy)

**Prerequisites:** [Node.js 18+](https://nodejs.org/) and a free [Cloudflare account](https://dash.cloudflare.com/sign-up).

```bash
git clone https://github.com/Nikhil0311-cod/Pathivu.git
cd Pathivu
npm install
npm run setup
```

The interactive **`npm run setup`** wizard will ask you for:
1. Your **institution / college name**
2. Your **admin username, email, and password**
3. Your **Technical** and **Non-Technical** OD limits per semester
4. Optional **custom domains** (or just press **Enter** to deploy to free `*.workers.dev`)
5. Optional **Google OAuth Client ID** (or press **Enter** to skip)

Then it automatically creates your **D1 database**, applies the schema, generates fresh **VAPID Web Push keys** and signing secrets, seeds your admin account, and deploys **Pathivu** live.

### Accessing Your Portal

- **Student Portal:** `https://<your-worker>.workers.dev/student` *(or your custom student domain)*
- **Admin Portal:** `https://<your-worker>.workers.dev/admin` *(or your custom admin domain)*

---

## Optional Configuration

### Custom Domains & Google Sign-In
You can enter these right inside `npm run setup`, or update `wrangler.jsonc` later and run:

```bash
npm run deploy
```

### Local Development
```bash
npm run dev
```

---

## Project Structure

```text
Pathivu/
├── assets/logo.jpg           # Pathivu seal logo (used in README)
├── public/
│   ├── student.html          # Student OD Portal
│   ├── admin.html            # Teacher / HOD / Dean / Superuser Portal
│   └── static/
│       ├── logo.jpg          # App icon, favicon & sidebar brand logo
│       └── js/icons.js       # SVG UI icon set
├── src/index.js              # Cloudflare Worker API & Web Push sender
├── scripts/setup.mjs         # Interactive clone-and-deploy setup wizard
├── schema.sql                # Cloudflare D1 SQLite schema
├── wrangler.jsonc            # Cloudflare Workers configuration
└── package.json
```

---

## License

Released under the [MIT License](LICENSE). Free for campuses, student clubs, and open-source contributors everywhere.
