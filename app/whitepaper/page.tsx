import type { Metadata } from "next";
import { LorePage } from "../LorePage";

export const metadata: Metadata = {
  title: "White Paper | LORE",
  description: "LORE game rules, rewards, wallet model, and on-chain gameplay on Linea.",
  alternates: { canonical: "/whitepaper" },
  openGraph: {
    title: "LORE White Paper",
    description: "LORE game rules, rewards, wallet model, and on-chain gameplay on Linea.",
    url: "/whitepaper",
    type: "website",
    images: ["/opengraph-image"],
  },
  twitter: {
    card: "summary_large_image",
    title: "LORE White Paper",
    description: "LORE game rules, rewards, wallet model, and on-chain gameplay on Linea.",
    images: ["/opengraph-image"],
  },
};

export default function WhitePaperPage() {
  return <LorePage initialTab="whitepaper" />;
}
