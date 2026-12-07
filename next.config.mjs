import path from "node:path";
import { fileURLToPath } from "node:url";
import { withSentryConfig } from "@sentry/nextjs/config";
import { resolveNextDistDir } from "./scripts/next-dist-dir.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname);
const { relativePath: nextDistDir } = resolveNextDistDir(process.env.NEXT_DIST_DIR, projectRoot);
const reactProductionProfiling = process.env.LORE_P1_REACT_PROFILING === "1";
if (reactProductionProfiling && nextDistDir === ".next") {
  throw new Error("LORE_P1_REACT_PROFILING requires an isolated NEXT_DIST_DIR such as .next-p1-profile");
}
const devWatchIgnored =
  /[\\/](?:\.playwright-mcp|\.npm-cache|\.tmp-npm-cache)[\\/]|[\\/]artifacts[\\/]smoke-browser[\\/]|^[^\\/]+\.(?:png|jpe?g|webp|txt|md)$/i;

/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: nextDistDir,
  images: {
    formats: ["image/avif", "image/webp"],
    qualities: [75, 85],
  },
  typescript: {
    tsconfigPath: process.env.NEXT_TSCONFIG_PATH?.trim() || "tsconfig.json",
  },
  poweredByHeader: false,
  allowedDevOrigins: ["localhost", "127.0.0.1"],
  reactStrictMode: true,
  reactProductionProfiling,
  experimental: {
    optimizePackageImports: ["motion/react", "viem", "wagmi", "@tanstack/react-query"],
  },
  outputFileTracingRoot: projectRoot,
  webpack(config, { dev }) {
    config.context = projectRoot;
    if (!dev && process.env.NEXT_WEBPACK_CACHE !== "1") {
      config.cache = false;
    }
    const existingWatchOptions = config.watchOptions ?? {};
    config.watchOptions = {
      ...existingWatchOptions,
      ignored: devWatchIgnored,
    };
    config.resolve = config.resolve ?? {};
    config.resolve.alias = {
      ...(config.resolve.alias ?? {}),
      "@react-native-async-storage/async-storage": false,
      "@farcaster/mini-app-solana": false,
      "@stripe/stripe-js": false,
      "@x402/svm/exact/client": false,
      // Optional Tempo payment peer in viem; unused on Linea EVM.
      "mppx/client": false,
      // `accounts` is an optional peer used only by Wagmi's Tempo connectors.
      // Keep absent peers absent rather than making the client bundle resolve an
      // unused dynamic connector module at build time.
      accounts: false,
      "@coinbase/wallet-sdk": path.resolve(
        projectRoot,
        "node_modules",
        "@privy-io",
        "react-auth",
        "node_modules",
        "@coinbase",
        "wallet-sdk",
      ),
      tailwindcss: path.resolve(projectRoot, "node_modules", "tailwindcss"),
      "viem$": path.resolve(projectRoot, "node_modules", "viem", "_esm", "index.js"),
    };
    return config;
  },
  turbopack: {
    resolveAlias: {
      "@react-native-async-storage/async-storage": "./config/emptyModuleStub.mjs",
      "@farcaster/mini-app-solana": "./config/emptyModuleStub.mjs",
      "@stripe/stripe-js": "./config/emptyModuleStub.mjs",
      "@x402/svm/exact/client": "./config/emptyModuleStub.mjs",
      "mppx/client": "./config/emptyModuleStub.mjs",
      accounts: "./config/emptyModuleStub.mjs",
      "@coinbase/wallet-sdk": "./node_modules/@privy-io/react-auth/node_modules/@coinbase/wallet-sdk",
      tailwindcss: "./node_modules/tailwindcss",
      viem: "./node_modules/viem/_esm/index.js",
    },
  },
};

const canUploadSentrySourcemaps = Boolean(
  (process.env.CI || process.env.VERCEL || process.env.SENTRY_UPLOAD_SOURCEMAPS === "1")
  && process.env.SENTRY_AUTH_TOKEN
  && process.env.SENTRY_ORG
  && process.env.SENTRY_PROJECT,
);

const sentryConfig = {
  org: canUploadSentrySourcemaps ? process.env.SENTRY_ORG : undefined,
  project: canUploadSentrySourcemaps ? process.env.SENTRY_PROJECT : undefined,
  authToken: canUploadSentrySourcemaps ? process.env.SENTRY_AUTH_TOKEN : undefined,
  silent: !process.env.CI,
  telemetry: false,
  release: {
    create: canUploadSentrySourcemaps,
    finalize: canUploadSentrySourcemaps,
  },
  webpack: canUploadSentrySourcemaps
    ? undefined
    : {
        unstable_sentryWebpackPluginOptions: {
          disable: true,
          release: {
            create: false,
            finalize: false,
            setCommits: false,
          },
        },
      },
  sourcemaps: {
    disable: !canUploadSentrySourcemaps,
    deleteSourcemapsAfterUpload: true,
  },
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
    excludeReplayShadowDom: true,
    excludeReplayIframe: true,
    excludeReplayWorker: true,
  },
};

export default function configureNext(phase) {
  const isBuildCommand = process.argv.slice(1).includes("build");
  if (
    phase === "phase-production-build"
    && isBuildCommand
    && process.env.LORE_HERMETIC_BUILD !== "1"
  ) {
    throw new Error(
      "Production builds must run through `npm run build` so LORE_DB_PATH is isolated.",
    );
  }
  return withSentryConfig(nextConfig, sentryConfig);
}
