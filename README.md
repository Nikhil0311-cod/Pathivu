# Pathivu

> Fast, multi-tier On-Duty management for students, faculty, and HODs.

**Pathivu** is a lightweight, 100% serverless On-Duty (OD) request and approval portal built on **Cloudflare Workers** and **Cloudflare D1** (SQLite). Zero servers to manage, runs 24/7 on Cloudflare's free tier, and deploys in minutes.

---

## Features

- **Multi-Tier OD Approval Workflow**
  - Student submits OD request with supporting evidence (PNG, JPG, DOC, PDF up to 512 KB) → routed strictly to their assigned **Class Teacher**.
  - After Class Teacher approval, the request forwards to the department **HOD** for final approval.
  - Supports **Bulk Approve / Reject** checkboxes for fast batch reviews.
- **OD Categories & Semester Quotas**
  - Categories: **Technical** (7/semester), **Non-Technical** (5/semester), **Club Organiser / Volunteer**, **In-Campus OD**, and **Other** (custom reason required).
  - Live balance card for students and per-student remaining quota pills for teachers & HODs.
  - **HOD / Dean / Superuser** controls to start and reset semester counts for all students.
- **Role-Based Access & Roster Management**
  - **Superuser** can directly create active **HOD** and **Dean** accounts (no delegation key needed).
  - **HOD** can create classes and assign/create **Class Teachers**.
  - **Teachers** see only their assigned class's OD queue, password reset requests, and student roster.
  - Add students individually or via **CSV import** — no special hardware or enrollment required.
- **One-Click Report Export**
  - Single **Export** dialog on the OD Audit Log and inside each student's OD History modal.
  - Export by **Student**, **Class**, or **Department** over any **Date Range** as **CSV**, **Excel (`.xls`)**, **Word (`.doc`)**, or **PDF**.
- **Mobile Web Push Notifications & Real-Time Updates**
  - Built-in Web Crypto **VAPID ES256** Web Push notifications for students, teachers, and HODs (works via Service Worker on Android/desktop and iOS Home Screen PWAs).
  - Smart background polling (4–5s, pauses when tab is hidden) keeps queues and statuses up to date without manual refreshes.
- **Student Forgot Password Flow**
  - Routes reset requests straight to the student's assigned Class Teacher (or Superuser) for quick resolution.
- **Dark & Light Themes** across both Student and Admin portals.

---

## Quickstart (Clone & Deploy in ~2 Minutes)

Prerequisites: **Node.js 18+** and a free **Cloudflare account**.

```bash
git clone https://github.com/<your-username>/Pathivu.git
cd Pathivu
npm install
npm run setup
```

`npm run setup` automatically:
1. Signs you in to Cloudflare Wrangler (if needed).
2. Creates a Cloudflare **D1** database (`pathivu-db`) and writes its ID into `wrangler.jsonc`.
3. Applies `schema.sql` to your remote D1 database.
4. Generates fresh **EC P-256 VAPID keys** (for mobile Web Push) and a strong `VISION_TOKEN_SECRET`.
5. Seeds a default Superuser account and default semester quota config.
6. Deploys the Worker + static frontend live to `*.workers.dev`.

### Default Login

After deploying, open:
- **Student Portal:** `https://<your-worker>.workers.dev/student`
- **Admin Portal:** `https://<your-worker>.workers.dev/admin`

| Field | Default |
|---|---|
| Username | `admin` |
| Password | `Admin@123` |

> **Important:** Change the default admin password immediately after signing in.

---

## Optional Configuration

### Custom Domains
To attach separate subdomains (e.g., `student.yourdomain.com` and `admin.yourdomain.com`), add them in `wrangler.jsonc`:

```jsonc
"routes": [
  { "pattern": "student.yourdomain.com/*", "zone_name": "yourdomain.com" },
  { "pattern": "admin.yourdomain.com/*", "zone_name": "yourdomain.com" }
],
"vars": {
  "VISION_STUDENT_DOMAIN": "student.yourdomain.com",
  "VISION_ADMIN_DOMAIN": "admin.yourdomain.com"
}
```

### Google Sign-In (Optional)
Create an OAuth 2.0 Web Client ID in Google Cloud Console and set `VISION_GOOGLE_CLIENT_ID` in `wrangler.jsonc` `vars`.

### Local Development
```bash
npm run dev
```

### Subsequent Deploys
```bash
npm run deploy
```

---

## Project Structure

```text
Pathivu/
├── src/index.js              # Cloudflare Worker API & Web Push sender
├── public/
│   ├── student.html          # Student OD Portal
│   ├── admin.html            # Teacher / HOD / Dean / Superuser Portal
│   └── static/js/icons.js    # SVG UI icons
├── schema.sql                # Cloudflare D1 SQLite schema
├── scripts/setup.mjs         # One-command setup & deploy script
├── wrangler.jsonc            # Cloudflare Workers configuration
└── package.json
```

---

## License

[MIT License](LICENSE)
