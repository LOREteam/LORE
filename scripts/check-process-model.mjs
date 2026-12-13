import { createRequire } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

const require = createRequire(import.meta.url);
const strict = process.argv.includes("--strict") || process.env.PROOF_STRICT === "1";
const summaryOnly = process.argv.includes("--summary-only");
const MAX_PACKAGE_JSON_BYTES = 512 * 1024;

const expectedApps = new Map([
  ["lore-site", { script: "node_modules/next/dist/bin/next", args: "start --port 3001", packageScript: "start" }],
  ["lore-bot", { script: "node_modules/tsx/dist/cli.mjs", args: "bot.ts", packageScript: "bot" }],
  ["lore-indexer", { script: "node_modules/tsx/dist/cli.mjs", args: "scripts/indexer.ts --watch", packageScript: "indexer" }],
  ["lore-monitor", { script: "scripts/monitor-runtime-health.mjs", args: null, packageScript: "monitor:runtime" }],
  ["lore-backup", { script: "scripts/backup-sqlite.mjs", args: null, packageScript: "db:backup", scheduled: true }],
  ["lore-chain-audit", { script: "scripts/audit-chain-indexer-window.mjs", args: null, packageScript: "audit:chain-indexer", scheduled: true }],
]);

function hasText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function printTable(headers, rows) {
  console.log(`| ${headers.join(" | ")} |`);
  console.log(`| ${headers.map(() => "---").join(" | ")} |`);
  for (const row of rows) console.log(`| ${row.join(" | ")} |`);
}

function packageScripts() {
  const packagePath = resolve(process.cwd(), "package.json");
  if (!existsSync(packagePath)) return {};
  try {
    const packageStat = statSync(packagePath);
    if (!packageStat.isFile() || packageStat.size > MAX_PACKAGE_JSON_BYTES) return {};
    const parsed = JSON.parse(readFileSync(packagePath, "utf8"));
    return parsed.scripts && typeof parsed.scripts === "object" ? parsed.scripts : {};
  } catch {
    return {};
  }
}

const issues = [];
const rows = [];
const scripts = packageScripts();
const ecosystemPath = resolve(process.cwd(), "ecosystem.config.cjs");
let apps = [];

console.log("# Process Model Preflight");
console.log("");
console.log(`Timestamp: ${new Date().toISOString()}`);
console.log(`Strict: ${strict ? "yes" : "no"}`);
console.log(`Config: ${summaryOnly ? (existsSync(ecosystemPath) ? "present" : "missing") : ecosystemPath}`);
console.log("");

if (!existsSync(ecosystemPath)) {
  issues.push("ecosystem.config.cjs is missing");
} else {
  try {
    const config = require(ecosystemPath);
    apps = Array.isArray(config?.apps) ? config.apps : [];
    if (apps.length === 0) issues.push("ecosystem.config.cjs must export a non-empty apps array");
  } catch (error) {
    issues.push(
      summaryOnly
        ? "ecosystem.config.cjs could not be loaded"
        : `ecosystem.config.cjs could not be loaded: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

const appsByName = new Map(apps.map((app) => [app?.name, app]));

for (const [name, expected] of expectedApps) {
  const app = appsByName.get(name);
  const rowIssues = [];
  if (!app) {
    rowIssues.push("missing");
  } else {
    if (app.script !== expected.script) rowIssues.push(`script must be "${expected.script}"`);
    if (app.interpreter !== "node") rowIssues.push('interpreter must be "node"');
    if (expected.args === null) {
      if (app.args !== undefined && app.args !== "") rowIssues.push("args must be empty");
    } else if (app.args !== expected.args) {
      rowIssues.push(`args must be "${expected.args}"`);
    }
    if (!hasText(app.cwd)) rowIssues.push("cwd is missing");
    if (app.env?.NODE_ENV !== "production") rowIssues.push("NODE_ENV must be production");
    if (!hasText(app.max_memory_restart)) rowIssues.push("max_memory_restart is missing");
    if (typeof app.kill_timeout !== "number" || app.kill_timeout < 5000) rowIssues.push("kill_timeout must be >= 5000");
    if (expected.scheduled) {
      if (app.autorestart !== false) rowIssues.push("scheduled job autorestart must be false");
      if (!hasText(app.cron_restart)) rowIssues.push("scheduled job cron_restart is missing");
    } else {
      if (app.autorestart !== true) rowIssues.push("autorestart must be true");
      if (typeof app.max_restarts !== "number" || app.max_restarts <= 0) rowIssues.push("max_restarts must be positive");
      if (typeof app.restart_delay !== "number" || app.restart_delay < 1000) rowIssues.push("restart_delay must be >= 1000");
    }
    if (!hasText(app.out_file) || !hasText(app.error_file)) rowIssues.push("log files are missing");
    if (app.merge_logs !== true) rowIssues.push("merge_logs must be true");
    if (app.time !== true) rowIssues.push("time must be true");
  }

  if (!hasText(scripts[expected.packageScript])) {
    rowIssues.push(`package script "${expected.packageScript}" is missing`);
  }

  if (rowIssues.length > 0) issues.push(`${name}: ${rowIssues.join(", ")}`);
  rows.push([name, rowIssues.length === 0 ? "checked" : "issue", rowIssues.join("; ") || "ok"]);
}

const extraLoreApps = apps
  .map((app) => app?.name)
  .filter((name) => typeof name === "string" && name.startsWith("lore-") && !expectedApps.has(name));
if (extraLoreApps.length > 0) {
  issues.push(`unexpected lore PM2 apps: ${extraLoreApps.join(", ")}`);
}

printTable(["Process", "Status", "Notes"], rows);
console.log("");
console.log(`Summary: ${issues.length === 0 ? "process model preflight completed without detected issues" : `${issues.length} issue(s): ${issues.join("; ")}`}.`);

if (strict && issues.length > 0) {
  process.exitCode = 1;
}
