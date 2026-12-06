# Process Lifecycle & Resource Rules

Read this runbook only when starting background servers, watchers, browsers, load tests, heavy builds/installs, or cleaning up task-owned processes.

- Prefer foreground commands with explicit timeouts. Start a background server, watcher, browser, job, or worker only when the task requires it.
- Run only one memory-heavy operation at a time: dependency install, build, full suite, browser campaign, load test, recursive hash, detached checkout, or similar worker-heavy command. Run deliberate `x2` stability checks sequentially.
- Default to at most two concurrent subagents; start more only after measuring RAM headroom and confirming the work divides independently.
- Before background work, record the relevant PID baseline and then the exact task-owned PID or process tree, purpose, and listening ports when available. Reuse an existing owned browser or service instead of starting a duplicate.
- Wait for every foreground command and delegated task to finish. Clean up task-owned servers, browsers, workers, jobs, temporary process trees, handles, and sessions on success, failure, timeout, or cancellation.
- After an interrupted turn, audit processes started by that phase before launching more work. If ownership cannot be proved, leave the process alone and report it.
- Verify cleanup: owned PIDs must exit and owned ports must be released. Never broadly kill by executable name or terminate pre-existing, user-owned, Codex/ChatGPT, browser, or unidentified processes.
- If a process intentionally remains alive, report its PID, purpose, port, expected lifetime, and exact stop command. Never leave it running silently.
- Before a heavy install, build, campaign, or clean checkout, measure free space on the target volume. Do not duplicate `node_modules`, runtimes, caches, or repositories unless the task's evidence contract requires it.
- If Node/process counts or memory grow unexpectedly, stop adding concurrency, finish or cancel owned work safely, clean exact owned processes, and remeasure before continuing.
