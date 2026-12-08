"use client";

import { useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { PrivyProvider, type PrivyClientConfig } from '@privy-io/react-auth';
import { WagmiProvider as PrivyWagmiProvider, createConfig } from '@privy-io/wagmi';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, fallback, defineChain, type Transport } from 'viem';
import { APP_CHAIN } from './lib/constants';
import {
  getPreferredLineaRpcs,
  getStableLineaReadRpcs,
  isDeprecatedLineaRpc,
  isUnstableLineaReadRpc,
} from '../config/publicConfig';

const DEV_PRIVY_APP_ID = 'cmlqkgtmg00og0cjueu4mxmn9';

// Higher staleTime reduces RPC load: data stays "fresh" longer, fewer duplicate refetches.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000, // 10s - fewer refetches, less load on public RPC
      refetchOnWindowFocus: false,
    },
  },
});

/**
 * Custom Linea chain definition with app-configured RPC priority.
 * Privy tends to prefer the first RPC for raw transaction broadcast, so
 * production can pin a provider via NEXT_PUBLIC_LINEA_RPCS when needed.
 */
const APP_NETWORK = APP_CHAIN.id === 59144 ? "mainnet" : "sepolia";

const RAW_ENV_RPCS =
  APP_NETWORK === "mainnet"
    ? process.env.NEXT_PUBLIC_LINEA_RPCS
    : (process.env.NEXT_PUBLIC_LINEA_SEPOLIA_RPCS ?? process.env.NEXT_PUBLIC_LINEA_RPCS);

const ENV_RPCS =
  RAW_ENV_RPCS
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean) ?? [];

const BROADCAST_ENV_RPCS = ENV_RPCS.filter((url) => !isDeprecatedLineaRpc(url));
const READ_ENV_RPCS = BROADCAST_ENV_RPCS.filter((url) => !isUnstableLineaReadRpc(url, APP_NETWORK));

// Keep broadcast-capable RPCs (such as Sepolia publicnode) first for Privy raw tx broadcast,
// while filtering read-unstable endpoints out of wagmi eth_call / multicall transports.
const BROADCAST_RPC_URLS = [...new Set(
  BROADCAST_ENV_RPCS.length > 0
    ? BROADCAST_ENV_RPCS
    : getPreferredLineaRpcs(undefined, APP_NETWORK),
)];
const READ_RPC_URLS = [...new Set(
  READ_ENV_RPCS.length > 0
    ? READ_ENV_RPCS
    : getStableLineaReadRpcs(undefined, APP_NETWORK),
)];
export const appChain = defineChain({
  ...APP_CHAIN,
  rpcUrls: {
    default: {
      // Privy mostly uses the first RPC here for raw tx broadcast.
      http: BROADCAST_RPC_URLS,
    },
  },
});

export const wagmiConfig = createConfig({
  chains: [appChain],
  transports: {
    [appChain.id]: fallback([
      ...READ_RPC_URLS.map((url) => http(url, { timeout: 12_000, retryCount: 1 })),
    ], { rank: false }),
  } as Record<(typeof appChain)["id"], Transport>,
  batch: {
    multicall: {
      wait: 16,
    },
  },
});

const STATIC_PUBLIC_ROUTES = new Set(["/privacy", "/terms", "/jackpot-win"]);

export default function Providers({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const normalizedPathname = pathname ? pathname.replace(/\/+$/, "") || "/" : "";
  const isStaticPublicRoute = STATIC_PUBLIC_ROUTES.has(normalizedPathname);

  const allowPrivyFallback = APP_CHAIN.id !== 59144;
  const privyAppId = process.env.NEXT_PUBLIC_PRIVY_APP_ID?.trim()
    || (allowPrivyFallback ? DEV_PRIVY_APP_ID : undefined);

  const privyConfig = useMemo(() => ({
    defaultChain: appChain,
    supportedChains: [appChain],
    appearance: {
      theme: 'dark' as const,
      accentColor: '#6c38ff' as const,
      showWalletLoginFirst: false,
      walletList: ['detected_ethereum_wallets', 'metamask', 'coinbase_wallet', 'wallet_connect'] as const,
    },
    loginMethods: ['email', 'wallet'],
    externalWallets: {
      coinbaseWallet: {
        config: {
          preference: {
            options: 'eoaOnly' as const,
          },
        },
      },
    },
    embeddedWallets: {
      showWalletUIs: false,
      ethereum: {
        createOnLogin: 'users-without-wallets' as const,
      },
    },
  } satisfies PrivyClientConfig), []);

  if (isStaticPublicRoute) {
    return <>{children}</>;
  }

  if (!privyAppId) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0a0612] px-6 text-center text-gray-200">
        <div className="max-w-md space-y-2">
          <h1 className="text-lg font-bold uppercase tracking-wider text-white">
            Wallet Provider Unavailable
          </h1>
          <p className="text-sm text-gray-300 leading-relaxed">
            Wallet authentication configuration is missing for this network. Your funds remain safe on-chain.
          </p>
        </div>
      </div>
    );
  }

  const secureAppTree = (
    <QueryClientProvider client={queryClient}>
      <PrivyWagmiProvider config={wagmiConfig}>
        {children}
      </PrivyWagmiProvider>
    </QueryClientProvider>
  );

  return (
    <PrivyProvider
      appId={privyAppId}
      config={privyConfig}
    >
      {secureAppTree}
    </PrivyProvider>
  );
}
