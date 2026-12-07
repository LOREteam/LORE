import type { Metadata } from "next";
import { LorePage } from "../LorePage";

export const metadata: Metadata = {
  title: "Rewards & Season XP | LORE",
  description: "Track Season XP, streak multipliers, and on-chain reward claims in LORE on Linea.",
  alternates: { canonical: "/rewards" },
  openGraph: {
    title: "LORE Rewards & Season XP",
    description: "Track Season XP, streak multipliers, and on-chain reward claims in LORE on Linea.",
    url: "/rewards",
    type: "website",
    images: ["/opengraph-image"],
  },
  twitter: {
    card: "summary_large_image",
    title: "LORE Rewards & Season XP",
    description: "Track Season XP, streak multipliers, and on-chain reward claims in LORE on Linea.",
    images: ["/opengraph-image"],
  },
};

export default function RewardsPage() {
  return <LorePage initialTab="rewards" />;
}
