import test from "node:test";
import assert from "node:assert/strict";
import {
  getTokenSecret,
  createAccessToken,
  verifyAccessToken,
  extractToken,
  requireAdmin,
  requireStudent,
  hashPassword,
  verifyPassword,
  parseClassAccess,
  canAdminViewOd,
  validateEvidence,
  MAX_OD_EVIDENCE_BYTES,
} from "../src/auth.js";

function makeMockDb({ staff = null, student = null } = {}) {
  return {
    prepare(sql) {
      return {
        bind() {
          return {
            async first() {
              if (sql.includes("FROM staff_cache")) return staff;
              if (sql.includes("FROM roster_cache")) return student;
              return null;
            },
          };
        },
      };
    },
  };
}

const VALID_ENV = { VISION_TOKEN_SECRET: "test-secret-key-for-unit-tests-only-123456" };

test("getTokenSecret fails closed when missing or blank", async () => {
  await assert.rejects(() => getTokenSecret({}), /VISION_TOKEN_SECRET/);
  await assert.rejects(() => getTokenSecret({ VISION_TOKEN_SECRET: "   " }), /VISION_TOKEN_SECRET/);
  assert.equal(await getTokenSecret(VALID_ENV), VALID_ENV.VISION_TOKEN_SECRET);
});

test("createAccessToken and verifyAccessToken fail closed without secret", async () => {
  await assert.rejects(() => createAccessToken({ sub: "1", role: "teacher" }, {}), /VISION_TOKEN_SECRET/);
  const tok = await createAccessToken({ sub: "1", username: "t1", role: "teacher" }, VALID_ENV);
  const payload = await verifyAccessToken(tok, VALID_ENV);
  assert.equal(payload.username, "t1");
  await assert.rejects(() => verifyAccessToken(tok, {}), /VISION_TOKEN_SECRET/);
});

test("extractToken reads headers only and ignores URL query ?token=", () => {
  const bearerReq = new Request("https://example.com/api/me", {
    headers: { Authorization: "Bearer header-tok-123" },
  });
  assert.equal(extractToken(bearerReq), "header-tok-123");

  const xTokReq = new Request("https://example.com/api/me", {
    headers: { "X-Auth-Token": "xtok-456" },
  });
  assert.equal(extractToken(xTokReq), "xtok-456");

  const queryReq = new Request("https://example.com/api/me?token=leaked-query-token");
  assert.equal(extractToken(queryReq), "");
});

test("requireAdmin rejects deactivated or deleted staff even with valid token", async () => {
  const tok = await createAccessToken({ sub: 2, username: "prof1", role: "teacher" }, VALID_ENV);
  const req = new Request("https://example.com/api/admin/od-requests", {
    headers: { Authorization: `Bearer ${tok}` },
  });
  const url = new URL(req.url);

  const activeEnv = {
    ...VALID_ENV,
    DB: makeMockDb({ staff: { id: 2, username: "prof1", role: "teacher", is_active: 1, department: "ECE", class_access: "A" } }),
  };
  assert.equal((await requireAdmin(req, url, activeEnv))?.username, "prof1");

  const revokedEnv = {
    ...VALID_ENV,
    DB: makeMockDb({ staff: { id: 2, username: "prof1", role: "teacher", is_active: 0 } }),
  };
  assert.equal(await requireAdmin(req, url, revokedEnv), null);

  const deletedEnv = {
    ...VALID_ENV,
    DB: makeMockDb({ staff: null }),
  };
  assert.equal(await requireAdmin(req, url, deletedEnv), null);
});

test("requireStudent rejects deleted students even with valid token", async () => {
  const tok = await createAccessToken({ sub: "STU001", role: "student" }, VALID_ENV);
  const req = new Request("https://example.com/api/student/od-requests", {
    headers: { Authorization: `Bearer ${tok}` },
  });
  const url = new URL(req.url);

  const existingEnv = {
    ...VALID_ENV,
    DB: makeMockDb({ student: { code: "STU001", name: "Alex", department: "CSE", section: "A" } }),
  };
  assert.equal((await requireStudent(req, url, existingEnv))?.code, "STU001");

  const deletedEnv = {
    ...VALID_ENV,
    DB: makeMockDb({ student: null }),
  };
  assert.equal(await requireStudent(req, url, deletedEnv), null);
});

test("hashPassword and verifyPassword round-trip correctly", async () => {
  const { salt, hash } = await hashPassword("StrongPass@2026");
  assert.equal(await verifyPassword("StrongPass@2026", salt, hash), true);
  assert.equal(await verifyPassword("WrongPass", salt, hash), false);
});

test("parseClassAccess and canAdminViewOd enforce strict class and department scope", () => {
  assert.deepEqual(parseClassAccess("A", "ECE"), { all: false, pairs: [{ dept: "ECE", sec: "A" }] });
  assert.deepEqual(parseClassAccess("ECE-DS-B", "ECE"), { all: false, pairs: [{ dept: "ECE-DS", sec: "B" }] });

  const teacher = { role: "teacher", department: "ECE", class_access: "A" };
  assert.equal(canAdminViewOd(teacher, { department: "ECE", section: "A" }), true);
  assert.equal(canAdminViewOd(teacher, { department: "ECE", section: "B" }), false);
  assert.equal(canAdminViewOd(teacher, { department: "CSE", section: "A" }), false);

  const hod = { role: "hod", department: "ECE", class_access: "ALL" };
  assert.equal(canAdminViewOd(hod, { department: "ECE", section: "B" }), true);
  assert.equal(canAdminViewOd(hod, { department: "CSE", section: "A" }), false);
});

test("validateEvidence enforces magic bytes, extensions, and 512 KB cap", () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  assert.equal(validateEvidence(pngBytes, "proof.png").mime, "image/png");
  assert.equal(validateEvidence(pngBytes, "proof.pdf").status, 415);
  assert.equal(validateEvidence(pngBytes, "proof.exe").status, 415);

  const pdfBytes = new TextEncoder().encode("%PDF-1.4 sample");
  assert.equal(validateEvidence(pdfBytes, "letter.pdf").mime, "application/pdf");

  const oversized = new Uint8Array(MAX_OD_EVIDENCE_BYTES + 1);
  assert.equal(validateEvidence(oversized, "big.png").status, 413);
});
