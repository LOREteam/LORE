import type { Metadata } from "next";
import { LorePage } from "../LorePage";

export const metadata: Metadata = {
  title: "Leaderboards | LORE",
  description: "Explore LORE's public on-chain game leaderboards on Linea.",
  alternates: { canonical: "/leaderboards" },
  openGraph: {
    title: "LORE Leaderboards",
    description: "Explore LORE's public on-chain game leaderboards on Linea.",
    url: "/leaderboards",
    type: "website",
    images: ["/opengraph-image"],
  },
  twitter: {
    card: "summary_large_image",
    title: "LORE Leaderboards",
    description: "Explore LORE's public on-chain game leaderboards on Linea.",
    images: ["/opengraph-image"],
  },
};

export default function LeaderboardsPage() {
  return <LorePage initialTab="leaderboards" />;
}
