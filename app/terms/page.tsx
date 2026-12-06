import type { Metadata } from "next";
import { LEGAL_LINK_CLASS, LegalScrollLayout, LegalSection } from "../components/LegalScrollLayout";

export const metadata: Metadata = {
  title: "Terms of Play - LORE",
  description: "Terms of Play for LORE - Linea Mining Game. Player responsibilities, risk, fees, and on-chain rules.",
  alternates: { canonical: "/terms" },
  openGraph: {
    title: "Terms of Play | LORE",
    description: "LORE player responsibilities, risk, fees, and on-chain rules.",
    url: "/terms",
    type: "website",
    images: ["/opengraph-image"],
  },
  twitter: {
    card: "summary_large_image",
    title: "Terms of Play | LORE",
    description: "LORE player responsibilities, risk, fees, and on-chain rules.",
    images: ["/opengraph-image"],
  },
};

export default function TermsPage() {
  return (
    <LegalScrollLayout titleAccent="Terms of Play" lastUpdated="July 2026" siblingHref="/privacy" siblingLabel="Privacy Policy">
      <LegalSection title="Entertainment game">
          <p>
            LORE is an on-chain entertainment game on Linea. It is not an investment product, savings account,
            yield strategy, or promise of profit. Play only with tokens you are comfortable risking.
          </p>
      </LegalSection>

      <LegalSection title="On-chain rules">
          <p>
            Bets, pools, claims, Near-Miss payouts, Weekly Season XP distributions, jackpot outcomes, protocol fees, and
            epoch rollover settlement paths are controlled by the deployed smart contract. Public UI screens explain the
            active rules, but the contract is the final source of truth for settled game state.
          </p>
      </LegalSection>

      <LegalSection title="Risk and fees">
          <p>
            Round results are probabilistic. A bet can lose, transaction fees are paid to the network, and failed or
            reverted transactions may still consume gas. Network congestion, RPC outages, wallet issues, or indexing
            delay can temporarily affect the site experience without changing final on-chain ownership.
          </p>
      </LegalSection>

      <LegalSection title="Wallet responsibility">
          <p>
            You control your wallet, approvals, signatures, and private keys. Keep a backup of any embedded wallet
            before moving significant value. LORE cannot restore a wallet, reverse a confirmed transaction, or recover
            assets sent to a wrong address.
          </p>
      </LegalSection>

      <LegalSection title="Fair use">
          <p>
            Do not attack, overload, automate abuse against, or try to bypass access controls in the app, APIs,
            wallets, indexer, or operator systems. We may limit access to protect the game, users, and infrastructure.
          </p>
      </LegalSection>

      <LegalSection title="Availability">
          <p>
            The website, RPC providers, monitoring, and indexer can be delayed or unavailable. The team may pause
            frontend access, maintenance tools, or off-chain services when needed to protect users or repair the
            system.
          </p>
      </LegalSection>

      <LegalSection title="Contact">
          <p>
            For questions about these terms, contact{" "}
            <a
              href="mailto:playlore88@gmail.com"
              className={LEGAL_LINK_CLASS}
            >
              playlore88@gmail.com
            </a>
            .
          </p>
      </LegalSection>
    </LegalScrollLayout>
  );
}
