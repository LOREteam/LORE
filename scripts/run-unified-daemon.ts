import "dotenv/config";

process.env.BOT_NO_AUTORUN = "1";
process.env.INDEXER_NO_AUTORUN = "1";

import { closeDatabaseGracefully, installDbProcessShutdownHandlers } from "../server/db";
import { sanitizeSentryPayload } from "../app/lib/sentrySanitize";

function describeDaemonError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error ?? "unknown error");
  return String(sanitizeSentryPayload(msg)).slice(0, 220);
}

async function runUnifiedDaemon() {
  installDbProcessShutdownHandlers();

  const controller = new AbortController();
  let shuttingDown = false;

  const requestShutdown = (reason: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[unified-daemon] Shutdown requested (${reason})...`);
    controller.abort();
  };

  const onIpcMessage = (msg: unknown) => {
    if (msg && typeof msg === "object" && (msg as { type?: unknown }).type === "shutdown") {
      requestShutdown("ipc");
    }
  };

  process.once("SIGINT", () => requestShutdown("SIGINT"));
  process.once("SIGTERM", () => requestShutdown("SIGTERM"));
  if (typeof process.send === "function") {
    process.on("message", onIpcMessage);
  }

  const [{ runKeeperBotService }, { runIndexerService }] = await Promise.all([
    import("../bot"),
    import("./indexer"),
  ]);

  console.log("[unified-daemon] Starting unified keeper + indexer in single Node 24 process...");

  const results = await Promise.allSettled([
    runKeeperBotService({ signal: controller.signal }),
    runIndexerService({ watch: true, signal: controller.signal }),
  ]);

  if (typeof process.send === "function") {
    process.off("message", onIpcMessage);
  }

  let exitCode = 0;
  for (const result of results) {
    if (result.status === "rejected" && !controller.signal.aborted) {
      const err = result.reason as { name?: unknown } | undefined;
      console.error("[unified-daemon] Worker loop failed:", describeDaemonError(result.reason));
      if (err?.name === "IndexerOperatorBlockedError") {
        exitCode = 78;
      } else if (exitCode === 0) {
        exitCode = 1;
      }
      controller.abort();
    }
  }

  closeDatabaseGracefully();
  process.exit(exitCode);
}

runUnifiedDaemon().catch((err) => {
  console.error("[unified-daemon] Fatal startup error:", describeDaemonError(err));
  closeDatabaseGracefully();
  process.exit(1);
});
