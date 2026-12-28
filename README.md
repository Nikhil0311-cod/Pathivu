<div align="center">

<img src="assets/logo.jpg" width="112" alt="Pathivu Logo" />

# Pathivu

### *Paperless On-Duty management for modern campuses — deployed free in 2 minutes.*

**No paper slips. No WhatsApp chaos. No servers to babysit.**<br/>
Run a complete, multi-tier Student &amp; Faculty OD portal 24/7 on Cloudflare's free tier — with built-in mobile push notifications, semester quotas, and one-click exports.

<br/>

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Cloudflare D1](https://img.shields.io/badge/D1-SQLite%20Edge%20DB-0051C3?style=for-the-badge&logo=sqlite&logoColor=white)](https://developers.cloudflare.com/d1/)
[![Web Push PWA](https://img.shields.io/badge/Web%20Push-PWA%20Ready-4F46E5?style=for-the-badge&logo=pwa&logoColor=white)](https://developer.mozilla.org/en-US/docs/Web/API/Push_API)
[![Cost: $0](https://img.shields.io/badge/Hosting-%240%20Free%20Tier-10B981?style=for-the-badge)](https://developers.cloudflare.com/workers/platform/pricing/)
[![Issues: 48h SLA](https://img.shields.io/badge/Issues%20%26%20Features-Resolved%20in%2048h-2563EB?style=for-the-badge)](https://github.com/Nikhil0311-cod/Pathivu/issues)
[![License: MIT](https://img.shields.io/badge/License-MIT-B45309?style=for-the-badge)](LICENSE)

<br/>

[Quickstart](#-quickstart--clone-run-host) &nbsp;&bull;&nbsp;
[What's New](#-whats-new) &nbsp;&bull;&nbsp;
[Features](#-everything-your-campus-needs) &nbsp;&bull;&nbsp;
[Screenshots](#-live-portal-screenshots) &nbsp;&bull;&nbsp;
[Workflow](#-how-approvals-flow) &nbsp;&bull;&nbsp;
[Roles](#-role-matrix) &nbsp;&bull;&nbsp;
[Docs](#-deep-dive)

<br/>

<img src="assets/banner.svg" alt="Pathivu Admin & Student Portal Preview" width="100%" />

</div>

---

## Why Pathivu?

*Pathivu* (**பதிவு** — Tamil for *"record / registration"*) replaces clipboards, email chains, and scattered spreadsheets with one fast, edge-hosted web app. It runs entirely on **Cloudflare Workers + D1 SQLite** — zero Docker containers, zero VPS bills, and **no credit card required**.

---

## What's New

Recent design, UX, and security refinements from the latest campus rollout:

- **Deep Black Carbon Dark Mode** — High-contrast dark palette (`#050506` canvas, `#101013` cards, `#F4F4F5` primary actions with `#09090B` ink) paired with a refined Navy &amp; Sky light theme.
- **Compact, Distraction-Free Interface** — Slim `h-12` top bars, crisp typography/control sizing, and removal of redundant subtitles, eyebrow labels, top-bar live/theme pills, and auth-screen `HttpOnly` badges.
- **Redesigned Settings List** — Replaced the multi-card grid with one clean vertical list: inline clickable **Light / Dark** preview cards, a single-row **Mobile Notifications** toggle switch (with unsubscribe &amp; Service Worker auto-refresh), and an expandable **Password** row.
- **Inline PDF Evidence Preview Fix** — Scoped `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'self'` strictly to evidence endpoints (keeping `DENY` / `'none'` everywhere else) so attached PDFs preview cleanly inside modals without `refused to connect`.
- **Streamlined Approvals &amp; Reporting** — 5-column OD Queue with sticky bulk-action bar, right-side **SlideOver** student OD history drawer with date-range exports (`CSV` / `XLS` / `DOC` / `PDF`), Academic Hierarchy nesting Minors under Majors, human-readable Audit Log pills with expandable JSON snapshots, and Student 3-step visual approval steppers (`Submitted → Teacher → HOD`).
- **True 1:1 Squircle Logo &amp; Favicon** — Enforced `aspect-ratio: 1 / 1` squircle rendering and a dedicated `256×256` PNG favicon so the tab icon never stretches or squishes.

---

## Everything Your Campus Needs

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Multi-Tier Approvals</h3>
      Requests move cleanly from <strong>Student &rarr; Class Teacher &rarr; HOD</strong>. HODs only see requests <em>after</em> the Class Teacher approves, with bulk select &amp; approve built in.
    </td>
    <td width="50%" valign="top">
      <h3>Smart Semester Quotas</h3>
      Automatic tracking for <strong>Technical</strong> (default 7), <strong>Non-Technical</strong> (default 5), <em>Club Organiser / Volunteer</em>, <em>In-Campus OD</em>, and <em>Other</em> — with one-click semester resets by HODs.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Instant Mobile Push</h3>
      Native <strong>VAPID ES256 Web Push</strong> notifications via Service Worker for students, teachers, and HODs on Android, desktop, and iOS Home Screen PWAs — zero third-party keys.
    </td>
    <td width="50%" valign="top">
      <h3>One-Click Reports</h3>
      A single <strong>Export</strong> dialog exports OD history filtered by <strong>Student</strong>, <strong>Class</strong>, or <strong>Department</strong> and <strong>Date Range</strong> as <code>CSV</code>, <code>XLS</code>, <code>DOC</code>, or <code>PDF</code>.
    </td>
  </tr>
</table>

---

## Live Portal Screenshots

> [!NOTE]
> These screenshots are taken from a live campus deployment for representation — so they show a custom **VISION** name, logo, and institution label. When you deploy **Pathivu**, your portal uses the **Pathivu** seal logo and whatever institution name you enter during `npm run setup`.

### Desktop — Student &amp; Admin Portals (Light &amp; Dark Modes)

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="assets/screenshots/student-apply.png" alt="Student Portal — Apply for OD (Light Mode)" width="100%" />
      <br/><sub><strong>Student Portal (Light)</strong> — Semester balance &amp; period/day selection</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="assets/screenshots/student-apply-dark.png" alt="Student Portal — Apply for OD (Dark Mode)" width="100%" />
      <br/><sub><strong>Student Portal (Dark)</strong> — Deep Black Carbon dark mode</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="assets/screenshots/admin-od-light.png" alt="Admin Portal — OD & Permissions (Light Mode)" width="100%" />
      <br/><sub><strong>Admin OD &amp; Permissions (Light)</strong> — Audit log, filters &amp; exports</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="assets/screenshots/admin-access-dark.png" alt="Admin Portal — Access & Teacher Class Assignment (Dark Mode)" width="100%" />
      <br/><sub><strong>Admin Access &amp; Classes (Dark)</strong> — Assign, revoke &amp; manage staff</sub>
    </td>
  </tr>
</table>

### Mobile — Student &amp; Admin Portals

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="assets/screenshots/mobile-student-apply.jpg" alt="Mobile Student — Apply for OD" width="60%" />
      <br/><sub><strong>Student Portal (Mobile)</strong> — OD balance &amp; application form</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="assets/screenshots/mobile-admin-od.jpg" alt="Mobile Admin — OD & Permissions" width="60%" />
      <br/><sub><strong>Admin Portal (Mobile)</strong> — OD queue &amp; bottom app bar</sub>
    </td>
  </tr>
</table>

---

## How Approvals Flow

```mermaid
flowchart LR
    S["Student Portal<br/>Submits OD + Proof"] --> T["Class Teacher<br/>Class-Scoped Queue"]
    T -- "Approves / Bulk" --> H["HOD / Dean<br/>Final Approval"]
    T -- "Rejects" --> N["Mobile Web Push<br/>+ Live Status Sync"]
    H -- "Approves / Rejects" --> N
    H --> E["Export Reports<br/>CSV · XLS · DOC · PDF"]
```

---

## Role Matrix

| Capability | Student | Class Teacher | HOD / Dean | Superuser |
|---|:---:|:---:|:---:|:---:|
| Submit OD with evidence (PNG, JPG, DOC, PDF &le; 512 KB) | Yes | — | — | — |
| View Technical / Non-Technical semester balance | Yes | Yes | Yes | Yes |
| Class-scoped OD queue &amp; student list | — | Own Class | Dept Classes | All |
| Approve / reject single or bulk requests | — | Forward to HOD | Final | Final |
| Add students individually or via CSV | — | Yes | Yes | Yes |
| Create classes &amp; assign teachers | — | — | Yes | Yes |
| Start / reset semester OD counts | — | — | Yes | Yes |
| Resolve student password reset requests | — | Own Class | Dept | All |
| Create HOD / Dean accounts directly | — | — | — | Yes |
| Export OD history (CSV / XLS / DOC / PDF) | — | Own Class | Dept / Class | All |

---

## Quickstart — Clone, Run, Host

**Prerequisites:** [Node.js 18+](https://nodejs.org/) and a free [Cloudflare account](https://dash.cloudflare.com/sign-up).

```bash
git clone https://github.com/Nikhil0311-cod/Pathivu.git
cd Pathivu
npm install
npm run setup
```

### What `npm run setup` Does Automatically

| Step | Action |
|---:|---|
| 1 | Asks for your **institution name**, **admin credentials**, and **semester OD limits** |
| 2 | Asks for optional **custom domains** (or press `Enter` for free `*.workers.dev`) &amp; **Google OAuth** |
| 3 | Creates your **Cloudflare D1** database and applies `schema.sql` |
| 4 | Generates fresh **signing secret** + **VAPID Web Push keys** |
| 5 | Seeds your first **Superuser** account and deploys **Pathivu** live |

### Live Portal URLs

- **Student Portal:** `https://<your-worker>.workers.dev/student` *(or your custom student domain)*
- **Admin Portal:** `https://<your-worker>.workers.dev/admin` *(or your custom admin domain)*

> **Tip:** Both portals are mobile-responsive out of the box — students and faculty can tap **Add to Home Screen** on Android or iOS for an app-like experience with push alerts.

---

## Deep Dive

<details>
<summary><strong>OD Categories &amp; Semester Limits</strong></summary>

- **Technical** *(default limit: 7 per semester)* — hackathons, symposiums, workshops, competitions.
- **Non-Technical** *(default limit: 5 per semester)* — cultural events, sports, fests.
- **Club Organiser / Volunteer** — student club leadership and event volunteering.
- **In-Campus OD** — approved on-campus duties and coordination.
- **Other** — requires a custom reason text from the student.

Limits are configurable during `npm run setup` or anytime inside `wrangler.jsonc`. HODs can start a new semester and reset all student counts in one click from the **OD &amp; Permissions** page.

</details>

<details>
<summary><strong>Custom Domains &amp; Google Sign-In</strong></summary>

You can configure custom domains (e.g. `student.yourcollege.edu` and `admin.yourcollege.edu`) and Google OAuth Client ID during `npm run setup`, or edit `wrangler.jsonc` later and redeploy with:

```bash
npm run deploy
```

</details>

<details>
<summary><strong>Mobile PWA &amp; Web Push Notifications</strong></summary>

Pathivu uses native **VAPID ES256 Web Push** directly inside the Cloudflare Worker (no Firebase, no OneSignal, no extra accounts).

- **Android / Desktop Chrome / Edge:** Automatically prompts for notifications once signed in.
- **iOS Safari (16.4+):** Tap **Share &rarr; Add to Home Screen**, open Pathivu from the icon, and sign in to receive push alerts.

</details>

<details>
<summary><strong>Local Development</strong></summary>

```bash
npm run dev
```

Runs the Cloudflare Worker and local D1 SQLite database via Wrangler with hot reload.

</details>

<details>
<summary><strong>Project Structure</strong></summary>

```text
Pathivu/
├── assets/
│   ├── logo.jpg              # Pathivu institutional seal logo
│   ├── banner.svg            # Crisp HiDPI README showcase banner
│   └── screenshots/          # Real portal screenshots (desktop & mobile)
├── public/
│   ├── student.html          # Student OD Portal (responsive + PWA)
│   ├── admin.html            # Teacher / HOD / Dean / Superuser Portal
│   └── static/
│       ├── logo.jpg          # App icon, favicon & sidebar logo
│       └── js/icons.js       # SVG icon library
├── src/
│   ├── auth.js               # Auth, fail-closed tokens, scoping & evidence validation
│   └── index.js              # Cloudflare Worker API & Web Push engine
├── tests/
│   └── security.test.mjs     # Unit tests (run with `npm test`)
├── scripts/
│   └── setup.mjs             # Interactive clone-and-deploy wizard
├── schema.sql                # Cloudflare D1 SQLite database schema
├── wrangler.jsonc            # Cloudflare Workers configuration
├── AGENTS.md                 # Documentation & invariants for AI coding systems
└── package.json
```

</details>

---

## Contributing &amp; Support

> [!TIP]
> **48-Hour Resolution Guarantee:** Bug reports, issues, and feature requests opened on [GitHub Issues](https://github.com/Nikhil0311-cod/Pathivu/issues) will be reviewed and resolved within **48 hours**.

Issues, PRs, and campus feature ideas are welcome! Fork the repo, make your improvements, and open a pull request.

- **Working with an AI coding assistant?** Point it to [`AGENTS.md`](AGENTS.md) for the complete architecture, security invariants, frontend conventions, and verification commands.

## License

Released under the **[MIT License](LICENSE)** — free for colleges, departments, student clubs, and open-source builders everywhere.
