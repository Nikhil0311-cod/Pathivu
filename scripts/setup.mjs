#!/usr/bin/env node
/**
 * Pathivu — One-Command Cloudflare Workers + D1 Setup
 * 1. Verifies Wrangler auth
 * 2. Creates (or reuses) D1 database "pathivu-db"
 * 3. Writes database_id into wrangler.jsonc
 * 4. Applies schema.sql to remote D1
 * 5. Generates fresh VAPID EC P-256 keys & signing secret
 * 6. Seeds default Superuser (admin / Admin@123) and semester OD quota config
 * 7. Deploys Worker + static assets
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execSync, spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const WRANGLER_PATH = path.join(ROOT, "wrangler.jsonc");
const SCHEMA_PATH = path.join(ROOT, "schema.sql");
const DB_NAME = "pathivu-db";

function run(cmd, opts = {}) {
  return execSync(cmd, { cwd: ROOT, stdio: "inherit", ...opts });
}

function runCapture(cmd) {
  return execSync(cmd, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function putSecret(name, value) {
  const res = spawnSync("npx", ["--yes", "wrangler", "secret", "put", name], {
    cwd: ROOT,
    input: value,
    stdio: ["pipe", "inherit", "inherit"],
    shell: process.platform === "win32",
  });
  if (res.status !== 0) {
    throw new Error(`Failed to upload secret ${name}`);
  }
}

console.log("\n=== Pathivu — Cloudflare Workers + D1 Setup ===\n");

// 1. Check Wrangler auth
try {
  runCapture("npx --yes wrangler whoami");
} catch {
  console.log("Not logged in to Cloudflare. Opening login...");
  run("npx --yes wrangler login");
}

// 2. Create or reuse D1 database
let dbId = "";
try {
  const listOut = runCapture("npx --yes wrangler d1 list --json");
  const list = JSON.parse(listOut);
  const found = list.find((d) => d.name === DB_NAME);
  if (found) {
    dbId = found.uuid;
    console.log(`Reusing existing D1 database: ${DB_NAME} (${dbId})`);
  }
} catch {}

if (!dbId) {
  console.log(`Creating D1 database: ${DB_NAME}...`);
  const createOut = runCapture(`npx --yes wrangler d1 create ${DB_NAME}`);
  const match = createOut.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (!match) {
    console.error(createOut);
    throw new Error("Could not parse D1 database UUID from wrangler output.");
  }
  dbId = match[0];
  console.log(`Created D1 database: ${DB_NAME} (${dbId})`);
}

// 3. Generate fresh VAPID EC P-256 keys & token secret
const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pubJwk = publicKey.export({ format: "jwk" });
const privJwk = privateKey.export({ format: "jwk" });
const rawPub = Buffer.concat([
  Buffer.from([0x04]),
  Buffer.from(pubJwk.x, "base64url"),
  Buffer.from(pubJwk.y, "base64url"),
]);
const vapidPublicKey = rawPub.toString("base64url");
const tokenSecret = crypto.randomBytes(32).toString("hex");

// 4. Update wrangler.jsonc
const cfg = JSON.parse(fs.readFileSync(WRANGLER_PATH, "utf8"));
if (cfg.d1_databases?.[0]) {
  cfg.d1_databases[0].database_name = DB_NAME;
  cfg.d1_databases[0].database_id = dbId;
}
cfg.vars = cfg.vars || {};
cfg.vars.VAPID_PUBLIC_KEY = vapidPublicKey;
fs.writeFileSync(WRANGLER_PATH, JSON.stringify(cfg, null, 2) + "\n", "utf8");
console.log("Updated wrangler.jsonc with D1 database_id and VAPID_PUBLIC_KEY.");

// 5. Apply schema.sql to remote D1
console.log("Applying schema.sql to remote D1...");
run(`npx --yes wrangler d1 execute ${DB_NAME} --remote --yes --file="${SCHEMA_PATH}"`);

// 6. Seed default Superuser (admin / Admin@123) and semester quota state
const salt = crypto.randomBytes(16).toString("hex");
const hash = crypto.pbkdf2Sync("Admin@123", salt, 100000, 32, "sha256").toString("hex");
const now = new Date().toISOString().replace("T", " ").slice(0, 19);
const quotaJson = JSON.stringify({
  started: true,
  semester_label: "Current Semester",
  semester_started_at: now,
  tech_limit: 7,
  non_tech_limit: 5,
});

const seedSql = [
  `INSERT OR IGNORE INTO staff_cache (id, username, email, full_name, role, department, class_access, password_hash, salt, is_active, is_superuser, is_dean, updated_at) VALUES (1, 'admin', 'admin@example.com', 'Administrator', 'superuser', 'ALL', 'ALL', '${hash}', '${salt}', 1, 1, 0, '${now}');`,
  `INSERT OR IGNORE INTO app_config (key, value, updated_at) VALUES ('od_quota_state', '${quotaJson}', '${now}');`,
].join("\n");

const seedFile = path.join(ROOT, ".seed_init.sql");
fs.writeFileSync(seedFile, seedSql, "utf8");
try {
  run(`npx --yes wrangler d1 execute ${DB_NAME} --remote --yes --file="${seedFile}"`);
} finally {
  fs.rmSync(seedFile, { force: true });
}

// 7. Upload secrets
console.log("Uploading Worker secrets (VISION_TOKEN_SECRET, VAPID_PRIVATE_JWK)...");
putSecret("VISION_TOKEN_SECRET", tokenSecret);
putSecret("VAPID_PRIVATE_JWK", JSON.stringify(privJwk));

// 8. Deploy Worker + static assets
console.log("Deploying Pathivu to Cloudflare Workers...");
run("npx --yes wrangler deploy");

console.log(`
=== Pathivu Deployed Successfully! ===
Default Admin Login:  admin / Admin@123  (change immediately after signing in!)
Student Portal Path:  /student
Admin Portal Path:    /admin
`);
