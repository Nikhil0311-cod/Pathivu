#!/usr/bin/env node
/**
 * Pathivu — Interactive Clone-and-Host Setup Wizard
 *
 * Prompts for your institution details, admin account, semester OD limits,
 * and optional custom domains / Google OAuth, then automatically:
 *   1. Authenticates with Cloudflare Wrangler (if needed)
 *   2. Creates or reuses the Cloudflare D1 database ("pathivu-db")
 *   3. Applies schema.sql
 *   4. Generates fresh EC P-256 VAPID keys (mobile Web Push) & signing secret
 *   5. Seeds your custom Superuser account & semester quota config
 *   6. Deploys Pathivu live to Cloudflare Workers
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { execSync, spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const WRANGLER_PATH = path.join(ROOT, "wrangler.jsonc");
const SCHEMA_PATH = path.join(ROOT, "schema.sql");
const DB_NAME = "pathivu-db";

function run(cmd) {
  return execSync(cmd, { cwd: ROOT, stdio: "inherit" });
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

function escSql(v) {
  return "'" + String(v ?? "").replace(/'/g, "''") + "'";
}

function parseRootZone(domain) {
  const parts = domain.split(".").filter(Boolean);
  return parts.length >= 2 ? parts.slice(-2).join(".") : domain;
}

const rl = readline.createInterface({ input, output });
async function ask(label, defaultValue = "") {
  const suffix = defaultValue ? ` (${defaultValue})` : "";
  const answer = (await rl.question(`${label}${suffix}: `)).trim();
  return answer || defaultValue;
}

console.log("\n======================================================");
console.log("   Pathivu — Interactive Campus OD Portal Setup");
console.log("======================================================\n");
console.log("Press Enter to accept the default value in parentheses.\n");

let answers;
try {
  const institutionName = await ask("1. Institution / College name", "My Campus");
  const adminName = await ask("2. Admin full name", "Administrator");
  const adminUsername = (await ask("3. Admin username", "admin")).toLowerCase();
  const adminEmail = (await ask("4. Admin email", "admin@example.com")).toLowerCase();
  const adminPassword = await ask("5. Admin password (change anytime later)", "Admin@123");
  const techLimit = Math.max(1, parseInt(await ask("6. Technical OD limit per semester", "7"), 10) || 7);
  const nonTechLimit = Math.max(1, parseInt(await ask("7. Non-Technical OD limit per semester", "5"), 10) || 5);
  const studentDomain = (await ask("8. Custom student domain (optional, blank for *.workers.dev)", "")).toLowerCase();
  const adminDomain = (await ask("9. Custom admin domain (optional, blank for *.workers.dev)", "")).toLowerCase();
  const googleClientId = await ask("10. Google OAuth Client ID (optional, blank to skip)", "");

  answers = {
    institutionName,
    adminName,
    adminUsername,
    adminEmail,
    adminPassword,
    techLimit,
    nonTechLimit,
    studentDomain,
    adminDomain,
    googleClientId,
  };
} finally {
  rl.close();
}

console.log("\n--- Setting up Cloudflare infrastructure ---\n");

// 1. Check Wrangler auth
try {
  runCapture("npx --yes wrangler whoami");
} catch {
  console.log("Not logged in to Cloudflare. Opening browser login...");
  run("npx --yes wrangler login");
}

// 2. Create or reuse D1 database
let dbId = "";
try {
  const list = JSON.parse(runCapture("npx --yes wrangler d1 list --json"));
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

// 3. Generate fresh EC P-256 VAPID keys & signing secret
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

// 4. Write wrangler.jsonc
const cfg = JSON.parse(fs.readFileSync(WRANGLER_PATH, "utf8"));
if (cfg.d1_databases?.[0]) {
  cfg.d1_databases[0].database_name = DB_NAME;
  cfg.d1_databases[0].database_id = dbId;
}
cfg.vars = {
  ...(cfg.vars || {}),
  VISION_OD_ONLY_MODE: "true",
  INSTITUTION_NAME: answers.institutionName,
  VISION_GOOGLE_CLIENT_ID: answers.googleClientId,
  VISION_STUDENT_DOMAIN: answers.studentDomain,
  VISION_ADMIN_DOMAIN: answers.adminDomain,
  VAPID_PUBLIC_KEY: vapidPublicKey,
  VAPID_SUBJECT: `mailto:${answers.adminEmail}`,
};
const routes = [];
if (answers.studentDomain) {
  routes.push({ pattern: `${answers.studentDomain}/*`, zone_name: parseRootZone(answers.studentDomain) });
}
if (answers.adminDomain) {
  routes.push({ pattern: `${answers.adminDomain}/*`, zone_name: parseRootZone(answers.adminDomain) });
}
if (routes.length > 0) cfg.routes = routes;
else delete cfg.routes;

fs.writeFileSync(WRANGLER_PATH, JSON.stringify(cfg, null, 2) + "\n", "utf8");
console.log("Updated wrangler.jsonc.");

// 5. Apply schema.sql to remote D1
console.log("Applying schema.sql to remote D1...");
run(`npx --yes wrangler d1 execute ${DB_NAME} --remote --yes --file="${SCHEMA_PATH}"`);

// 6. Seed Superuser & semester OD quota config
const salt = crypto.randomBytes(16).toString("hex");
const hash = crypto.pbkdf2Sync(answers.adminPassword, salt, 100000, 32, "sha256").toString("hex");
const now = new Date().toISOString().replace("T", " ").slice(0, 19);
const quotaJson = JSON.stringify({
  started: true,
  semester_label: "Current Semester",
  semester_started_at: now,
  tech_limit: answers.techLimit,
  non_tech_limit: answers.nonTechLimit,
});

const seedSql = [
  `INSERT INTO staff_cache (id, username, email, full_name, role, department, class_access, password_hash, salt, is_active, is_superuser, is_dean, updated_at)
   VALUES (1, ${escSql(answers.adminUsername)}, ${escSql(answers.adminEmail)}, ${escSql(answers.adminName)}, 'superuser', 'ALL', 'ALL', ${escSql(hash)}, ${escSql(salt)}, 1, 1, 0, ${escSql(now)})
   ON CONFLICT(id) DO UPDATE SET username=excluded.username, email=excluded.email, full_name=excluded.full_name, password_hash=excluded.password_hash, salt=excluded.salt, updated_at=excluded.updated_at;`,
  `INSERT INTO app_config (key, value, updated_at)
   VALUES ('od_quota_state', ${escSql(quotaJson)}, ${escSql(now)})
   ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at;`,
].join("\n");

const seedFile = path.join(ROOT, ".seed_init.sql");
fs.writeFileSync(seedFile, seedSql, "utf8");
try {
  run(`npx --yes wrangler d1 execute ${DB_NAME} --remote --yes --file="${seedFile}"`);
} finally {
  fs.rmSync(seedFile, { force: true });
}

// 7. Upload Worker secrets
console.log("Uploading Worker secrets (VISION_TOKEN_SECRET, VAPID_PRIVATE_JWK)...");
putSecret("VISION_TOKEN_SECRET", tokenSecret);
putSecret("VAPID_PRIVATE_JWK", JSON.stringify(privJwk));

// 8. Deploy Worker + static assets
console.log("Deploying Pathivu to Cloudflare Workers...");
run("npx --yes wrangler deploy");

const studentUrl = answers.studentDomain ? `https://${answers.studentDomain}` : `https://pathivu.<your-subdomain>.workers.dev/student`;
const adminUrl = answers.adminDomain ? `https://${answers.adminDomain}` : `https://pathivu.<your-subdomain>.workers.dev/admin`;

console.log("\n======================================================");
console.log("   Pathivu is LIVE!");
console.log("======================================================");
console.log(`Institution:     ${answers.institutionName}`);
console.log(`Student Portal:  ${studentUrl}`);
console.log(`Admin Portal:    ${adminUrl}`);
console.log(`Admin Login:     ${answers.adminUsername}`);
console.log(`OD Limits:       ${answers.techLimit} Technical / ${answers.nonTechLimit} Non-Technical`);
console.log("======================================================\n");
