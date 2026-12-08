import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const MAX_ASSERTION_FAILURE_COUNT = 9999;

export function countAssertionFailures(text) {
  const pattern = /\bAssertionError\b/g;
  let count = 0;
  let match = pattern.exec(String(text ?? ""));
  while (match !== null) {
    count += 1;
    if (count >= MAX_ASSERTION_FAILURE_COUNT) return MAX_ASSERTION_FAILURE_COUNT;
    match = pattern.exec(String(text ?? ""));
  }
  return count;
}

export function nonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export function extractJsonObject(text, { preferLastLine = false } = {}) {
  const raw = String(text ?? "");
  if (preferLastLine) {
    const lines = raw.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i].trim();
      if (!line.startsWith("{") || !line.endsWith("}")) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
      } catch {
        // Ignore diagnostic lines containing braces
      }
    }
  }
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function resolveSimpleNpmRun(scriptName, { env = process.env, execPath = process.execPath, platform = process.platform } = {}) {
  const npmExecPath = env.npm_execpath;
  return {
    command: npmExecPath ? execPath : platform === "win32" ? "npm.cmd" : "npm",
    args: npmExecPath
      ? [npmExecPath, "--silent", "run", scriptName]
      : ["--silent", "run", scriptName],
    env: {
      ...env,
      NO_UPDATE_NOTIFIER: "1",
      npm_config_update_notifier: "false",
      npm_config_fund: "false",
    },
  };
}

export function isDirectRun(metaUrl, argv = process.argv) {
  return Boolean(argv[1]) && resolve(argv[1]) === fileURLToPath(metaUrl);
}
