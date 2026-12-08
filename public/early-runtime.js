(() => {
  if (typeof BigInt !== "undefined" && typeof BigInt.prototype.toJSON !== "function") {
    Object.defineProperty(BigInt.prototype, "toJSON", {
      value() {
        return this.toString();
      },
      configurable: true,
      writable: true,
    });
  }

  const STORAGE_KEY = "lore:chunk-reload-once";
  const WINDOW_MS = 15_000;
  const RELOAD_PARAM = "__lore_reload";
  const LEGACY_RELOAD_PARAM = "_r";

  const isChunkLoadMessage = (value) => {
    const message = String(value || "").toLowerCase();
    return message.includes("chunkloaderror")
      || (message.includes("loading chunk") && message.includes("/_next/static/chunks/"))
      || (message.includes("loading chunk") && message.includes("failed"))
      || (message.includes("failed to fetch dynamically imported module") && message.includes("/_next/static/chunks/"))
      || (message.includes("importing a module script failed") && message.includes("/_next/static/chunks/"));
  };

  const hasRecentUrlRetry = (now) => {
    try {
      const url = new URL(window.location.href);
      const raw = url.searchParams.get(RELOAD_PARAM);
      if (!raw || !/^(?:0|[1-9]\d{0,15})$/.test(raw)) return false;
      const lastAt = Number.parseInt(raw, 10);
      return Number.isSafeInteger(lastAt) && lastAt <= now && now - lastAt < WINDOW_MS;
    } catch {
      return false;
    }
  };

  const hasRecentRetry = (now) => {
    if (hasRecentUrlRetry(now)) return true;
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const lastAt = Number(raw);
      return Number.isFinite(lastAt) && lastAt <= now && now - lastAt < WINDOW_MS;
    } catch {
      return true;
    }
  };

  const reloadOnce = () => {
    const now = Date.now();
    try {
      if (hasRecentRetry(now)) return false;
      sessionStorage.setItem(STORAGE_KEY, String(now));
    } catch {
      // Blocked sessionStorage must fail closed instead of looping cache-bust reloads.
      return false;
    }

    try {
      const url = new URL(window.location.href);
      url.searchParams.delete(LEGACY_RELOAD_PARAM);
      url.searchParams.set(RELOAD_PARAM, String(now));
      window.location.replace(url.toString());
    } catch {
      window.location.reload();
    }
    return true;
  };

  window.addEventListener("pageshow", () => {
    window.setTimeout(() => {
      try {
        const raw = sessionStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        const lastAt = Number(raw);
        if (!Number.isFinite(lastAt) || Date.now() - lastAt >= WINDOW_MS) {
          sessionStorage.removeItem(STORAGE_KEY);
        }
      } catch {}
    }, WINDOW_MS);
  });

  window.addEventListener("error", (event) => {
    const target = event?.target;
    const resourceUrl =
      target && target !== window
        ? target.src || target.href || ""
        : "";
    if (typeof resourceUrl === "string" && resourceUrl.includes("/_next/static/")) {
      if (reloadOnce()) {
        event.preventDefault?.();
      }
      return;
    }

    const message = event?.error?.message || event?.message || "";
    if (!isChunkLoadMessage(message)) return;
    if (reloadOnce()) {
      event.preventDefault?.();
    }
  }, true);

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event?.reason;
    const message =
      reason instanceof Error
        ? `${reason.name}: ${reason.message}`
        : typeof reason === "string"
          ? reason
          : "";
    if (!isChunkLoadMessage(message)) return;
    if (reloadOnce()) {
      event.preventDefault?.();
    }
  });
})();
