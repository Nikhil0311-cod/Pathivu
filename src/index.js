/**
 * Pathivu — Serverless On-Duty (OD) Portal on Cloudflare Workers + D1
 * Serves Student Portal (/student) and Admin Portal (/admin)
 * with zero server setup using Cloudflare D1 and Web Push.
 */

const OD_ONLY_MESSAGE =
  "OD Portal active.";
const ALLOWED_ADMIN_ROLES = new Set(["superuser", "dean", "hod", "teacher", "technical"]);
const MAX_OD_EVIDENCE_BYTES = 512 * 1024;
const ALLOWED_OD_EXTS = new Set([".png", ".jpg", ".jpeg", ".doc", ".pdf"]);
const SAFE_MIMES = new Set(["application/pdf", "image/jpeg", "image/png", "application/msword"]);
const TOKEN_TTL_SECONDS = 7 * 24 * 3600;

const enc = new TextEncoder();
const dec = new TextDecoder();

function nowStr() {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

function jsonRes(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function isOdOnly(env) {
  const v = String(env.VISION_OD_ONLY_MODE ?? "true").trim().toLowerCase();
  return ["1", "true", "yes", "on"].includes(v);
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function base64UrlEncode(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function base64ToBytes(b64) {
  const clean = b64.includes(",") ? b64.split(",", 2)[1] : b64;
  const bin = atob(clean.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hashPassword(password, saltHex) {
  const salt = saltHex || bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  const keyMat = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(salt), iterations: 100000, hash: "SHA-256" },
    keyMat,
    256
  );
  return { salt, hash: bytesToHex(new Uint8Array(bits)) };
}

async function verifyPassword(password, salt, expectedHash) {
  if (!password || !salt || !expectedHash) return false;
  const { hash } = await hashPassword(password, salt);
  return timingSafeEqual(hash, String(expectedHash).toLowerCase());
}

async function getTokenSecret(env) {
  if (env.VISION_TOKEN_SECRET) return String(env.VISION_TOKEN_SECRET);
  return "pathivu-dev-fallback-secret-set-VISION_TOKEN_SECRET";
}

async function createAccessToken(payload, env, ttlSeconds = TOKEN_TTL_SECONDS) {
  const now = Math.floor(Date.now() / 1000);
  const data = { ...payload, iat: now, exp: now + ttlSeconds };
  const payloadB64 = base64UrlEncode(enc.encode(JSON.stringify(data)));
  const secret = await getTokenSecret(env);
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payloadB64));
  return `${payloadB64}.${base64UrlEncode(new Uint8Array(sig))}`;
}

async function verifyAccessToken(token, env) {
  if (!token || typeof token !== "string") return null;
  const parts = token.trim().split(".");
  if (parts.length !== 2) return null;
  try {
    const [payloadB64, sigB64] = parts;
    const secret = await getTokenSecret(env);
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const expectedSig = new Uint8Array(
      await crypto.subtle.sign("HMAC", key, enc.encode(payloadB64))
    );
    const expectedB64 = base64UrlEncode(expectedSig);
    if (!timingSafeEqual(sigB64, expectedB64)) return null;
    const payload = JSON.parse(dec.decode(base64UrlDecode(payloadB64)));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function getCookie(request, name) {
  const cookieHeader = request.headers.get("cookie") || "";
  for (const part of cookieHeader.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return "";
}

function extractToken(request, url) {
  const auth = request.headers.get("authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  const xTok = (request.headers.get("x-auth-token") || "").trim();
  if (xTok) return xTok;
  return (url.searchParams.get("token") || "").trim();
}

async function verifyGoogleIdToken(idToken, env) {
  if (!idToken) return null;
  try {
    const r = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken.trim())}`
    );
    if (!r.ok) return null;
    const info = await r.json();
    if (!info.email || info.email_verified === "false") return null;
    if (!env.VISION_GOOGLE_CLIENT_ID || info.aud !== env.VISION_GOOGLE_CLIENT_ID) return null;
    return info;
  } catch {
    return null;
  }
}

async function requireStudent(request, url, env) {
  const tok = extractToken(request, url) || getCookie(request, "student_session");
  if (!tok) return null;
  const payload = await verifyAccessToken(tok, env);
  if (!payload || payload.role !== "student" || !payload.sub) return null;
  const row = await env.DB.prepare(
    "SELECT code, name, department, section, year, email FROM roster_cache WHERE LOWER(code) = LOWER(?)"
  )
    .bind(String(payload.sub))
    .first();
  if (row) return row;
  return {
    code: String(payload.sub),
    name: String(payload.name || payload.sub),
    department: String(payload.department || "ECE"),
    section: String(payload.section || "A"),
    year: String(payload.year || "1"),
    email: String(payload.email || ""),
  };
}

async function requireAdmin(request, url, env) {
  const tok = extractToken(request, url) || getCookie(request, "admin_session");
  if (!tok) return null;
  const payload = await verifyAccessToken(tok, env);
  if (!payload || !ALLOWED_ADMIN_ROLES.has(String(payload.role || "").toLowerCase())) return null;
  const row = await env.DB.prepare(
    "SELECT id, username, email, full_name, role, department, class_access, is_active, is_superuser, is_dean FROM staff_cache WHERE LOWER(username) = LOWER(?)"
  )
    .bind(String(payload.username || ""))
    .first();
  if (row && Number(row.is_active) === 1) return row;
  return {
    id: payload.sub,
    username: String(payload.username || "admin"),
    full_name: String(payload.full_name || payload.username || "Administrator"),
    role: String(payload.role || "teacher").toLowerCase(),
    department: String(payload.department || "ECE"),
    class_access: String(payload.class_access || "ALL"),
    is_superuser: payload.role === "superuser" ? 1 : 0,
    is_dean: payload.role === "dean" ? 1 : 0,
  };
}

function getExt(filename) {
  const base = String(filename || "").split(/[\\/]/).pop() || "";
  const idx = base.lastIndexOf(".");
  return idx >= 0 ? base.slice(idx).toLowerCase() : "";
}

function validateEvidence(bytes, filename) {
  if (bytes.length > MAX_OD_EVIDENCE_BYTES) {
    return {
      error: "Evidence file exceeds the 0.5 MB (512 KB) limit. Please attach a smaller PNG, JPG, DOC, or PDF file.",
      status: 413,
    };
  }
  const cleanName = (String(filename || "evidence").split(/[\\/]/).pop() || "evidence").trim();
  const ext = getExt(cleanName);
  if (!ALLOWED_OD_EXTS.has(ext)) {
    return { error: "Unsupported file format. Only PNG, JPG, DOC, and PDF files are allowed.", status: 415 };
  }
  const isPng =
    bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isJpg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPdf = bytes.length >= 5 && dec.decode(bytes.slice(0, 16)).trimStart().startsWith("%PDF-");
  const isDoc =
    bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;

  if (isPng && ext === ".png") return { filename: cleanName, mime: "image/png" };
  if (isJpg && (ext === ".jpg" || ext === ".jpeg")) return { filename: cleanName, mime: "image/jpeg" };
  if (isPdf && ext === ".pdf") return { filename: cleanName, mime: "application/pdf" };
  if (isDoc && ext === ".doc") return { filename: cleanName, mime: "application/msword" };
  return { error: "File content does not match an allowed PNG, JPG, DOC, or PDF format.", status: 415 };
}

function parseClassAccess(classAccess, defaultDept = "") {
  const raw = String(classAccess || "").trim();
  const defDept = String(defaultDept || "").trim().toUpperCase();
  if (!raw || raw.toUpperCase() === "ALL") {
    return defDept && defDept !== "ALL"
      ? { all: false, pairs: [{ dept: defDept, sec: "ALL" }] }
      : { all: true, pairs: [] };
  }
  const pairs = [];
  for (const token of raw.split(",")) {
    const t = token.trim().toUpperCase();
    if (!t) continue;
    if (t.includes("-")) {
      const [d, s] = t.split("-", 2);
      pairs.push({ dept: d.trim(), sec: s.trim() });
    } else if (t.includes(":")) {
      const [d, s] = t.split(":", 2);
      pairs.push({ dept: d.trim(), sec: s.trim() });
    } else if (t.includes("|")) {
      const [d, s] = t.split("|", 2);
      pairs.push({ dept: d.trim(), sec: s.trim() });
    } else if (t.includes(" ")) {
      const parts = t.split(/\s+/).filter(Boolean);
      const sec = parts[parts.length - 1];
      const dept = parts.length > 1 ? parts[0] : defDept;
      pairs.push({ dept: dept || "ALL", sec });
    } else {
      // Plain section token like "A" or "B" scoped to admin.department
      pairs.push({ dept: defDept || "ALL", sec: t });
    }
  }
  return { all: false, pairs };
}

function canAdminViewOd(admin, row, filterDept = "", filterSec = "") {
  const role = String(admin.role || "").toLowerCase();
  const rDept = String(row.department || "").trim().toUpperCase();
  const rSec = String(row.section || "").trim().toUpperCase();
  if (filterDept && rDept !== filterDept.trim().toUpperCase()) return false;
  if (filterSec && rSec !== filterSec.trim().toUpperCase()) return false;
  if (role === "superuser" || role === "dean" || role === "technical") return true;
  if (role === "hod") {
    const aDept = String(admin.department || "").trim().toUpperCase();
    return !aDept || aDept === "ALL" || rDept === aDept;
  }
  const ca = parseClassAccess(admin.class_access, admin.department);
  if (ca.all) return true;
  return ca.pairs.some(
    (p) => (p.dept === "ALL" || p.dept === rDept) && (p.sec === "ALL" || p.sec === rSec)
  );
}

function stripEvidence(row) {
  if (!row) return row;
  const { evidence_base64, ...rest } = row;
  rest.has_evidence = Boolean(evidence_base64 && evidence_base64.length > 0);
  rest.od_category = String(rest.od_category || "OTHER").toUpperCase();
  return rest;
}

const DEFAULT_QUOTA_STATE = {
  started: true,
  semester_label: "Current Semester",
  semester_started_at: "2026-12-22 00:00:00",
  tech_limit: 7,
  non_tech_limit: 5,
};

async function getOdQuotaState(db) {
  const row = await db.prepare("SELECT value FROM app_config WHERE key = 'od_quota_state'").first();
  if (!row || !row.value) return { ...DEFAULT_QUOTA_STATE };
  try {
    const parsed = JSON.parse(row.value);
    return {
      started: Boolean(parsed.started),
      semester_label: String(parsed.semester_label || "Current Semester"),
      semester_started_at: String(parsed.semester_started_at || DEFAULT_QUOTA_STATE.semester_started_at),
      tech_limit: Number.isFinite(Number(parsed.tech_limit)) ? Number(parsed.tech_limit) : 7,
      non_tech_limit: Number.isFinite(Number(parsed.non_tech_limit)) ? Number(parsed.non_tech_limit) : 5,
    };
  } catch {
    return { ...DEFAULT_QUOTA_STATE };
  }
}

async function getStudentQuota(db, studentId, state) {
  const qState = state || (await getOdQuotaState(db));
  let techUsed = 0;
  let nonTechUsed = 0;
  if (qState.started && studentId) {
    const rows = await db
      .prepare(
        `SELECT UPPER(COALESCE(od_category, 'OTHER')) AS cat, COUNT(*) AS cnt
         FROM od_requests
         WHERE LOWER(student_id) = LOWER(?)
           AND created_at >= ?
           AND status NOT IN ('REJECTED', 'REJECTED_TEACHER', 'REJECTED_HOD')
         GROUP BY cat`
      )
      .bind(studentId, qState.semester_started_at)
      .all();
    for (const r of rows.results || []) {
      if (r.cat === "TECHNICAL") techUsed = Number(r.cnt || 0);
      if (r.cat === "NON_TECHNICAL") nonTechUsed = Number(r.cnt || 0);
    }
  }
  return {
    started: qState.started,
    semester_label: qState.semester_label,
    semester_started_at: qState.semester_started_at,
    tech_limit: qState.tech_limit,
    non_tech_limit: qState.non_tech_limit,
    tech_used: techUsed,
    non_tech_used: nonTechUsed,
    tech_left: Math.max(0, qState.tech_limit - techUsed),
    non_tech_left: Math.max(0, qState.non_tech_limit - nonTechUsed),
  };
}

async function getBatchStudentQuotas(db, studentIds, state) {
  const qState = state || (await getOdQuotaState(db));
  const out = {};
  const uniqueIds = Array.from(new Set(studentIds.map((s) => String(s || "").trim().toLowerCase()).filter(Boolean)));
  for (const sid of uniqueIds) {
    out[sid] = {
      tech_used: 0,
      non_tech_used: 0,
      tech_limit: qState.tech_limit,
      non_tech_limit: qState.non_tech_limit,
      tech_left: qState.tech_limit,
      non_tech_left: qState.non_tech_limit,
    };
  }
  if (!qState.started || uniqueIds.length === 0) return out;
  const rows = await db
    .prepare(
      `SELECT LOWER(student_id) AS sid, UPPER(COALESCE(od_category, 'OTHER')) AS cat, COUNT(*) AS cnt
       FROM od_requests
       WHERE created_at >= ?
         AND status NOT IN ('REJECTED', 'REJECTED_TEACHER', 'REJECTED_HOD')
         AND UPPER(COALESCE(od_category, 'OTHER')) IN ('TECHNICAL', 'NON_TECHNICAL')
       GROUP BY sid, cat`
    )
    .bind(qState.semester_started_at)
    .all();
  for (const r of rows.results || []) {
    if (!out[r.sid]) continue;
    if (r.cat === "TECHNICAL") {
      out[r.sid].tech_used = Number(r.cnt || 0);
      out[r.sid].tech_left = Math.max(0, qState.tech_limit - out[r.sid].tech_used);
    } else if (r.cat === "NON_TECHNICAL") {
      out[r.sid].non_tech_used = Number(r.cnt || 0);
      out[r.sid].non_tech_left = Math.max(0, qState.non_tech_limit - out[r.sid].non_tech_used);
    }
  }
  return out;
}

async function addNotification(db, studentId, title, message, type = "OD_STATUS") {
  await db
    .prepare(
      "INSERT INTO student_notifications (student_id, title, message, type, read_status, created_at) VALUES (?, ?, ?, ?, 0, ?)"
    )
    .bind(studentId, title, message, type, nowStr())
    .run();
}

async function addAdminNotification(db, username, title, message) {
  await db
    .prepare(
      "INSERT INTO admin_notifications (username, title, message, created_at) VALUES (?, ?, ?, ?)"
    )
    .bind(username, title, message, nowStr())
    .run();
}

async function signVapidJwt(audience, env) {
  if (!env.VAPID_PRIVATE_JWK || !env.VAPID_PUBLIC_KEY) return null;
  const header = base64UrlEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const sub = String(env.VAPID_SUBJECT || "mailto:admin@example.com");
  const payload = base64UrlEncode(enc.encode(JSON.stringify({ aud: audience, exp, sub })));
  const signingInput = `${header}.${payload}`;
  const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    enc.encode(signingInput)
  );
  return `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;
}

async function sendWebPushToUser(env, userType, userId, title, message) {
  try {
    if (userType === "admin") {
      await addAdminNotification(env.DB, userId, title, message);
    }
    if (!env.VAPID_PRIVATE_JWK || !env.VAPID_PUBLIC_KEY) return;
    const rows = await env.DB.prepare(
      "SELECT id, endpoint FROM push_subscriptions WHERE user_type = ? AND LOWER(user_id) = LOWER(?)"
    )
      .bind(userType, String(userId))
      .all();
    const subs = rows.results || [];
    for (const sub of subs) {
      try {
        const epUrl = new URL(sub.endpoint);
        const jwt = await signVapidJwt(epUrl.origin, env);
        if (!jwt) continue;
        const r = await fetch(sub.endpoint, {
          method: "POST",
          headers: {
            TTL: "86400",
            Urgency: "high",
            Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
          },
        });
        if (r.status === 404 || r.status === 410) {
          await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(sub.id).run();
        }
      } catch (e) {
        console.warn("push send failed:", String(e));
      }
    }
  } catch (e) {
    console.warn("sendWebPushToUser error:", String(e));
  }
}

async function notifyTeachersForClass(env, department, section, title, message) {
  const rows = await env.DB.prepare(
    "SELECT username, role, department, class_access FROM staff_cache WHERE is_active = 1 AND LOWER(role) = 'teacher'"
  ).all();
  for (const t of rows.results || []) {
    if (canAdminViewOd(t, { department, section })) {
      await sendWebPushToUser(env, "admin", t.username, title, message);
    }
  }
}

async function notifyHodsForDept(env, department, title, message) {
  const rows = await env.DB.prepare(
    "SELECT username, role, department, class_access FROM staff_cache WHERE is_active = 1 AND LOWER(role) = 'hod'"
  ).all();
  for (const h of rows.results || []) {
    if (canAdminViewOd(h, { department, section: "ALL" })) {
      await sendWebPushToUser(env, "admin", h.username, title, message);
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();
    const host = (url.hostname || "").toLowerCase();

    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": url.origin,
          "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type,Authorization,X-Auth-Token",
          "Access-Control-Allow-Credentials": "true",
        },
      });
    }

    try {
      // ---- System Mode & Health ----
      if (path === "/api/system/mode" && method === "GET") {
        const odOnly = isOdOnly(env);
        return jsonRes({
          ok: true,
          od_only_mode: odOnly,
          mode: odOnly ? "od_only" : "full",
          institution: String(env.INSTITUTION_NAME || "My Campus"),
          message: odOnly ? OD_ONLY_MESSAGE : "",
        });
      }

      if ((path === "/api/od/health" || path === "/api/health") && method === "GET") {
        const odOnly = isOdOnly(env);
        const odCount = await env.DB.prepare("SELECT COUNT(*) AS c FROM od_requests").first();
        const rosterCount = await env.DB.prepare("SELECT COUNT(*) AS c FROM roster_cache").first();
        return jsonRes({
          ok: true,
          service: "pathivu_od_portal",
          decoupled: true,
          od_only_mode: odOnly,
          mode: odOnly ? "od_only" : "full",
          message: odOnly ? OD_ONLY_MESSAGE : "",
          database: "pathivu-db (Cloudflare D1)",
          database_exists: true,
          od_requests: odCount?.c ?? 0,
          people: rosterCount?.c ?? 0,
        });
      }

      if (path === "/api/auth/system-status" && method === "GET") {
        const su = await env.DB.prepare(
          "SELECT COUNT(*) AS c FROM staff_cache WHERE is_superuser = 1"
        ).first();
        const dean = await env.DB.prepare(
          "SELECT COUNT(*) AS c FROM staff_cache WHERE is_dean = 1"
        ).first();
        const odOnly = isOdOnly(env);
        return jsonRes({
          superuser_exists: (su?.c ?? 0) > 0,
          dean_exists: (dean?.c ?? 0) > 0,
          roles: Array.from(ALLOWED_ADMIN_ROLES),
          od_only_mode: odOnly,
          mode: odOnly ? "od_only" : "full",
          message: odOnly ? OD_ONLY_MESSAGE : "",
        });
      }

      // ---- Student Auth ----
      if (path === "/api/student/login" && method === "POST") {
        const body = await request.json().catch(() => ({}));
        const identifier = String(body.username || body.identifier || body.code || body.email || "").trim();
        const password = String(body.password || "");
        if (!identifier || !password) {
          return jsonRes({ ok: false, detail: "Registration number/email and password are required." }, 400);
        }
        const row = await env.DB.prepare(
          "SELECT * FROM roster_cache WHERE LOWER(code) = LOWER(?) OR LOWER(email) = LOWER(?)"
        )
          .bind(identifier, identifier)
          .first();
        if (!row) return jsonRes({ ok: false, detail: "Student account not found." }, 401);
        const valid = await verifyPassword(password, row.salt, row.password_hash);
        if (!valid) return jsonRes({ ok: false, detail: "Invalid credentials." }, 401);
        const token = await createAccessToken(
          {
            sub: row.code,
            role: "student",
            name: row.name,
            department: row.department,
            section: row.section,
            year: row.year,
            email: row.email || "",
          },
          env
        );
        return jsonRes(
          {
            ok: true,
            token,
            student: {
              code: row.code,
              name: row.name,
              department: row.department,
              section: row.section,
              year: row.year,
              email: row.email || "",
            },
          },
          200,
          {
            "Set-Cookie": `student_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${TOKEN_TTL_SECONDS}`,
          }
        );
      }

      if (path === "/api/student/google-login" && method === "POST") {
        const body = await request.json().catch(() => ({}));
        const idToken = String(body.id_token || body.credential || "").trim();
        const regNo = String(body.reg_no || body.code || "").trim();
        const info = await verifyGoogleIdToken(idToken, env);
        if (!info) return jsonRes({ ok: false, detail: "Invalid Google ID token." }, 401);
        const email = String(info.email || "").trim().toLowerCase();
        let row = await env.DB.prepare("SELECT * FROM roster_cache WHERE LOWER(email) = ?")
          .bind(email)
          .first();
        if (!row && regNo) {
          row = await env.DB.prepare("SELECT * FROM roster_cache WHERE LOWER(code) = LOWER(?)")
            .bind(regNo)
            .first();
          if (row) {
            await env.DB.prepare("UPDATE roster_cache SET email = ?, updated_at = ? WHERE code = ?")
              .bind(email, nowStr(), row.code)
              .run();
            row.email = email;
          }
        }
        if (!row) {
          return jsonRes({
            ok: false,
            needs_reg_no: true,
            message: "No student record linked to this email yet. Please enter your Register Number.",
          });
        }
        const token = await createAccessToken(
          {
            sub: row.code,
            role: "student",
            name: row.name,
            department: row.department,
            section: row.section,
            year: row.year,
            email: row.email || email,
          },
          env
        );
        return jsonRes(
          {
            ok: true,
            token,
            student: {
              code: row.code,
              name: row.name,
              department: row.department,
              section: row.section,
              year: row.year,
              email: row.email || email,
            },
          },
          200,
          {
            "Set-Cookie": `student_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${TOKEN_TTL_SECONDS}`,
          }
        );
      }

      if (path === "/api/student/register" && method === "POST") {
        const body = await request.json().catch(() => ({}));
        const code = String(body.code || body.reg_no || "").trim().toUpperCase();
        const name = String(body.name || "").trim();
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        const department = String(body.department || "ECE").trim().toUpperCase();
        const section = String(body.section || "A").trim().toUpperCase();
        const year = String(body.year || "1").trim();
        if (!code || !password || password.length < 6) {
          return jsonRes({ ok: false, detail: "Valid Register Number and password (min 6 chars) are required." }, 400);
        }
        const existing = await env.DB.prepare(
          "SELECT code, name, department, section, year, email, password_hash FROM roster_cache WHERE LOWER(code) = LOWER(?)"
        )
          .bind(code)
          .first();
        if (existing && existing.password_hash) {
          return jsonRes(
            {
              ok: false,
              detail: "This Register Number is already registered. Please sign in or use Forgot Password.",
            },
            409
          );
        }
        const { salt, hash } = await hashPassword(password);
        let studentObj;
        if (existing) {
          const finalEmail = existing.email || email || "";
          await env.DB.prepare(
            "UPDATE roster_cache SET email = COALESCE(NULLIF(?, ''), email), password_hash = ?, salt = ?, updated_at = ? WHERE code = ?"
          )
            .bind(email, hash, salt, nowStr(), existing.code)
            .run();
          studentObj = {
            code: existing.code,
            name: existing.name || name || existing.code,
            department: existing.department || department,
            section: existing.section || section,
            year: existing.year || year,
            email: finalEmail,
          };
        } else {
          await env.DB.prepare(
            "INSERT INTO roster_cache (code, name, department, section, year, email, password_hash, salt, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
          )
            .bind(code, name || code, department, section, year, email || null, hash, salt, nowStr())
            .run();
          studentObj = {
            code,
            name: name || code,
            department,
            section,
            year,
            email: email || "",
          };
        }
        const token = await createAccessToken(
          {
            sub: studentObj.code,
            role: "student",
            name: studentObj.name,
            department: studentObj.department,
            section: studentObj.section,
            year: studentObj.year,
            email: studentObj.email,
          },
          env
        );
        return jsonRes(
          {
            ok: true,
            token,
            student: studentObj,
            message: "Student account registered successfully.",
          },
          200,
          {
            "Set-Cookie": `student_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${TOKEN_TTL_SECONDS}`,
          }
        );
      }

      if (path === "/api/student/logout" && method === "POST") {
        return jsonRes({ ok: true }, 200, {
          "Set-Cookie": "student_session=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0",
        });
      }

      if (path === "/api/student/me" && method === "GET") {
        const st = await requireStudent(request, url, env);
        if (!st) return jsonRes({ ok: false, detail: "Student authentication required." }, 401);
        return jsonRes({ ok: true, student: st });
      }

      // ---- Student Forgot Password Request ----
      if (path === "/api/student/forgot-password-request" && method === "POST") {
        const body = await request.json().catch(() => ({}));
        const regNo = String(body.reg_no || body.code || "").trim().toUpperCase();
        const reason = String(body.reason || "").trim().slice(0, 300);
        if (!regNo || regNo.length < 4) {
          return jsonRes(
            { ok: false, detail: "Please enter a valid Register Number (e.g. STU2026001)." },
            422
          );
        }
        const student = await env.DB.prepare(
          "SELECT code, name, department, section, email FROM roster_cache WHERE LOWER(TRIM(code)) = LOWER(TRIM(?))"
        )
          .bind(regNo)
          .first();
        if (!student) {
          return jsonRes(
            {
              ok: false,
              detail: `Register Number '${regNo}' was not found. Please check your Register Number or contact your Class Teacher.`,
            },
            404
          );
        }
        const sDept = String(student.department || "ECE").trim().toUpperCase();
        const sSec = String(student.section || "A").trim().toUpperCase();
        const existing = await env.DB.prepare(
          "SELECT id FROM student_password_reset_requests WHERE LOWER(TRIM(student_code)) = LOWER(TRIM(?)) AND status = 'PENDING'"
        )
          .bind(student.code)
          .first();
        if (existing) {
          return jsonRes({
            ok: true,
            status: "pending",
            message: `A password reset request for ${student.name} (${student.code}) is already pending with your ${sDept} - Sec ${sSec} Class Teacher.`,
          });
        }
        await env.DB.prepare(
          `INSERT INTO student_password_reset_requests (student_code, student_name, department, section, email, reason, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)`
        )
          .bind(student.code, student.name || student.code, sDept, sSec, student.email || "", reason, nowStr())
          .run();
        return jsonRes({
          ok: true,
          status: "submitted",
          message: `Password reset request sent to your ${sDept} - Sec ${sSec} Class Teacher. Contact your teacher to receive your reset password.`,
        });
      }

      // ---- Web Push Public Key & Subscriptions ----
      if (path === "/api/push/public-key" && method === "GET") {
        return jsonRes({ ok: true, publicKey: env.VAPID_PUBLIC_KEY || "" });
      }

      if (path === "/api/student/push-subscribe" && method === "POST") {
        const st = await requireStudent(request, url, env);
        if (!st) return jsonRes({ ok: false, detail: "Student authentication required." }, 401);
        const body = await request.json().catch(() => ({}));
        const endpoint = String(body.endpoint || "").trim();
        const p256dh = String(body.keys?.p256dh || body.p256dh || "").trim();
        const auth = String(body.keys?.auth || body.auth || "").trim();
        if (!endpoint) return jsonRes({ ok: false, detail: "Missing push endpoint." }, 422);
        await env.DB.prepare(
          `INSERT INTO push_subscriptions (user_type, user_id, endpoint, p256dh, auth, created_at)
           VALUES ('student', ?, ?, ?, ?, ?)
           ON CONFLICT(endpoint) DO UPDATE SET user_type='student', user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth`
        )
          .bind(st.code, endpoint, p256dh, auth, nowStr())
          .run();
        return jsonRes({ ok: true, subscribed: true });
      }

      if (path === "/api/admin/push-subscribe" && method === "POST") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);
        const body = await request.json().catch(() => ({}));
        const endpoint = String(body.endpoint || "").trim();
        const p256dh = String(body.keys?.p256dh || body.p256dh || "").trim();
        const auth = String(body.keys?.auth || body.auth || "").trim();
        if (!endpoint) return jsonRes({ ok: false, detail: "Missing push endpoint." }, 422);
        await env.DB.prepare(
          `INSERT INTO push_subscriptions (user_type, user_id, endpoint, p256dh, auth, created_at)
           VALUES ('admin', ?, ?, ?, ?, ?)
           ON CONFLICT(endpoint) DO UPDATE SET user_type='admin', user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth`
        )
          .bind(admin.username, endpoint, p256dh, auth, nowStr())
          .run();
        return jsonRes({ ok: true, subscribed: true });
      }

      if (path === "/api/student/notifications/latest" && method === "GET") {
        const st = await requireStudent(request, url, env);
        if (!st) return jsonRes({ ok: false, detail: "Student authentication required." }, 401);
        const row = await env.DB.prepare(
          "SELECT title, message, created_at FROM student_notifications WHERE LOWER(student_id) = LOWER(?) ORDER BY id DESC LIMIT 1"
        )
          .bind(st.code)
          .first();
        return jsonRes({ ok: true, notification: row || null });
      }

      if (path === "/api/admin/notifications/latest" && method === "GET") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);
        const row = await env.DB.prepare(
          "SELECT title, message, created_at FROM admin_notifications WHERE LOWER(username) = LOWER(?) ORDER BY id DESC LIMIT 1"
        )
          .bind(admin.username)
          .first();
        return jsonRes({ ok: true, notification: row || null });
      }

      // ---- Student OD Quota ----
      if (path === "/api/student/od-quota" && method === "GET") {
        const st = await requireStudent(request, url, env);
        if (!st) return jsonRes({ ok: false, detail: "Student authentication required." }, 401);
        const quota = await getStudentQuota(env.DB, st.code);
        return jsonRes({ ok: true, quota });
      }

      // ---- Student OD Requests & History ----
      if (path === "/api/student/od-requests" && method === "POST") {
        const st = await requireStudent(request, url, env);
        if (!st) return jsonRes({ ok: false, detail: "Student authentication required." }, 401);
        const body = await request.json().catch(() => ({}));
        const odType = String(body.od_type || "").trim().toUpperCase();
        let odCategory = String(body.od_category || "OTHER").trim().toUpperCase();
        if (!["TECHNICAL", "NON_TECHNICAL", "CLUB_VOLUNTEER", "IN_CAMPUS", "OTHER"].includes(odCategory)) {
          odCategory = "OTHER";
        }
        const otherReason = String(body.other_reason || "").trim();
        const startDate = String(body.start_date || "").trim();
        const endDate = String(body.end_date || startDate).trim();
        const periods = String(body.periods ?? "ALL").trim();
        const reason = String(body.reason || (odCategory === "OTHER" ? otherReason : "")).trim();
        const description = String(body.description || "").trim();

        if (odCategory === "OTHER" && !otherReason && !reason) {
          return jsonRes({ ok: false, detail: "Please mention the reason for selecting Other." }, 422);
        }
        if (!odType || !startDate || !reason || !description) {
          return jsonRes({ ok: false, detail: "OD Type, Start Date, Reason, and Description are required." }, 422);
        }

        // Enforce semester OD quota for Technical (7) and Non-Technical (5)
        const quotaState = await getOdQuotaState(env.DB);
        const quota = await getStudentQuota(env.DB, st.code, quotaState);
        if (quotaState.started) {
          if (odCategory === "TECHNICAL" && quota.tech_left <= 0) {
            return jsonRes(
              {
                ok: false,
                detail: `Your Technical OD limit (${quota.tech_limit}) for this semester is over.`,
                limit_reached: true,
                quota,
              },
              400
            );
          }
          if (odCategory === "NON_TECHNICAL" && quota.non_tech_left <= 0) {
            return jsonRes(
              {
                ok: false,
                detail: `Your Non-Technical OD limit (${quota.non_tech_limit}) for this semester is over.`,
                limit_reached: true,
                quota,
              },
              400
            );
          }
        }

        let evFilename = null;
        let evMime = null;
        let evBase64 = null;
        let evSize = 0;
        if (body.evidence_base64) {
          try {
            const rawB64 = String(body.evidence_base64).includes(",")
              ? String(body.evidence_base64).split(",", 2)[1]
              : String(body.evidence_base64);
            const bytes = base64ToBytes(rawB64);
            const check = validateEvidence(bytes, body.evidence_filename);
            if (check.error) return jsonRes({ ok: false, detail: check.error }, check.status);
            evFilename = check.filename;
            evMime = check.mime;
            evBase64 = rawB64.trim();
            evSize = bytes.length;
          } catch {
            return jsonRes({ ok: false, detail: "Malformed base64 evidence data." }, 422);
          }
        }

        const ts = nowStr();
        const res = await env.DB.prepare(
          `INSERT INTO od_requests (
            student_id, student_name, department, section, od_type, od_category, other_reason,
            start_date, end_date, periods, reason, description,
            evidence_filename, evidence_mimetype, evidence_base64, evidence_size,
            status, attendance_synced, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_TEACHER', 0, ?, ?)`
        )
          .bind(
            st.code,
            st.name,
            st.department || "ECE",
            st.section || "A",
            odType,
            odCategory,
            odCategory === "OTHER" ? (otherReason || reason) : null,
            startDate,
            endDate,
            periods,
            reason,
            description,
            evFilename,
            evMime,
            evBase64,
            evSize,
            ts,
            ts
          )
          .run();

        const reqId = res.meta?.last_row_id;
        const updatedQuota = await getStudentQuota(env.DB, st.code, quotaState);
        ctx.waitUntil(
          notifyTeachersForClass(
            env,
            st.department || "ECE",
            st.section || "A",
            `New OD Request (#${reqId})`,
            `${st.name} (${st.code}) submitted an OD request for ${startDate}.`
          )
        );
        return jsonRes({
          ok: true,
          request_id: reqId,
          status: "PENDING_TEACHER",
          od_category: odCategory,
          quota: updatedQuota,
          message: "OD request successfully submitted to your Class Teacher.",
        });
      }

      if (path === "/api/student/od-history" && method === "GET") {
        const st = await requireStudent(request, url, env);
        if (!st) return jsonRes({ ok: false, detail: "Student authentication required." }, 401);
        const rows = await env.DB.prepare(
          "SELECT * FROM od_requests WHERE LOWER(student_id) = LOWER(?) ORDER BY id DESC"
        )
          .bind(st.code)
          .all();
        const quota = await getStudentQuota(env.DB, st.code);
        return jsonRes({
          ok: true,
          student_id: st.code,
          quota,
          history: (rows.results || []).map(stripEvidence),
        });
      }

      if (path === "/api/student/notifications" && method === "GET") {
        const st = await requireStudent(request, url, env);
        if (!st) return jsonRes({ ok: false, detail: "Student authentication required." }, 401);
        const rows = await env.DB.prepare(
          "SELECT * FROM student_notifications WHERE LOWER(student_id) = LOWER(?) ORDER BY id DESC LIMIT 50"
        )
          .bind(st.code)
          .all();
        const unread = (rows.results || []).filter((r) => Number(r.read_status) === 0).length;
        return jsonRes({ ok: true, notifications: rows.results || [], unread_count: unread });
      }

      if (path === "/api/student/notifications/mark-read" && method === "POST") {
        const st = await requireStudent(request, url, env);
        if (!st) return jsonRes({ ok: false, detail: "Student authentication required." }, 401);
        await env.DB.prepare(
          "UPDATE student_notifications SET read_status = 1 WHERE LOWER(student_id) = LOWER(?)"
        )
          .bind(st.code)
          .run();
        return jsonRes({ ok: true });
      }

      if (path === "/api/student/timetable" && method === "GET") {
        const st = await requireStudent(request, url, env);
        if (!st) return jsonRes({ ok: false, detail: "Student authentication required." }, 401);
        const rows = await env.DB.prepare(
          "SELECT * FROM timetable_cache WHERE UPPER(department) = UPPER(?) AND UPPER(section) = UPPER(?)"
        )
          .bind(st.department || "ECE", st.section || "A")
          .all();
        return jsonRes({ ok: true, timetable: rows.results || [], od_only_mode: isOdOnly(env) });
      }

      if (path === "/api/student/history" && method === "GET") {
        const st = await requireStudent(request, url, env);
        if (!st) return jsonRes({ ok: false, detail: "Student authentication required." }, 401);
        return jsonRes({ ok: true, history: [], summary: { total: 0, present: 0, pct: 0 }, od_only_mode: isOdOnly(env), message: OD_ONLY_MESSAGE });
      }

      if (path === "/api/student/current-period" && method === "GET") {
        const st = await requireStudent(request, url, env);
        if (!st) return jsonRes({ ok: false, detail: "Student authentication required." }, 401);
        return jsonRes({ ok: true, status: "OD-Only Mode", od_only_mode: isOdOnly(env), message: OD_ONLY_MESSAGE });
      }

      if (path === "/api/student/disputes" && method === "GET") {
        const st = await requireStudent(request, url, env);
        if (!st) return jsonRes({ ok: false, detail: "Student authentication required." }, 401);
        return jsonRes({ ok: true, disputes: [], od_only_mode: isOdOnly(env) });
      }

      // ---- Evidence Download & Preview ----
      const evMatch = path.match(/^\/api\/od-requests\/(\d+)\/evidence(\/preview)?$/);
      if (evMatch && method === "GET") {
        const odId = Number(evMatch[1]);
        const isPreview = Boolean(evMatch[2]);
        const st = await requireStudent(request, url, env);
        const admin = st ? null : await requireAdmin(request, url, env);
        if (!st && !admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);

        const row = await env.DB.prepare(
          "SELECT student_id, department, section, evidence_filename, evidence_mimetype, evidence_base64, evidence_size FROM od_requests WHERE id = ?"
        )
          .bind(odId)
          .first();
        if (!row || !row.evidence_base64) {
          return jsonRes({ ok: false, detail: "Evidence file not found." }, 404);
        }
        if (st && String(row.student_id).toLowerCase() !== String(st.code).toLowerCase()) {
          return jsonRes({ ok: false, detail: "You can only access your own OD evidence." }, 403);
        }
        if (admin && !canAdminViewOd(admin, row)) {
          return jsonRes(
            { ok: false, detail: "You can only access OD evidence for your assigned class/department." },
            403
          );
        }
        const filename = String(row.evidence_filename || "evidence");
        const mime = String(row.evidence_mimetype || "application/octet-stream").split(";", 1)[0].trim().toLowerCase();
        const ext = getExt(filename);

        if (isPreview) {
          let type = "unsupported";
          if (mime === "image/png" || mime === "image/jpeg" || [".png", ".jpg", ".jpeg"].includes(ext)) type = "image";
          else if (mime === "application/pdf" || ext === ".pdf") type = "pdf";
          else if (mime === "application/msword" || ext === ".doc") type = "doc";
          return jsonRes({
            ok: true,
            type,
            kind: type,
            filename,
            mime,
            size: row.evidence_size || 0,
            url: `/api/od-requests/${odId}/evidence`,
          });
        }

        const bytes = base64ToBytes(row.evidence_base64);
        const safeMime = SAFE_MIMES.has(mime) ? mime : "application/octet-stream";
        const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_") || "evidence.bin";
        return new Response(bytes, {
          status: 200,
          headers: {
            "Content-Type": safeMime,
            "Content-Disposition": `inline; filename="${safeName}"`,
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      // ---- Admin Auth ----
      if (path === "/api/auth/login" && method === "POST") {
        const body = await request.json().catch(() => ({}));
        const username = String(body.username || body.email || "").trim().toLowerCase();
        const password = String(body.password || "").trim();
        if (!username || !password) return jsonRes({ ok: false, detail: "Username and password required." }, 400);
        const row = await env.DB.prepare(
          "SELECT * FROM staff_cache WHERE LOWER(username) = ? OR LOWER(email) = ?"
        )
          .bind(username, username)
          .first();
        if (!row) return jsonRes({ ok: false, detail: "Invalid username or password." }, 401);
        if (Number(row.is_active) !== 1) {
          return jsonRes({ ok: false, detail: "Your account is pending authorization by higher officials." }, 403);
        }
        let valid = await verifyPassword(password, row.salt, row.password_hash);
        if (!valid && Number(row.is_superuser) === 1) {
          const suKey = await env.DB.prepare(
            "SELECT key_hash, salt FROM system_keys WHERE key_name = 'superuser_master_key'"
          ).first();
          if (suKey && (await verifyPassword(password, suKey.salt, suKey.key_hash))) {
            valid = true;
          }
        }
        if (!valid) return jsonRes({ ok: false, detail: "Invalid username or password." }, 401);
        const token = await createAccessToken(
          {
            sub: row.id,
            username: row.username,
            full_name: row.full_name,
            role: row.role,
            department: row.department,
            class_access: row.class_access,
          },
          env
        );
        return jsonRes(
          {
            ok: true,
            token,
            user: {
              id: row.id,
              username: row.username,
              email: row.email,
              full_name: row.full_name,
              fullName: row.full_name,
              role: row.role,
              department: row.department,
              class_access: row.class_access,
              classAccess: row.class_access,
              is_superuser: Boolean(row.is_superuser),
              is_dean: Boolean(row.is_dean),
            },
          },
          200,
          {
            "Set-Cookie": `admin_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${TOKEN_TTL_SECONDS}`,
          }
        );
      }

      if (path === "/api/auth/google-login" && method === "POST") {
        const body = await request.json().catch(() => ({}));
        const idToken = String(body.id_token || body.credential || "").trim();
        const info = await verifyGoogleIdToken(idToken, env);
        if (!info) return jsonRes({ ok: false, detail: "Invalid Google ID token." }, 401);
        const email = String(info.email || "").trim().toLowerCase();
        const row = await env.DB.prepare(
          "SELECT * FROM staff_cache WHERE LOWER(email) = ? AND is_active = 1"
        )
          .bind(email)
          .first();
        if (!row) return jsonRes({ ok: false, detail: "No active staff account matches this Google email." }, 401);
        const token = await createAccessToken(
          {
            sub: row.id,
            username: row.username,
            full_name: row.full_name,
            role: row.role,
            department: row.department,
            class_access: row.class_access,
          },
          env
        );
        return jsonRes(
          {
            ok: true,
            token,
            user: {
              id: row.id,
              username: row.username,
              email: row.email,
              full_name: row.full_name,
              role: row.role,
              department: row.department,
              class_access: row.class_access,
              is_superuser: Boolean(row.is_superuser),
              is_dean: Boolean(row.is_dean),
            },
          },
          200,
          {
            "Set-Cookie": `admin_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${TOKEN_TTL_SECONDS}`,
          }
        );
      }

      if (path === "/api/auth/logout" && method === "POST") {
        return jsonRes({ ok: true }, 200, {
          "Set-Cookie": "admin_session=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0",
        });
      }

      if (path === "/api/auth/me" && method === "GET") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);
        return jsonRes({ ok: true, user: admin });
      }

      if (path === "/api/auth/access-requests" && method === "GET") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);
        const role = String(admin.role || "").toLowerCase();
        const resetRows = await env.DB.prepare(
          "SELECT * FROM student_password_reset_requests WHERE status = 'PENDING' ORDER BY id DESC"
        ).all();
        const visibleResets = (resetRows.results || []).filter((r) => {
          if (role === "superuser") return true;
          if (role === "teacher") return canAdminViewOd(admin, r);
          return false;
        });
        const staffRows = await env.DB.prepare(
          "SELECT id, username, email, full_name, role, department, class_access, is_active, is_superuser, is_dean, updated_at FROM staff_cache ORDER BY id ASC"
        ).all();
        const users = (staffRows.results || []).map((u) => ({
          id: u.id,
          user_id: u.id,
          username: u.username,
          email: u.email,
          full_name: u.full_name,
          fullName: u.full_name,
          role: u.role,
          department: u.department,
          class_access: u.class_access,
          classAccess: u.class_access,
          status: Number(u.is_active) === 1 ? "APPROVED" : "PENDING",
          is_active: Number(u.is_active) === 1 ? 1 : 0,
          is_superuser: Number(u.is_superuser) === 1,
          is_dean: Number(u.is_dean) === 1,
          approved_at: u.updated_at,
          created_at: u.updated_at,
          updated_at: u.updated_at,
        }));
        return jsonRes({
          ok: true,
          requests: users,
          student_password_requests: visibleResets,
          users,
        });
      }

      if (path === "/api/admin/assign-teacher-class" && method === "POST") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);
        const callerRole = String(admin.role || "").toLowerCase();
        if (!["hod", "dean", "superuser"].includes(callerRole)) {
          return jsonRes(
            { ok: false, detail: "Only HOD, Dean, or Superuser can assign teachers to class databases." },
            403
          );
        }
        const body = await request.json().catch(() => ({}));
        let dept = String(body.department || admin.department || "ECE").trim().toUpperCase();
        let clsSec = String(body.class_access || body.section || "A").trim().toUpperCase();
        if (clsSec.includes("-")) clsSec = clsSec.split("-").pop().trim().toUpperCase();
        if (clsSec.includes("|")) clsSec = clsSec.split("|").pop().trim().toUpperCase();
        if (!dept || dept === "ALL") {
          dept = String(admin.department || "ECE").trim().toUpperCase();
          if (!dept || dept === "ALL") dept = "ECE";
        }
        if (!clsSec) clsSec = "A";
        if (callerRole === "hod") {
          const hodDept = String(admin.department || "ECE").trim().toUpperCase();
          if (hodDept && hodDept !== "ALL" && dept !== hodDept) {
            return jsonRes(
              { ok: false, detail: `As ${hodDept} HOD, you can only assign teachers to classes in ${hodDept} department.` },
              403
            );
          }
        }
        const createNew = Boolean(body.create_new);
        const ts = nowStr();

        if (createNew) {
          const fullName = String(body.full_name || "").trim();
          const username = String(body.username || "").trim().toLowerCase();
          const email = String(body.email || "").trim().toLowerCase();
          const password = String(body.password || "Teacher@123").trim();
          let targetRole = String(body.role || "teacher").trim().toLowerCase();
          const allowedCreateRoles = callerRole === "superuser"
            ? ["teacher", "hod", "dean"]
            : (callerRole === "dean" ? ["teacher", "hod"] : ["teacher"]);
          if (!allowedCreateRoles.includes(targetRole)) {
            return jsonRes(
              { ok: false, detail: `You do not have permission to create role '${targetRole}'.` },
              403
            );
          }
          if (targetRole === "dean") {
            dept = "ALL";
            clsSec = "ALL";
          } else if (targetRole === "hod") {
            clsSec = "ALL";
          }
          const isDeanFlag = targetRole === "dean" ? 1 : 0;
          if (!fullName || !username || !email) {
            return jsonRes(
              { ok: false, detail: "Full Name, Username, and Email are required." },
              422
            );
          }
          const existing = await env.DB.prepare(
            "SELECT id FROM staff_cache WHERE LOWER(username) = ? OR LOWER(email) = ?"
          )
            .bind(username, email)
            .first();
          const { salt, hash } = await hashPassword(password);
          let uidVal;
          if (existing) {
            uidVal = Number(existing.id);
            await env.DB.prepare(
              `UPDATE staff_cache SET full_name = ?, department = ?, class_access = ?, role = ?, password_hash = ?, salt = ?, is_active = 1, is_dean = ?, updated_at = ? WHERE id = ?`
            )
              .bind(fullName, dept, clsSec, targetRole, hash, salt, isDeanFlag, ts, uidVal)
              .run();
          } else {
            const maxRow = await env.DB.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM staff_cache").first();
            uidVal = Number(maxRow?.m || 0) + 1;
            await env.DB.prepare(
              `INSERT INTO staff_cache (id, username, email, full_name, role, department, class_access, password_hash, salt, is_active, is_superuser, is_dean, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)`
            )
              .bind(uidVal, username, email, fullName, targetRole, dept, clsSec, hash, salt, isDeanFlag, ts)
              .run();
          }
          const roleDisp = targetRole === "dean" ? "Dean" : (targetRole === "hod" ? "HOD" : "Teacher");
          return jsonRes({
            ok: true,
            status: "success",
            message: `${roleDisp} '${fullName}' added and activated (${dept}${clsSec !== "ALL" ? " - Sec " + clsSec : ""}).`,
            user_id: uidVal,
            role: targetRole,
            department: dept,
            class_access: clsSec,
          });
        }

        const userId = body.user_id ? Number(body.user_id) : null;
        if (!userId) return jsonRes({ ok: false, detail: "Target staff/teacher account not found." }, 404);
        const target = await env.DB.prepare("SELECT * FROM staff_cache WHERE id = ?").bind(userId).first();
        if (!target) return jsonRes({ ok: false, detail: "Target staff/teacher account not found." }, 404);
        if (callerRole === "hod" && String(target.role || "").toLowerCase() !== "teacher") {
          return jsonRes({ ok: false, detail: "HOD can only reassign Teacher class databases." }, 403);
        }
        await env.DB.prepare(
          "UPDATE staff_cache SET department = ?, class_access = ?, updated_at = ? WHERE id = ?"
        )
          .bind(dept, clsSec, ts, userId)
          .run();
        return jsonRes({
          ok: true,
          status: "success",
          message: `Updated ${target.full_name} to Class: ${dept} - Sec ${clsSec}.`,
          user_id: userId,
          department: dept,
          class_access: clsSec,
        });
      }

      if (path === "/api/admin/classes" && method === "GET") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);
        const clsRows = await env.DB.prepare(
          "SELECT department, section, year, room, created_by, created_at FROM classes ORDER BY department, section"
        ).all();
        const rosRows = await env.DB.prepare(
          "SELECT DISTINCT UPPER(COALESCE(NULLIF(TRIM(department), ''), 'ECE')) AS department, UPPER(COALESCE(NULLIF(TRIM(section), ''), 'A')) AS section FROM roster_cache"
        ).all();
        const map = new Map();
        for (const r of clsRows.results || []) {
          const d = String(r.department || "ECE").trim().toUpperCase();
          const s = String(r.section || "A").trim().toUpperCase();
          map.set(`${d}|${s}`, { department: d, section: s, year: r.year || "1", room: r.room || "", created_by: r.created_by || "", key: `${d}|${s}`, label: `${d} - Sec ${s}` });
        }
        for (const r of rosRows.results || []) {
          const k = `${r.department}|${r.section}`;
          if (!map.has(k)) {
            map.set(k, { department: r.department, section: r.section, year: "1", room: "", created_by: "", key: k, label: `${r.department} - Sec ${r.section}` });
          }
        }
        const scoped = Array.from(map.values()).filter((c) => canAdminViewOd(admin, c));
        return jsonRes({ ok: true, classes: scoped });
      }

      if (path === "/api/admin/classes" && method === "POST") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);
        const callerRole = String(admin.role || "").toLowerCase();
        if (!["hod", "dean", "superuser"].includes(callerRole)) {
          return jsonRes({ ok: false, detail: "Only HOD, Dean, or Superuser can create classes." }, 403);
        }
        const body = await request.json().catch(() => ({}));
        let dept = String(body.department || admin.department || "ECE").trim().toUpperCase();
        let sec = String(body.section || "A").trim().toUpperCase();
        if (sec.includes("-")) sec = sec.split("-").pop().trim().toUpperCase();
        if (!dept || dept === "ALL") dept = "ECE";
        if (!sec || sec === "ALL") return jsonRes({ ok: false, detail: "Valid class section is required." }, 422);
        if (callerRole === "hod") {
          const hodDept = String(admin.department || "ECE").trim().toUpperCase();
          if (hodDept && hodDept !== "ALL" && dept !== hodDept) {
            return jsonRes({ ok: false, detail: `As ${hodDept} HOD, you can only create classes in ${hodDept}.` }, 403);
          }
        }
        const year = String(body.year || "1").trim();
        const room = String(body.room || "").trim();
        await env.DB.prepare(
          `INSERT INTO classes (department, section, year, room, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(department, section) DO UPDATE SET year=excluded.year, room=COALESCE(NULLIF(excluded.room, ''), classes.room)`
        )
          .bind(dept, sec, year, room, admin.username, nowStr())
          .run();
        return jsonRes({ ok: true, department: dept, section: sec, year, room, message: `Class ${dept} - Sec ${sec} created and ready for teacher assignment.` });
      }

      if (path === "/api/admin/students" && method === "GET") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);
        const filterDept = url.searchParams.get("department") || "";
        const filterSec = url.searchParams.get("section") || "";
        const rows = await env.DB.prepare(
          "SELECT code, name, department, section, year, email, updated_at FROM roster_cache ORDER BY department, section, name"
        ).all();
        const filtered = (rows.results || []).filter((r) => canAdminViewOd(admin, r, filterDept, filterSec));
        return jsonRes({ ok: true, students: filtered });
      }

      if (path === "/api/admin/students" && method === "POST") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);
        const body = await request.json().catch(() => ({}));
        const code = String(body.code || body.id || "").trim().toUpperCase();
        const name = String(body.name || "").trim();
        const dept = String(body.department || admin.department || "ECE").trim().toUpperCase();
        const sec = String(body.section || (admin.class_access !== "ALL" ? admin.class_access : "A")).trim().toUpperCase();
        const year = String(body.year || "1").trim();
        const email = String(body.email || "").trim().toLowerCase() || null;
        if (!code || !name) {
          return jsonRes({ ok: false, detail: "Register Number and Full Name are required." }, 422);
        }
        if (!canAdminViewOd(admin, { department: dept, section: sec })) {
          return jsonRes({ ok: false, detail: "You can only add students to your assigned class." }, 403);
        }
        const ts = nowStr();
        await env.DB.prepare(
          `INSERT INTO classes (department, section, year, room, created_by, created_at)
           VALUES (?, ?, ?, '', ?, ?)
           ON CONFLICT(department, section) DO NOTHING`
        )
          .bind(dept, sec, year, admin.username, ts)
          .run();
        await env.DB.prepare(
          `INSERT INTO roster_cache (code, name, department, section, year, email, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(code) DO UPDATE SET name=excluded.name, department=excluded.department, section=excluded.section, year=excluded.year, email=COALESCE(excluded.email, roster_cache.email), updated_at=excluded.updated_at`
        )
          .bind(code, name, dept, sec, year, email, ts)
          .run();
        return jsonRes({
          ok: true,
          student: { code, name, department: dept, section: sec, year, email: email || "" },
          message: `Student ${name} (${code}) added to ${dept} - Sec ${sec}. No face embedding required.`,
        });
      }

      if (path === "/api/admin/students/bulk" && method === "POST") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);
        const body = await request.json().catch(() => ({}));
        const list = Array.isArray(body.students) ? body.students : [];
        let added = 0;
        let skipped = 0;
        const ts = nowStr();
        for (const item of list.slice(0, 500)) {
          const code = String(item.code || item.id || "").trim().toUpperCase();
          const name = String(item.name || "").trim();
          const dept = String(item.department || admin.department || "ECE").trim().toUpperCase();
          const sec = String(item.section || (admin.class_access !== "ALL" ? admin.class_access : "A")).trim().toUpperCase();
          const year = String(item.year || "1").trim();
          const email = String(item.email || "").trim().toLowerCase() || null;
          if (!code || !name || !canAdminViewOd(admin, { department: dept, section: sec })) {
            skipped++;
            continue;
          }
          await env.DB.prepare(
            `INSERT INTO roster_cache (code, name, department, section, year, email, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(code) DO UPDATE SET name=excluded.name, department=excluded.department, section=excluded.section, year=excluded.year, email=COALESCE(excluded.email, roster_cache.email), updated_at=excluded.updated_at`
          )
            .bind(code, name, dept, sec, year, email, ts)
            .run();
          added++;
        }
        return jsonRes({ ok: true, added, skipped, message: `Imported ${added} student(s) (${skipped} skipped).` });
      }

      const delStudentMatch = path.match(/^\/api\/admin\/students\/([^/]+)$/);
      if (delStudentMatch && method === "DELETE") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);
        const code = decodeURIComponent(delStudentMatch[1]).trim();
        const existing = await env.DB.prepare(
          "SELECT code, department, section FROM roster_cache WHERE LOWER(code) = LOWER(?)"
        )
          .bind(code)
          .first();
        if (!existing) return jsonRes({ ok: false, detail: "Student not found." }, 404);
        if (!canAdminViewOd(admin, existing)) {
          return jsonRes({ ok: false, detail: "You can only remove students in your assigned class." }, 403);
        }
        await env.DB.prepare("DELETE FROM roster_cache WHERE LOWER(code) = LOWER(?)").bind(code).run();
        return jsonRes({ ok: true, deleted: existing.code });
      }

      if (path === "/api/auth/student-password-reset/resolve" && method === "POST") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);
        const role = String(admin.role || "").toLowerCase();
        if (role !== "superuser" && role !== "teacher") {
          return jsonRes({ ok: false, detail: "Only Class Teacher or Superuser can resolve student password resets." }, 403);
        }
        const body = await request.json().catch(() => ({}));
        const reqId = Number(body.request_id);
        const action = String(body.action || "reset").trim().toLowerCase();
        const newPassword = String(body.new_password || "").trim();
        if (!Number.isFinite(reqId) || !["reset", "reject"].includes(action)) {
          return jsonRes({ ok: false, detail: "Invalid request_id or action." }, 422);
        }
        const reqRow = await env.DB.prepare(
          "SELECT * FROM student_password_reset_requests WHERE id = ?"
        )
          .bind(reqId)
          .first();
        if (!reqRow) return jsonRes({ ok: false, detail: "Reset request not found." }, 404);
        if (role === "teacher" && !canAdminViewOd(admin, reqRow)) {
          return jsonRes({ ok: false, detail: "You can only resolve resets for your assigned class." }, 403);
        }
        const ts = nowStr();
        let issuedPassword = null;
        if (action === "reset") {
          if (newPassword && newPassword.length < 4) {
            return jsonRes({ ok: false, detail: "New password must be at least 4 characters." }, 422);
          }
          issuedPassword = newPassword || `PWD${Math.floor(100000 + Math.random() * 900000)}`;
          const { salt, hash } = await hashPassword(issuedPassword);
          await env.DB.prepare(
            "UPDATE roster_cache SET password_hash = ?, salt = ?, updated_at = ? WHERE LOWER(code) = LOWER(?)"
          )
            .bind(hash, salt, ts, reqRow.student_code)
            .run();
        }
        await env.DB.prepare(
          "UPDATE student_password_reset_requests SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ?"
        )
          .bind(action === "reset" ? "RESOLVED" : "REJECTED", admin.username, ts, reqId)
          .run();
        return jsonRes({
          ok: true,
          status: action === "reset" ? "RESOLVED" : "REJECTED",
          new_password: issuedPassword,
          message:
            action === "reset"
              ? `Password reset for ${reqRow.student_name} (${reqRow.student_code}).`
              : `Password reset request rejected.`,
        });
      }

      if (path === "/api/database/mode" && method === "GET") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);
        return jsonRes({ status: "success", mode: "od_only", database: "vision-od-db (D1)", exists: true });
      }

      if (path === "/api/workspace" && method === "GET") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Authentication required." }, 401);
        const roster = await env.DB.prepare("SELECT code AS id, name, department, section, year, email FROM roster_cache").all();
        const scopedRoster = (roster.results || []).filter((p) => canAdminViewOd(admin, p));
        const ods = await env.DB.prepare("SELECT * FROM od_requests ORDER BY id DESC LIMIT 200").all();
        const scopedOds = (ods.results || []).filter((o) => canAdminViewOd(admin, o));
        return jsonRes({
          ok: true,
          od_only_mode: isOdOnly(env),
          people: scopedRoster.map((p) => ({ ...p, role: "Student", status: "OD-Only", recognition: "Not Required" })),
          attendance: [],
          timetable: [],
          alerts: [],
          requests: scopedOds.map(stripEvidence),
          settings: { institution: String(env.INSTITUTION_NAME || "My Campus"), alertsEnabled: false },
        });
      }

      // ---- Admin OD Quota Controls (HOD / Dean / Superuser) ----
      if (path === "/api/admin/od-quota-config" && method === "GET") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Faculty or Administrator access required." }, 401);
        const state = await getOdQuotaState(env.DB);
        return jsonRes({ ok: true, quota_state: state });
      }

      if ((path === "/api/admin/od-quota/start" || path === "/api/admin/od-quota/reset") && method === "POST") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Faculty or Administrator access required." }, 401);
        const role = String(admin.role || "").toLowerCase();
        if (!["hod", "dean", "superuser"].includes(role)) {
          return jsonRes({ ok: false, detail: "Only HOD, Dean, or Superuser can start or reset semester OD counts." }, 403);
        }
        const body = await request.json().catch(() => ({}));
        const current = await getOdQuotaState(env.DB);
        const ts = nowStr();
        const label = String(body.semester_label || current.semester_label || "New Semester").trim().slice(0, 60);
        const nextState = {
          started: true,
          semester_label: label,
          semester_started_at: ts,
          tech_limit: 7,
          non_tech_limit: 5,
        };
        await env.DB.prepare(
          `INSERT INTO app_config (key, value, updated_at) VALUES ('od_quota_state', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        )
          .bind(JSON.stringify(nextState), ts)
          .run();
        return jsonRes({
          ok: true,
          quota_state: nextState,
          message:
            path.endsWith("/reset")
              ? `Semester OD counts reset for all students (${label}). Technical: 7, Non-Technical: 5.`
              : `Semester OD counting started for all students (${label}). Technical: 7, Non-Technical: 5.`,
        });
      }

      // ---- Admin OD Workflow ----
      if (path === "/api/admin/od-requests" && method === "GET") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Faculty or Administrator access required." }, 401);
        const role = String(admin.role || "").toLowerCase();
        const filterDept = url.searchParams.get("department") || "";
        const filterSec = url.searchParams.get("section") || "";
        const rows = await env.DB.prepare(
          "SELECT * FROM od_requests WHERE status IN ('PENDING_TEACHER', 'FORWARDED_TO_HOD') ORDER BY id DESC"
        ).all();
        const qState = await getOdQuotaState(env.DB);
        const matching = (rows.results || [])
          .filter((r) => canAdminViewOd(admin, r, filterDept, filterSec))
          .filter((r) => {
            if (role === "teacher") return r.status === "PENDING_TEACHER";
            if (role === "hod") return r.status === "FORWARDED_TO_HOD";
            return true;
          });
        const quotas = await getBatchStudentQuotas(
          env.DB,
          matching.map((r) => r.student_id),
          qState
        );
        const filtered = matching.map((r) => ({
          ...stripEvidence(r),
          student_quota: quotas[String(r.student_id || "").trim().toLowerCase()] || null,
        }));
        return jsonRes({ ok: true, role, quota_state: qState, pending: filtered });
      }

      if (path === "/api/admin/od-history" && method === "GET") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Faculty or Administrator access required." }, 401);
        const role = String(admin.role || "").toLowerCase();
        const filterDept = url.searchParams.get("department") || "";
        const filterSec = url.searchParams.get("section") || "";
        const filterStatus = (url.searchParams.get("status") || "").trim().toUpperCase();
        const filterStudent = (url.searchParams.get("student_id") || "").trim().toLowerCase();
        const filterStartDate = (url.searchParams.get("start_date") || "").trim();
        const filterEndDate = (url.searchParams.get("end_date") || "").trim();
        const rows = await env.DB.prepare("SELECT * FROM od_requests ORDER BY id DESC LIMIT 500").all();
        const qState = await getOdQuotaState(env.DB);
        const matching = (rows.results || [])
          .filter((r) => canAdminViewOd(admin, r, filterDept, filterSec))
          .filter((r) => !(role === "hod" && String(r.status || "").toUpperCase() === "PENDING_TEACHER"))
          .filter((r) => {
            if (!filterStatus) return true;
            const stUpper = String(r.status || "").toUpperCase();
            if (filterStatus === "REJECTED") {
              return ["REJECTED", "REJECTED_TEACHER", "REJECTED_HOD"].includes(stUpper);
            }
            if (filterStatus === "PENDING_HOD" || filterStatus === "FORWARDED_TO_HOD") {
              return ["PENDING_HOD", "FORWARDED_TO_HOD"].includes(stUpper);
            }
            return stUpper === filterStatus;
          })
          .filter((r) => !filterStudent || String(r.student_id || "").toLowerCase().includes(filterStudent))
          .filter((r) => !filterStartDate || String(r.start_date || "") >= filterStartDate)
          .filter((r) => !filterEndDate || String(r.start_date || "") <= filterEndDate);
        const quotas = await getBatchStudentQuotas(
          env.DB,
          matching.map((r) => r.student_id),
          qState
        );
        const filtered = matching.map((r) => ({
          ...stripEvidence(r),
          student_quota: quotas[String(r.student_id || "").trim().toLowerCase()] || null,
        }));
        return jsonRes({ ok: true, quota_state: qState, history: filtered });
      }

      const teacherActionMatch = path.match(/^\/api\/admin\/od-requests\/(\d+)\/teacher-action$/);
      if (teacherActionMatch && method === "POST") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Faculty or Administrator access required." }, 401);
        const odId = Number(teacherActionMatch[1]);
        const body = await request.json().catch(() => ({}));
        const action = String(body.action || "").trim().toUpperCase();
        const comments = String(body.comments || "").trim();
        if (!["APPROVE", "FORWARD", "REJECT"].includes(action)) {
          return jsonRes({ ok: false, detail: "Invalid action. Must be APPROVE or REJECT." }, 422);
        }
        const row = await env.DB.prepare("SELECT * FROM od_requests WHERE id = ?").bind(odId).first();
        if (!row) return jsonRes({ ok: false, detail: `OD request #${odId} not found.` }, 404);
        if (!canAdminViewOd(admin, row)) {
          return jsonRes({ ok: false, detail: "You can only act on OD requests for your assigned class/department." }, 403);
        }
        if (row.status !== "PENDING_TEACHER") {
          return jsonRes({ ok: false, detail: `OD request #${odId} is already in status ${row.status}.` }, 409);
        }
        const newStatus = action === "REJECT" ? "REJECTED_TEACHER" : "FORWARDED_TO_HOD";
        const ts = nowStr();
        await env.DB.prepare(
          `UPDATE od_requests SET status = ?, teacher_username = ?, teacher_name = ?, teacher_action_at = ?, teacher_comments = ?, updated_at = ? WHERE id = ?`
        )
          .bind(newStatus, admin.username, admin.full_name, ts, comments, ts, odId)
          .run();
        const tTitle = newStatus === "FORWARDED_TO_HOD" ? "OD Forwarded to HOD" : "OD Rejected by Class Teacher";
        const tMsg = `Your OD request #${odId} (${row.start_date}) was ${newStatus === "FORWARDED_TO_HOD" ? "approved by your Class Teacher and forwarded to the HOD" : "rejected by your Class Teacher"}.${comments ? " Note: " + comments : ""}`;
        await addNotification(env.DB, row.student_id, tTitle, tMsg);
        ctx.waitUntil(sendWebPushToUser(env, "student", row.student_id, tTitle, tMsg));
        if (newStatus === "FORWARDED_TO_HOD") {
          ctx.waitUntil(
            notifyHodsForDept(
              env,
              row.department || "ECE",
              `OD Awaiting Final Approval (#${odId})`,
              `${row.student_name} (${row.department}-${row.section}) recommended by ${admin.full_name}.`
            )
          );
        }
        return jsonRes({ ok: true, od_id: odId, status: newStatus });
      }

      const hodActionMatch = path.match(/^\/api\/admin\/od-requests\/(\d+)\/hod-action$/);
      if (hodActionMatch && method === "POST") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Faculty or Administrator access required." }, 401);
        const role = String(admin.role || "").toLowerCase();
        if (!["hod", "dean", "superuser"].includes(role)) {
          return jsonRes({ ok: false, detail: "Only HOD, Dean, or Superuser can grant final OD approval." }, 403);
        }
        const odId = Number(hodActionMatch[1]);
        const body = await request.json().catch(() => ({}));
        const action = String(body.action || "").trim().toUpperCase();
        const comments = String(body.comments || "").trim();
        if (!["APPROVE", "REJECT"].includes(action)) {
          return jsonRes({ ok: false, detail: "Invalid action. Must be APPROVE or REJECT." }, 422);
        }
        const row = await env.DB.prepare("SELECT * FROM od_requests WHERE id = ?").bind(odId).first();
        if (!row) return jsonRes({ ok: false, detail: `OD request #${odId} not found.` }, 404);
        if (!canAdminViewOd(admin, row)) {
          return jsonRes({ ok: false, detail: "You can only act on OD requests for your assigned department." }, 403);
        }
        if (role === "hod" && row.status !== "FORWARDED_TO_HOD") {
          return jsonRes(
            { ok: false, detail: "This OD request must be approved by the Class Teacher first before HOD review." },
            409
          );
        }
        if (!["FORWARDED_TO_HOD", "PENDING_TEACHER"].includes(row.status)) {
          return jsonRes({ ok: false, detail: `OD request #${odId} is already in status ${row.status}.` }, 409);
        }
        const newStatus = action === "APPROVE" ? "APPROVED" : "REJECTED_HOD";
        const ts = nowStr();
        await env.DB.prepare(
          `UPDATE od_requests SET status = ?, hod_username = ?, hod_name = ?, hod_action_at = ?, hod_comments = ?, attendance_synced = 0, updated_at = ? WHERE id = ?`
        )
          .bind(newStatus, admin.username, admin.full_name, ts, comments, ts, odId)
          .run();
        const hTitle = newStatus === "APPROVED" ? "OD Approved!" : "OD Rejected by HOD";
        const hMsg = `Your OD request #${odId} (${row.start_date}) was ${newStatus === "APPROVED" ? "approved by the HOD." : "rejected by the HOD."}${comments ? " Note: " + comments : ""}`;
        await addNotification(env.DB, row.student_id, hTitle, hMsg);
        ctx.waitUntil(sendWebPushToUser(env, "student", row.student_id, hTitle, hMsg));
        return jsonRes({ ok: true, od_id: odId, status: newStatus, attendance_synced: 0 });
      }

      if (path === "/api/admin/simulate-od-request" && method === "POST") {
        const admin = await requireAdmin(request, url, env);
        if (!admin) return jsonRes({ ok: false, detail: "Faculty or Administrator access required." }, 401);
        const body = await request.json().catch(() => ({}));
        const sid = String(body.student_id || "STU2026001").trim();
        const st = await env.DB.prepare("SELECT code, name, department, section FROM roster_cache WHERE LOWER(code) = LOWER(?)")
          .bind(sid)
          .first();
        const today = new Date().toISOString().slice(0, 10);
        const ts = nowStr();
        const res = await env.DB.prepare(
          `INSERT INTO od_requests (student_id, student_name, department, section, od_type, start_date, end_date, periods, reason, description, status, attendance_synced, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'PERIOD', ?, ?, '["1","2","3"]', 'National Tech Symposium (Simulated)', 'Simulated 3-period OD request.', 'PENDING_TEACHER', 0, ?, ?)`
        )
          .bind(st?.code || sid, st?.name || sid, st?.department || "ECE", st?.section || "A", today, today, ts, ts)
          .run();
        return jsonRes({ ok: true, od_id: res.meta?.last_row_id, message: "Simulated OD request created." });
      }

      // ---- Sync Export Endpoints ----
      if (path === "/api/od/export-unsynced" && method === "GET") {
        const admin = await requireAdmin(request, url, env);
        if (!admin || String(admin.role).toLowerCase() !== "superuser") {
          return jsonRes({ ok: false, detail: "Superuser access required." }, 403);
        }
        const rows = await env.DB.prepare(
          "SELECT * FROM od_requests WHERE status = 'APPROVED' AND attendance_synced = 0 ORDER BY id ASC"
        ).all();
        return jsonRes({ ok: true, unsynced: (rows.results || []).map(stripEvidence) });
      }

      if (path === "/api/od/mark-synced" && method === "POST") {
        const admin = await requireAdmin(request, url, env);
        if (!admin || String(admin.role).toLowerCase() !== "superuser") {
          return jsonRes({ ok: false, detail: "Superuser access required." }, 403);
        }
        const body = await request.json().catch(() => ({}));
        const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(Number.isFinite) : [];
        for (const id of ids) {
          await env.DB.prepare("UPDATE od_requests SET attendance_synced = 1, updated_at = ? WHERE id = ?")
            .bind(nowStr(), id)
            .run();
        }
        return jsonRes({ ok: true, marked: ids.length });
      }

      // ---- Fallback Static / Frontend Routes ----
      if (path === "/student/manifest.json") {
        return jsonRes({
          name: "Pathivu OD Portal",
          short_name: "Pathivu",
          start_url: "/student",
          scope: "/student",
          display: "standalone",
          background_color: "#090d16",
          theme_color: "#4f46e5",
        });
      }

      if (path === "/student/service-worker.js" || path === "/service-worker.js") {
        const isAdminSw = path === "/service-worker.js";
        const latestUrl = isAdminSw ? "/api/admin/notifications/latest" : "/api/student/notifications/latest";
        const openTarget = isAdminSw ? "/#od" : "/#tabOD";
        const swCode = `
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let title = 'Pathivu OD Update';
    let body = 'You have a new On-Duty update. Tap to view.';
    try {
      const r = await fetch('${latestUrl}', { credentials: 'include' });
      if (r.ok) {
        const d = await r.json();
        if (d.notification) {
          title = d.notification.title || title;
          body = d.notification.message || body;
        }
      }
    } catch (e) {}
    await self.registration.showNotification(title, {
      body,
      tag: 'pathivu-od-update',
      renotify: true,
      data: { url: '${openTarget}' }
    });
  })());
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '${openTarget}';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) return c.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })
  );
});`;
        return new Response(swCode, {
          headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-cache" },
        });
      }

      if (path.startsWith("/api/")) {
        
        return jsonRes({ ok: false, detail: "Endpoint not found." }, 404);
      }

      // Static assets & HTML served from Workers Assets binding if available
      if (env.ASSETS) {
        if (path.startsWith("/static/")) {
          return env.ASSETS.fetch(request);
        }
        const studentDomain = String(env.VISION_STUDENT_DOMAIN || "").toLowerCase();
        const adminDomain = String(env.VISION_ADMIN_DOMAIN || "").toLowerCase();
        const isStudentHost = (studentDomain && host === studentDomain) || host.startsWith("student.") || host.startsWith("od.");
        const isAdminHost = (adminDomain && host === adminDomain) || host.startsWith("admin.");
        const wantsStudent = isStudentHost || (!isAdminHost && (path.startsWith("/student") || path.startsWith("/od") || path === "/"));
        const assetPath = wantsStudent ? "/student.html" : "/admin.html";
        const assetUrl = new URL(assetPath, url.origin);
        return env.ASSETS.fetch(new Request(assetUrl.toString(), { method: "GET", headers: request.headers }));
      }

      return jsonRes({ ok: true, service: "pathivu_od_portal", od_only_mode: isOdOnly(env) });
    } catch (err) {
      console.error(JSON.stringify({ event: "worker_error", path, error: String(err?.stack || err) }));
      return jsonRes({ ok: false, detail: "Internal server error." }, 500);
    }
  },
};
