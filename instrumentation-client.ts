import { sanitizeSentryPayload } from "./app/lib/sentrySanitize";

function readSampleRate(value: string | undefined, fallback: number) {
  if (!value) {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : fallback;
}

function isLocalBrowserOrigin() {
  if (typeof window === "undefined") return false;
  return ["localhost", "127.0.0.1", "::1"].includes(window.location.hostname);
}

const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;
let captureRouterTransitionStart: ((...args: unknown[]) => void) | null = null;

// Dynamically load @sentry/nextjs only when a public DSN is configured on a non-local origin (T-51).
if (SENTRY_DSN && !isLocalBrowserOrigin()) {
  void import("@sentry/nextjs")
    .then((Sentry) => {
      Sentry.init({
        dsn: SENTRY_DSN,
        enabled: true,
        environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NODE_ENV,
        release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
        tracesSampleRate: readSampleRate(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE, 0),
        sendDefaultPii: false,
        beforeSend: sanitizeSentryPayload,
        beforeBreadcrumb: sanitizeSentryPayload,
      });
      captureRouterTransitionStart = Sentry.captureRouterTransitionStart as (...args: unknown[]) => void;
    })
    .catch(() => undefined);
}

export function onRouterTransitionStart(...args: unknown[]) {
  captureRouterTransitionStart?.(...args);
}
