import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { headers } from 'next/headers';
import Script from 'next/script';
import './globals.css';
import './lib/installBigIntJson';
import Providers from './providers';
import { ErrorCatcher } from './components/ErrorCatcher';
import { MaintenanceGate } from './components/MaintenanceGate';
import { WebVitalsTelemetry } from './components/WebVitalsTelemetry';
import { assertProductionRuntimeConfig } from '../config/productionRuntime';

assertProductionRuntimeConfig("web");

const spectralBody = localFont({
  src: [
    { path: './fonts/Spectral-500-latin.woff2', weight: '500', style: 'normal' },
    { path: './fonts/Spectral-600-latin.woff2', weight: '600', style: 'normal' },
    { path: './fonts/Spectral-700-latin.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  variable: '--font-lore-digits',
});

const loreTitle = localFont({
  src: './fonts/Cinzel-latin.woff2',
  weight: '600 900',
  display: 'swap',
  variable: '--font-lore-title',
});

const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://playlore.xyz').trim().replace(/\/+$/, '');
const canIndex =
  process.env.NODE_ENV === "production" &&
  process.env.LORE_ALLOW_PUBLIC_INDEXING === "1" &&
  process.env.NEXT_PUBLIC_MAINTENANCE_MODE !== "1" &&
  siteUrl === "https://playlore.xyz" &&
  (process.env.VERCEL_ENV === undefined || process.env.VERCEL_ENV === "production");

export const metadata: Metadata = {
  title: 'LORE - Linea Mining Game',
  description: 'Play on-chain mining rounds, jackpots, and rewards on Linea. LORE = Linea + ORE.',
  metadataBase: new URL(siteUrl),
  alternates: {
    canonical: '/',
  },
  robots: canIndex ? undefined : { index: false, follow: false },
  icons: {
    icon: { url: '/icon-64.png', type: 'image/png', sizes: '64x64' },
    apple: '/icon.png',
  },
  openGraph: {
    title: 'LORE - Linea Mining Game',
    description: 'Play on-chain mining rounds, jackpots, and rewards on Linea. LORE = Linea + ORE.',
    type: 'website',
    url: '/',
    images: ['/opengraph-image'],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'LORE - Linea Mining Game',
    description: 'Play on-chain mining rounds, jackpots, and rewards on Linea. LORE = Linea + ORE.',
    images: ['/opengraph-image'],
  },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <html lang="en">
      <head>
        <Script
          id="lore-early-runtime"
          nonce={nonce}
          src="/early-runtime.js"
          strategy="beforeInteractive"
        />
      </head>
      <body className={`${spectralBody.variable} ${loreTitle.variable} antialiased`}>
        <WebVitalsTelemetry />
        <ErrorCatcher />
        <MaintenanceGate>
          <Providers>{children}</Providers>
        </MaintenanceGate>
      </body>
    </html>
  );
}
