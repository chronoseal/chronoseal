#!/usr/bin/env node
// Repository guard. Runs as git hooks (pre-commit, commit-msg, pre-push) and in CI.
// It blocks content that must never reach a public branch. Never bypass it: fix the content instead.
//
//   node scripts/guard.mjs staged            pre-commit: staged paths and full contents, identity, time zone
//   node scripts/guard.mjs message <file>    commit-msg: the commit message
//   node scripts/guard.mjs push              pre-push: branch names, messages, authors and dates being pushed
//   node scripts/guard.mjs ci <base> <head>  CI: every tracked file plus the commits in base..head
//   node scripts/guard.mjs text <file>       CI: pull request or issue title and body
//
// Private terms (names, handles, other project names) live outside the repository:
//   .guard/denylist.txt locally (gitignored) and the GUARD_DENYLIST secret in CI, one term per line.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const NOREPLY = /^[0-9]+\+[A-Za-z0-9-]+@users\.noreply\.github\.com$/;

// Patterns are stored encoded so this file never matches itself.
const d = (s) => Buffer.from(s, "base64").toString("utf8");
const AI_TERMS = [d("Y2xhdWRl"), d("YW50aHJvcGlj"), d("Y28tYXV0aG9yZWQtYnk="), d("Y2hhdGdwdA=="), d("b3BlbmFp"), d("Y29waWxvdA==")];
const AI_PHRASES = [new RegExp(d("Z2VuZXJhdGVkXHMrKHdpdGh8YnkpXHMrKGFufGFpfHRoZXxbYS16XSspPw=="), "i"), new RegExp(d("XGJhc1xzK2FuXHMrYWkgKGxhbmd1YWdlIG1vZGVsfGFzc2lzdGFudCk="), "i")];
const AI_PATHS = [new RegExp(`(^|/)\\.${d("Y2xhdWRl")}(/|$)`, "i"), new RegExp(`(^|/)${d("Q0xBVURF")}\\.md$`, "i")];
const PROCESS_WORDS = ["phase", "handoff", "hand-off", "brief", "approved", "approval", "founder", "send back", "go live", "sign-off", "signoff"];
const CONTENT_PROCESS_WORDS = ["handoff", "hand-off", "founder"];
const LOCAL_TIME = [/\+05:?30\b/, /\bIST\b/, /Asia\/(Kolkata|Calcutta)/i];
const LOCAL_PATHS = [/[A-Za-z]:(\\\\|\\|\/)Users(\\\\|\\|\/)/i, /\/home\/[a-z_][a-z0-9_-]*\//i, /\/Users\/[A-Za-z0-9._-]+\//];
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b[A-Z0-9_]*(PRIVATE_KEY|SECRET|API_KEY|TOKEN|PASSWORD|MNEMONIC|SEED)[A-Z0-9_]*[ \t]*[=:][ \t]*["']?[A-Za-z0-9_+/=-]{16,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
  /\bsk_(live|test)_[A-Za-z0-9]{16,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /alchemy\.com\/v2\/[A-Za-z0-9_-]{20,}/,
];
const LEFTOVERS = [/\bTODO\b/, /\bFIXME\b/, /\bXXX\b/, /\bHACK\b/, /\bdebugger;/];
const BLOCKED_PATHS = [/(^|\/)\.env(\..+)?$/, /\.(pem|key|p12|pfx|keystore)$/i, /(^|\/)(id_rsa|id_ed25519)/, /chat[-_ ]?export/i, /(^|\/)(notes|reports?|tasks?)\//i];
const ALLOWED_ENV = /(^|\/)\.env\.example$/;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ADDRESS = /\b0x[0-9a-fA-F]{40}\b/g;
const PHONE = /(?<![\w.])\+\d{1,3}[\s-]?\(?\d{2,5}\)?[\s-]?\d{3,5}[\s-]?\d{3,5}(?![\w.])/;

// Files whose job is to name the patterns above.
const SELF = new Set(["scripts/guard.mjs", ".gitignore"]);
// Files whose content is checked only for secrets and personal data (lockfiles, generated fixtures).
const DATA_ONLY = [/pnpm-lock\.yaml$/, /^fixtures\//];

const problems = [];
const report = (where, what) => problems.push(`${where}: ${what}`);

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();
}

function listFile(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

const denylist = [...listFile(".guard/denylist.txt"), ...(process.env.GUARD_DENYLIST ?? "").split(/\r?\n/)]
  .map((t) => t.trim())
  .filter(Boolean);
const allowedAddresses = new Set(listFile(".guard/allowed-addresses.txt").map((a) => a.toLowerCase()));
const allowedEmailDomains = listFile(".guard/allowed-email-domains.txt").map((a) => a.toLowerCase());

function wordRe(word) {
  return new RegExp(`(^|[^A-Za-z])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[\\s_-]+")}([^A-Za-z]|$)`, "i");
}

function isPlaceholderAddress(a) {
  const hex = a.slice(2).toLowerCase();
  return /^0+[0-9a-f]{0,4}$/.test(hex) || /^(.)\1{39}$/.test(hex);
}

function checkPersonal(where, text) {
  for (const term of denylist) if (text.toLowerCase().includes(term.toLowerCase())) report(where, "contains a private term from the denylist");
  for (const re of LOCAL_PATHS) if (re.test(text)) report(where, "contains a local machine path");
  for (const re of LOCAL_TIME) if (re.test(text)) report(where, "contains a local time zone; use UTC");
  for (const re of SECRET_PATTERNS) if (re.test(text)) report(where, "looks like a secret or key");
  if (PHONE.test(text)) report(where, "looks like a phone number");
  for (const m of text.matchAll(EMAIL)) {
    const email = m[0].toLowerCase();
    const domain = email.split("@")[1] ?? "";
    if (NOREPLY.test(m[0]) || email === "noreply@github.com" || email === "git@github.com" || domain === "example.com" || domain.endsWith(".example") || allowedEmailDomains.some((a) => domain === a || domain.endsWith(`.${a}`))) continue;
    report(where, `contains an email address (${email.replace(/^[^@]+/, "…")})`);
  }
  for (const m of text.matchAll(ADDRESS)) {
    const a = m[0].toLowerCase();
    if (!isPlaceholderAddress(a) && !allowedAddresses.has(a)) report(where, `contains an address not in .guard/allowed-addresses.txt (${m[0]})`);
  }
}

function checkAi(where, text) {
  for (const t of AI_TERMS) if (wordRe(t).test(text)) report(where, "contains an assistant or tool attribution");
  for (const re of AI_PHRASES) if (re.test(text)) report(where, "contains generated-by wording");
}

function checkProcess(where, text, words) {
  for (const w of words) if (wordRe(w).test(text)) report(where, `uses the process word "${w}"; name things by feature`);
}

function checkPath(path) {
  if (ALLOWED_ENV.test(path)) return;
  for (const re of BLOCKED_PATHS) if (re.test(path)) report(path, "this kind of file must not be committed");
  for (const re of AI_PATHS) if (re.test(path)) report(path, "assistant files must not be committed");
  checkProcess(path, path, CONTENT_PROCESS_WORDS);
  checkPersonal(`${path} (path)`, path);
}

function checkContent(path, text) {
  if (SELF.has(path)) {
    checkPersonal(path, text);
    return;
  }
  checkPersonal(path, text);
  if (DATA_ONLY.some((re) => re.test(path))) return;
  checkAi(path, text);
  checkProcess(path, text, CONTENT_PROCESS_WORDS);
  for (const re of LEFTOVERS) if (re.test(text)) report(path, `contains leftover work marker ${re.source.replace(/\\b/g, "")}`);
}

function isBinary(buf) {
  return buf.subarray(0, 8000).includes(0);
}

function checkMessage(where, msg) {
  const body = msg
    .split(/\r?\n/)
    .filter((l) => !l.startsWith("#"))
    .join("\n")
    .trim();
  if (!body) return;
  checkAi(where, body);
  checkProcess(where, body, PROCESS_WORDS);
  checkPersonal(where, body);
  for (const re of LEFTOVERS) if (re.test(body)) report(where, "contains a leftover work marker");
}

function checkBranch(name) {
  if (!name || name === "HEAD") return;
  checkProcess(`branch ${name}`, name, PROCESS_WORDS);
  checkAi(`branch ${name}`, name);
  checkPersonal(`branch ${name}`, name);
}

function checkIdentity() {
  const email = git("config", "user.email");
  if (!NOREPLY.test(email)) report("git config user.email", "must be the project account's GitHub no-reply address");
  const name = git("config", "user.name");
  checkPersonal("git config user.name", name);
  let sign = "";
  try {
    sign = git("config", "commit.gpgsign");
  } catch {
    sign = "";
  }
  if (sign !== "true") report("git config commit.gpgsign", "must be true so every commit is signed");
  const offset = new Date().getTimezoneOffset();
  const envDates = [process.env.GIT_AUTHOR_DATE, process.env.GIT_COMMITTER_DATE].filter(Boolean);
  const envUtc = envDates.length > 0 && envDates.every((v) => /[+-]0000$|Z$/.test(String(v)));
  if (envDates.length > 0 && !envUtc) report("GIT_AUTHOR_DATE / GIT_COMMITTER_DATE", "must be +0000 (UTC)");
  if (offset !== 0 && !envUtc) report("time zone", "commits must be dated +0000; set TZ=UTC for git (see README)");
}

function checkCommit(sha) {
  const [authorEmail, committerEmail, authorDate, committerDate] = git("show", "-s", "--format=%ae%n%ce%n%ad%n%cd", "--date=raw", sha).split("\n");
  const where = `commit ${sha.slice(0, 10)}`;
  if (!NOREPLY.test(authorEmail ?? "")) report(where, "author email must be the project account's no-reply address");
  if (!NOREPLY.test(committerEmail ?? "") && committerEmail !== "noreply@github.com") report(where, "committer email must be a no-reply address");
  for (const dt of [authorDate, committerDate]) if (!/ \+0000$/.test(dt ?? "")) report(where, "date must be +0000 (UTC)");
  checkMessage(`${where} message`, git("show", "-s", "--format=%B", sha));
  const files = git("diff-tree", "--no-commit-id", "--name-only", "-r", "--root", sha).split("\n").filter(Boolean);
  for (const f of files) checkPath(f);
}

function scanStaged() {
  checkIdentity();
  let branch = "";
  try {
    branch = git("symbolic-ref", "--short", "HEAD");
  } catch {
    branch = "";
  }
  checkBranch(branch);
  const files = git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z").split("\0").filter(Boolean);
  for (const f of files) {
    checkPath(f);
    const buf = execFileSync("git", ["show", `:${f}`], { maxBuffer: 64 * 1024 * 1024 });
    if (buf.length > MAX_FILE_BYTES) report(f, "file is larger than 2 MB");
    if (!isBinary(buf)) checkContent(f, buf.toString("utf8"));
  }
}

function scanPush() {
  const input = readFileSync(0, "utf8").trim();
  for (const line of input.split("\n").filter(Boolean)) {
    const [localRef, localSha, remoteRef, remoteSha] = line.split(" ");
    if (/^0+$/.test(localSha ?? "")) continue;
    checkBranch((remoteRef ?? "").replace("refs/heads/", ""));
    checkBranch((localRef ?? "").replace("refs/heads/", ""));
    const range = /^0+$/.test(remoteSha ?? "") ? [localSha, "--not", "--remotes"] : [`${remoteSha}..${localSha}`];
    const shas = git("rev-list", ...range).split("\n").filter(Boolean);
    for (const sha of shas) checkCommit(sha);
  }
}

function scanCi(base, head) {
  const files = git("ls-files", "-z").split("\0").filter(Boolean);
  for (const f of files) {
    checkPath(f);
    if (!existsSync(f)) continue;
    const buf = readFileSync(f);
    if (buf.length > MAX_FILE_BYTES) report(f, "file is larger than 2 MB");
    if (!isBinary(buf)) checkContent(f, buf.toString("utf8"));
  }
  if (head) {
    // After a replaced (force-pushed) branch tip the old base no longer exists: check all of head's history.
    let range = head;
    if (base && !/^0+$/.test(base)) {
      try {
        git("cat-file", "-e", `${base}^{commit}`);
        range = `${base}..${head}`;
      } catch {
        range = head;
      }
    }
    const shas = git("rev-list", range).split("\n").filter(Boolean);
    for (const sha of shas) checkCommit(sha);
  }
  if (process.env.GITHUB_HEAD_REF) checkBranch(process.env.GITHUB_HEAD_REF);
}

function scanText(file) {
  const text = readFileSync(file, "utf8");
  checkAi("text", text);
  checkProcess("text", text, PROCESS_WORDS);
  checkPersonal("text", text);
}

const [mode, a, b] = process.argv.slice(2);
switch (mode) {
  case "staged":
    scanStaged();
    break;
  case "message":
    checkMessage("commit message", readFileSync(a, "utf8"));
    break;
  case "push":
    scanPush();
    break;
  case "ci":
    scanCi(a, b);
    break;
  case "text":
    scanText(a);
    break;
  default:
    console.error("usage: guard.mjs staged | message <file> | push | ci <base> <head> | text <file>");
    process.exit(2);
}

if (problems.length) {
  console.error(`\nGuard blocked this (${problems.length} problem${problems.length === 1 ? "" : "s"}):`);
  for (const p of [...new Set(problems)]) console.error(`  - ${p}`);
  console.error("\nFix the content and try again. Do not bypass the guard.\n");
  process.exit(1);
}
console.log("guard: ok");
