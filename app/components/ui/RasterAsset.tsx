"use client";

import React, { useEffect, useState } from "react";
import { cn } from "../../lib/cn";

type AssetAvailability = "ok" | "missing";

const assetStatusCache = new Map<string, AssetAvailability>();
const pendingAssetProbes = new Map<string, Promise<AssetAvailability>>();
const MAX_DECODED_SPRITES = 96;
// Keep decoded sprite references alive (bounded LRU) so state transitions paint in <1ms without unbounded memory growth
const decodedSpriteKeepAlive = new Map<string, HTMLImageElement>();

function rememberDecodedSprite(src: string, img: HTMLImageElement) {
  if (decodedSpriteKeepAlive.has(src)) {
    decodedSpriteKeepAlive.delete(src);
  }
  decodedSpriteKeepAlive.set(src, img);
  while (decodedSpriteKeepAlive.size > MAX_DECODED_SPRITES) {
    const oldestKey = decodedSpriteKeepAlive.keys().next().value;
    if (oldestKey === undefined) break;
    decodedSpriteKeepAlive.delete(oldestKey);
  }
}

function probeRasterAsset(src: string): Promise<AssetAvailability> {
  const cached = assetStatusCache.get(src);
  if (cached) return Promise.resolve(cached);

  const inFlight = pendingAssetProbes.get(src);
  if (inFlight) return inFlight;

  const probe = new Promise<AssetAvailability>((resolve) => {
    if (typeof window === "undefined") {
      resolve("missing");
      return;
    }

    const img = new window.Image();
    img.decoding = "async";
    img.onload = () => {
      const finish = () => {
        const status: AssetAvailability = img.naturalWidth > 0 ? "ok" : "missing";
        assetStatusCache.set(src, status);
        if (status === "ok") {
          rememberDecodedSprite(src, img);
        }
        pendingAssetProbes.delete(src);
        resolve(status);
      };
      if (typeof img.decode === "function") {
        img.decode().then(finish, finish);
      } else {
        finish();
      }
    };
    img.onerror = () => {
      assetStatusCache.set(src, "missing");
      pendingAssetProbes.delete(src);
      resolve("missing");
    };
    img.src = src;
  });

  pendingAssetProbes.set(src, probe);
  return probe;
}

export function preloadRasterAssets(srcs: readonly string[]): void {
  if (typeof window === "undefined") return;
  for (const src of srcs) {
    if (src) void probeRasterAsset(src);
  }
}

function useResilientRasterSrc(src: string, fallbackSrc?: string): {
  activeSrc: string | null;
  onError: () => void;
} {
  const [failedPrimary, setFailedPrimary] = useState(
    () => assetStatusCache.get(src) === "missing",
  );
  const [failedFallback, setFailedFallback] = useState(
    () => Boolean(fallbackSrc && assetStatusCache.get(fallbackSrc) === "missing"),
  );

  useEffect(() => {
    setFailedPrimary(assetStatusCache.get(src) === "missing");
    setFailedFallback(Boolean(fallbackSrc && assetStatusCache.get(fallbackSrc) === "missing"));
  }, [src, fallbackSrc]);

  const activeSrc = !failedPrimary
    ? src
    : fallbackSrc && fallbackSrc !== src && !failedFallback
      ? fallbackSrc
      : null;

  const onError = React.useCallback(() => {
    if (!failedPrimary) {
      assetStatusCache.set(src, "missing");
      setFailedPrimary(true);
    } else if (fallbackSrc) {
      assetStatusCache.set(fallbackSrc, "missing");
      setFailedFallback(true);
    }
  }, [failedPrimary, fallbackSrc, src]);

  return { activeSrc, onError };
}

/**
 * Renders a raster UI asset from `/public/assets/ui/` as an immediate non-blocking layer.
 * Renders directly on first paint (avoiding blank flashes and Chromium compositing glitches),
 * while gracefully falling back via `onError` if any asset file is absent.
 */
export const RasterLayer = React.memo(function RasterLayer({
  src,
  fallbackSrc,
  fit = "fill",
  className,
  style,
  width,
  height,
  fetchPriority,
}: {
  src: string;
  fallbackSrc?: string;
  fit?: "cover" | "contain" | "fill";
  className?: string;
  style?: React.CSSProperties;
  width?: number;
  height?: number;
  fetchPriority?: "high" | "low" | "auto";
}) {
  const { activeSrc, onError } = useResilientRasterSrc(src, fallbackSrc);

  if (!activeSrc) return null;

  const fitClass =
    fit === "cover"
      ? "object-cover"
      : fit === "contain"
        ? "object-contain"
        : "object-fill";

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={activeSrc}
      alt=""
      aria-hidden="true"
      decoding="async"
      draggable={false}
      width={width}
      height={height}
      fetchPriority={fetchPriority}
      onError={onError}
      style={style}
      className={cn(
        "pointer-events-none absolute inset-0 z-0 h-full w-full select-none",
        fitClass,
        className,
      )}
    />
  );
});

export const RasterIcon = React.memo(function RasterIcon({
  src,
  alt,
  className,
  fallback,
  width,
  height,
  fetchPriority,
}: {
  src: string;
  alt: string;
  className?: string;
  fallback?: React.ReactNode;
  width?: number;
  height?: number;
  fetchPriority?: "high" | "low" | "auto";
}) {
  const { activeSrc, onError } = useResilientRasterSrc(src);

  if (!activeSrc) {
    return <>{fallback ?? null}</>;
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={activeSrc}
      alt={alt}
      decoding="async"
      draggable={false}
      width={width}
      height={height}
      fetchPriority={fetchPriority}
      onError={onError}
      className={cn("select-none object-contain", className)}
    />
  );
});
