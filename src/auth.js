/**
 * Pathivu — Core Auth, Session, Scoping & Evidence Validation Helpers
 * Extracted from src/index.js for testability and maintainability.
 */

export const ALLOWED_ADMIN_ROLES = new Set(["superuser", "dean", "hod", "teacher", "technical"]);
export const MAX_OD_EVIDENCE_BYTES = 512 * 1024;
export const ALLOWED_OD_EXTS = new Set([".png", ".jpg", ".jpeg", ".doc", ".pdf"]);
export const SAFE_MIMES = new Set(["application/pdf", "image/jpeg", "image/png", "application/msword"]);
export const TOKEN_TTL_SECONDS = 7 * 24 * 3600;

const enc = new TextEncoder();
const dec = new TextDecoder();

export function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function base64UrlEncode(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlDecode(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function base64ToBytes(b64) {
  const clean = b64.includes(",") ? b64.split(",", 2)[1] : b64;
  const bin = atob(clean.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function hashPassword(password, saltHex) {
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

export async function verifyPassword(password, salt, expectedHash) {
  if (!password || !salt || !expectedHash) return false;
  const { hash } = await hashPassword(password, salt);
  return timingSafeEqual(hash, String(expectedHash).toLowerCase());
}

/**
 * Fail closed if VISION_TOKEN_SECRET is missing or empty.
 * Never fall back to a hardcoded signing secret.
 */
export async function getTokenSecret(env) {
  const secret = env && env.VISION_TOKEN_SECRET ? String(env.VISION_TOKEN_SECRET).trim() : "";
  if (!secret) {
    throw new Error("VISION_TOKEN_SECRET is not configured. Set it via `wrangler secret put VISION_TOKEN_SECRET`.");
  }
  return secret;
}

export async function createAccessToken(payload, env, ttlSeconds = TOKEN_TTL_SECONDS) {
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

export async function verifyAccessToken(token, env) {
  if (!token || typeof token !== "string") return null;
  const parts = token.trim().split(".");
  if (parts.length !== 2) return null;
  const secret = await getTokenSecret(env);
  try {
    const [payloadB64, sigB64] = parts;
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

export function getCookie(request, name) {
  const cookieHeader = request.headers.get("cookie") || "";
  for (const part of cookieHeader.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return "";
}

/**
 * Extract bearer token from Authorization or X-Auth-Token headers only.
 * Query-string tokens (?token=...) are rejected to avoid leaking tokens in logs or browser history.
 */
export function extractToken(request) {
  const auth = request.headers.get("authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  const xTok = (request.headers.get("x-auth-token") || "").trim();
  return xTok || "";
}

export async function verifyGoogleIdToken(idToken, env) {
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

/**
 * Authenticate a student strictly against roster_cache.
 * Deleted students are rejected immediately even with a valid unexpired token.
 */
export async function requireStudent(request, _url, env) {
  const tok = extractToken(request) || getCookie(request, "student_session");
  if (!tok) return null;
  const payload = await verifyAccessToken(tok, env);
  if (!payload || payload.role !== "student" || !payload.sub) return null;
  const row = await env.DB.prepare(
    "SELECT code, name, department, section, year, email FROM roster_cache WHERE LOWER(code) = LOWER(?)"
  )
    .bind(String(payload.sub))
    .first();
  if (!row) return null;
  return row;
}

/**
 * Authenticate an admin/faculty user strictly against staff_cache.
 * Deactivated (is_active !== 1) or deleted staff are rejected immediately.
 */
export async function requireAdmin(request, _url, env) {
  const tok = extractToken(request) || getCookie(request, "admin_session");
  if (!tok) return null;
  const payload = await verifyAccessToken(tok, env);
  if (!payload || !ALLOWED_ADMIN_ROLES.has(String(payload.role || "").toLowerCase())) return null;
  const row = await env.DB.prepare(
    "SELECT id, username, email, full_name, role, department, class_access, is_active, is_superuser, is_dean FROM staff_cache WHERE LOWER(username) = LOWER(?)"
  )
    .bind(String(payload.username || ""))
    .first();
  if (!row || Number(row.is_active) !== 1) return null;
  return row;
}

export function getExt(filename) {
  const base = String(filename || "").split(/[\\/]/).pop() || "";
  const idx = base.lastIndexOf(".");
  return idx >= 0 ? base.slice(idx).toLowerCase() : "";
}

export function validateEvidence(bytes, filename) {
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

export function parseClassAccess(classAccess, defaultDept = "") {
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
    if (t.includes("|")) {
      const [d, s] = t.split("|", 2);
      pairs.push({ dept: d.trim(), sec: s.trim() });
    } else if (t.includes(":")) {
      const [d, s] = t.split(":", 2);
      pairs.push({ dept: d.trim(), sec: s.trim() });
    } else if (t.includes("-")) {
      const idx = t.lastIndexOf("-");
      const d = t.slice(0, idx).trim();
      const s = t.slice(idx + 1).trim();
      pairs.push({ dept: d || defDept || "ALL", sec: s });
    } else if (t.includes(" ")) {
      const parts = t.split(/\s+/).filter(Boolean);
      const sec = parts[parts.length - 1];
      const dept = parts.length > 1 ? parts[0] : defDept;
      pairs.push({ dept: dept || "ALL", sec });
    } else {
      pairs.push({ dept: defDept || "ALL", sec: t });
    }
  }
  return { all: false, pairs };
}

export function canAdminViewOd(admin, row, filterDept = "", filterSec = "") {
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
