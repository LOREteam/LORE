"use client";

import { getAddress } from "viem";

const EOA_NONCE_LOCK_PREFIX = "lineaore:eoa-nonce-lock:v1";

export type EoaNonceLockFailure = "invalid-identity" | "unavailable" | "contended";

export class EoaNonceLockError extends Error {
  readonly reason: EoaNonceLockFailure;

  constructor(reason: EoaNonceLockFailure) {
    const message = reason === "invalid-identity"
      ? "EOA nonce lock identity is invalid."
      : reason === "unavailable"
        ? "Web Locks are required for cross-tab-safe EOA nonce submission in this browser."
        : "Another tab is already reserving or submitting a transaction for this wallet.";
    super(message);
    this.name = "EoaNonceLockError";
    this.reason = reason;
  }
}

type EoaNonceLockIdentity = {
  chainId: number;
  actor: string;
};

type EoaNonceLockOptions = {
  ifAvailable?: boolean;
  /**
   * Opt-in same-tab in-memory mutex fallback when Web Locks (`navigator.locks`)
   * are unavailable (e.g., restricted mobile Web3 webviews). Defaults to false
   * so cross-tab nonce safety fails closed unless explicitly opted in.
   */
  allowSameTabFallback?: boolean;
  errorFactory?: (reason: EoaNonceLockFailure) => Error;
};

export type EoaNonceLockLease = {
  name: string;
  release: () => void;
};

const IN_MEMORY_SAME_TAB_LOCKS = new Map<string, Promise<void>>();

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function lockError(options: EoaNonceLockOptions, reason: EoaNonceLockFailure) {
  return options.errorFactory?.(reason) ?? new EoaNonceLockError(reason);
}

export function getEoaNonceLockName(identity: EoaNonceLockIdentity): string {
  if (!Number.isSafeInteger(identity.chainId) || identity.chainId <= 0) {
    throw new EoaNonceLockError("invalid-identity");
  }
  try {
    return `${EOA_NONCE_LOCK_PREFIX}:${identity.chainId}:${getAddress(identity.actor).toLowerCase()}`;
  } catch {
    throw new EoaNonceLockError("invalid-identity");
  }
}

function resolveLockName(identity: EoaNonceLockIdentity, options: EoaNonceLockOptions) {
  try {
    return getEoaNonceLockName(identity);
  } catch {
    throw lockError(options, "invalid-identity");
  }
}

function getBrowserLocks(options: EoaNonceLockOptions) {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks) {
    if (options.allowSameTabFallback) return null;
    throw lockError(options, "unavailable");
  }
  return locks;
}

async function withSameTabLock<T>(
  name: string,
  options: EoaNonceLockOptions,
  operation: () => Promise<T>,
): Promise<T> {
  const existing = IN_MEMORY_SAME_TAB_LOCKS.get(name);
  if (existing && options.ifAvailable) {
    throw lockError(options, "contended");
  }
  const { promise: gate, resolve: release } = createDeferred<void>();
  const chained = (existing ?? Promise.resolve()).then(() => gate);
  IN_MEMORY_SAME_TAB_LOCKS.set(name, chained);
  if (existing) {
    await existing;
  }
  try {
    return await operation();
  } finally {
    release();
    if (IN_MEMORY_SAME_TAB_LOCKS.get(name) === chained) {
      IN_MEMORY_SAME_TAB_LOCKS.delete(name);
    }
  }
}

export async function withEoaNonceLock<T>(
  identity: EoaNonceLockIdentity,
  options: EoaNonceLockOptions,
  operation: () => Promise<T>,
): Promise<T> {
  const name = resolveLockName(identity, options);
  const locks = getBrowserLocks(options);
  if (!locks) {
    return withSameTabLock(name, options, operation);
  }
  return locks.request(
    name,
    options.ifAvailable
      ? { ifAvailable: true, mode: "exclusive" }
      : { mode: "exclusive" },
    async (lock) => {
      if (!lock) throw lockError(options, "contended");
      return operation();
    },
  );
}

export async function acquireEoaNonceLockLease(
  identity: EoaNonceLockIdentity,
  options: Omit<EoaNonceLockOptions, "ifAvailable"> = {},
): Promise<EoaNonceLockLease> {
  const name = resolveLockName(identity, options);
  const locks = getBrowserLocks(options);
  if (!locks) {
    if (IN_MEMORY_SAME_TAB_LOCKS.has(name)) {
      throw lockError(options, "contended");
    }
    const { promise: hold, resolve: releaseHold } = createDeferred<void>();
    IN_MEMORY_SAME_TAB_LOCKS.set(name, hold);
    let released = false;
    return {
      name,
      release: () => {
        if (released) return;
        released = true;
        releaseHold();
        if (IN_MEMORY_SAME_TAB_LOCKS.get(name) === hold) {
          IN_MEMORY_SAME_TAB_LOCKS.delete(name);
        }
      },
    };
  }

  const { promise: acquired, resolve: reportAcquired } = createDeferred<boolean>();
  const { promise: hold, resolve: releaseHold } = createDeferred<void>();

  void locks.request(
    name,
    { ifAvailable: true, mode: "exclusive" },
    async (lock) => {
      reportAcquired(Boolean(lock));
      if (lock) await hold;
    },
  ).catch(() => reportAcquired(false));

  if (!await acquired) {
    throw lockError(options, "contended");
  }

  let released = false;
  return {
    name,
    release: () => {
      if (released) return;
      released = true;
      releaseHold();
    },
  };
}
