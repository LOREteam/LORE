import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");
const ALERT_BOT_TOKEN = process.env.ALERT_TELEGRAM_BOT_TOKEN ?? "";
const ALERT_CHAT_ID = process.env.ALERT_TELEGRAM_CHAT_ID ?? "";
const ALERT_THREAD_ID = process.env.ALERT_TELEGRAM_THREAD_ID ?? "";
const ALERT_PREFIX = process.env.ALERT_PREFIX ?? "LORE Supervisor";
const ALERT_REQUEST_TIMEOUT_MS = 10_000;

let stopping = false;
const MIN_UPTIME_MS = 5000;
const MAX_FAST_CRASHES = 3;
const alertCooldowns = new Map();
const REDACTED = "<redacted>";
const SECRET_PATTERNS = [
  /\b(?:bot|token|secret|password|passphrase|api[_-]?key|webhook[_-]?url|rpc[_-]?url)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;"']+)/gi,
  /\bBearer\s+[^\s,;]+/gi,
  /\bhttps?:\/\/[^\s"'<>)}\]]+/gi,
  /\b0x[a-fA-F0-9]{40,}\b/g,
];

const INDEXER_OPERATOR_BLOCKED_EXIT_CODE = 78;
const tsxCliPath = path.join(projectRoot, "node_modules", "tsx", "dist", "cli.mjs");

const managed = {
  bot: {
    args: [tsxCliPath, "bot.ts"],
    child: null,
    startedAt: 0,
    restartAttempt: 0,
    consecutiveFastCrashes: 0,
  },
  indexer: {
    args: [tsxCliPath, "scripts/indexer.ts", "--watch"],
    child: null,
    startedAt: 0,
    restartAttempt: 0,
    consecutiveFastCrashes: 0,
  },
};

function shouldSendAlert(key, cooldownMs = 300000) {
  const now = Date.now();
  const last = alertCooldowns.get(key) ?? 0;
  if (now - last < cooldownMs) return false;
  alertCooldowns.set(key, now);
  return true;
}

function describeSupervisorError(error) {
  const raw = error instanceof Error ? error.message : String(error ?? "unknown error");
  return SECRET_PATTERNS.reduce((message, pattern) => message.replace(pattern, REDACTED), raw)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240) || "unknown error";
}

async function sendAlert(text, key, cooldownMs = 300000) {
  if (!ALERT_BOT_TOKEN || !ALERT_CHAT_ID) return;
  if (!shouldSendAlert(key, cooldownMs)) return;
  try {
    const body = new URLSearchParams({
      chat_id: ALERT_CHAT_ID,
      text: `*${ALERT_PREFIX}*\n${text}`,
      parse_mode: "Markdown",
      disable_web_page_preview: "true",
    });
    if (ALERT_THREAD_ID) body.set("message_thread_id", ALERT_THREAD_ID);
    await fetch(`https://api.telegram.org/bot${ALERT_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(ALERT_REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    console.error(`[bot-supervisor] failed to send alert: ${describeSupervisorError(err)}`);
  }
}

function nextDelayMs(name) {
  const base = name === "bot" ? 2000 : 3000;
  const cap = name === "bot" ? 30000 : 20000;
  const restartAttempt = managed[name].restartAttempt;
  const ms = Math.min(cap, base * Math.pow(2, Math.min(restartAttempt, 4)));
  managed[name].restartAttempt = restartAttempt + 1;
  return ms;
}

function startManaged(name) {
  const meta = managed[name];
  meta.startedAt = Date.now();
  console.log(`[bot-supervisor] Starting ${name} at ${new Date().toISOString()}`);

  const child = spawn(process.execPath, meta.args, {
    cwd: projectRoot,
    stdio: ["inherit", "inherit", "inherit", "ipc"],
    shell: false,
    windowsHide: true,
  });
  meta.child = child;

  child.on("error", (error) => {
    if (stopping) return;
    console.error(`[bot-supervisor] ${name} process error: ${describeSupervisorError(error)}`);
  });

  child.on("exit", (code, signal) => {
    if (stopping) return;

    const uptimeMs = Date.now() - meta.startedAt;
    const reason = signal ? `signal ${signal}` : `code ${String(code ?? "null")}`;

    if (name === "indexer" && code === INDEXER_OPERATOR_BLOCKED_EXIT_CODE) {
      console.error(
        `[bot-supervisor] indexer exited with operator-blocked code ${INDEXER_OPERATOR_BLOCKED_EXIT_CODE}. Keeping bot alive, indexer disabled until operator intervenes.`,
      );
      void sendAlert(
        `indexer exited with operator-blocked code ${INDEXER_OPERATOR_BLOCKED_EXIT_CODE} and was disabled; operator intervention required.`,
        "supervisor-indexer-operator-blocked",
        60000,
      );
      return;
    }

    if (uptimeMs < MIN_UPTIME_MS) {
      meta.consecutiveFastCrashes += 1;
    } else {
      meta.consecutiveFastCrashes = 0;
      meta.restartAttempt = 0;
    }

    if (meta.consecutiveFastCrashes >= MAX_FAST_CRASHES) {
      const cooldownStep = Math.min(meta.consecutiveFastCrashes - MAX_FAST_CRASHES, 2);
      const cooldownMs = Math.min(300_000, 60_000 * Math.pow(2, cooldownStep));
      console.error(
        `[bot-supervisor] ${name} crashed ${meta.consecutiveFastCrashes} times rapidly (uptime < ${MIN_UPTIME_MS / 1000}s). Entering ${Math.round(cooldownMs / 1000)}s cooldown backoff instead of halting supervisor.`,
      );
      void sendAlert(
        `${name} hit ${meta.consecutiveFastCrashes} rapid crashes; retrying after ${Math.round(cooldownMs / 1000)}s cooldown.`,
        `supervisor-cooldown-${name}`,
        120000,
      );
      setTimeout(() => {
        if (!stopping) startManaged(name);
      }, cooldownMs);
      return;
    }

    const ms = nextDelayMs(name);
    console.error(`[bot-supervisor] ${name} exited (${reason}, uptime ${Math.round(uptimeMs / 1000)}s). Restarting in ${ms}ms...`);
    void sendAlert(
      `${name} exited (${reason}, uptime ${Math.round(uptimeMs / 1000)}s). Restart in ${ms}ms.`,
      `supervisor-restart-${name}`,
      120000,
    );

    setTimeout(() => {
      if (!stopping) startManaged(name);
    }, ms);
  });
}

function runSupervisor() {
  void sendAlert(`starting bot+indexer at \`${new Date().toISOString()}\``, "supervisor-start", 60000);
  startManaged("bot");
  startManaged("indexer");

  const stopChildGracefully = (child) =>
    new Promise((resolveStop) => {
      if (!child || child.exitCode !== null || child.signalCode !== null) {
        resolveStop();
        return;
      }
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        resolveStop();
      };
      child.once("exit", finish);
      const killTimer = setTimeout(() => {
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore already exited
        }
        finish();
      }, 5000);
      if (process.platform === "win32" && child.connected && typeof child.send === "function") {
        try {
          child.send({ type: "shutdown" });
          return;
        } catch {
          // fall back to SIGTERM
        }
      }
      try {
        child.kill("SIGTERM");
      } catch {
        finish();
      }
    });

  const stopHandler = async (sig) => {
    if (stopping) return;
    stopping = true;
    console.log(`[bot-supervisor] Received ${sig}, stopping bot + indexer...`);
    await Promise.all([
      stopChildGracefully(managed.bot.child),
      stopChildGracefully(managed.indexer.child),
    ]);
    process.exit(0);
  };

  process.once("SIGINT", () => stopHandler("SIGINT"));
  process.once("SIGTERM", () => stopHandler("SIGTERM"));
}

runSupervisor();
