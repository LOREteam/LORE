import type { Metadata } from "next";
import { LorePage } from "../LorePage";

export const metadata: Metadata = {
  title: "Analytics | LORE",
  description: "Track your on-chain LORE rounds, jackpots, deposits, and achievements on Linea.",
  alternates: { canonical: "/analytics" },
  openGraph: {
    title: "LORE Analytics",
    description: "Track your on-chain LORE rounds, jackpots, deposits, and achievements on Linea.",
    url: "/analytics",
    type: "website",
    images: ["/opengraph-image"],
  },
  twitter: {
    card: "summary_large_image",
    title: "LORE Analytics",
    description: "Track your on-chain LORE rounds, jackpots, deposits, and achievements on Linea.",
    images: ["/opengraph-image"],
  },
};

export default function AnalyticsPage() {
  return <LorePage initialTab="analytics" />;
}
