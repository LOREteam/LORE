import type { Metadata } from "next";
import { LorePage } from "../LorePage";

export const metadata: Metadata = {
  title: "FAQ | LORE",
  description: "LORE help for wallets, backups, funding, bets, rewards, and Linea gameplay.",
  alternates: { canonical: "/faq" },
  openGraph: {
    title: "LORE FAQ",
    description: "LORE help for wallets, backups, funding, bets, rewards, and Linea gameplay.",
    url: "/faq",
    type: "website",
    images: ["/opengraph-image"],
  },
  twitter: {
    card: "summary_large_image",
    title: "LORE FAQ",
    description: "LORE help for wallets, backups, funding, bets, rewards, and Linea gameplay.",
    images: ["/opengraph-image"],
  },
};

export default function FaqPage() {
  return <LorePage initialTab="faq" />;
}
