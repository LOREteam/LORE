import type { Metadata } from "next";
import { LEGAL_LINK_CLASS, LegalScrollLayout, LegalSection } from "../components/LegalScrollLayout";

export const metadata: Metadata = {
  title: "Privacy Policy | LORE",
  description: "Privacy Policy for LORE - Linea Mining Game. How we handle wallet, email, and blockchain data.",
  alternates: { canonical: "/privacy" },
  openGraph: {
    title: "Privacy Policy | LORE",
    description: "How LORE handles wallet, email, and blockchain data.",
    url: "/privacy",
    type: "website",
    images: ["/opengraph-image"],
  },
  twitter: {
    card: "summary_large_image",
    title: "Privacy Policy | LORE",
    description: "How LORE handles wallet, email, and blockchain data.",
    images: ["/opengraph-image"],
  },
};

export default function PrivacyPage() {
  return (
    <LegalScrollLayout titleAccent="Privacy Policy" lastUpdated="July 2026" siblingHref="/terms" siblingLabel="Terms of Play">
      <LegalSection title="Wallet-first sign-in">
          <p>
            You can use LORE with a crypto wallet. If you choose an email login or embedded wallet flow, Privy
            processes the information needed to authenticate you and operate that wallet experience.
          </p>
      </LegalSection>

      <LegalSection title="Data on the blockchain">
          <p>
            Your wallet address, bets, claims, transfers, and game results are recorded on the public Linea
            blockchain and are publicly visible there.
          </p>
      </LegalSection>

      <LegalSection title="Local storage">
          <p>
            We store technical data in your browser, such as cached stats, UI preferences, wallet state, and
            recovery markers, to make the site work reliably and load faster.
          </p>
      </LegalSection>

      <LegalSection title="Third-party services">
          <p>
            We use Privy for authentication and embedded wallets, blockchain RPC providers for chain reads, hosting
            infrastructure, and rate-limiting or monitoring services. These providers process data according to their
            own policies.
          </p>
      </LegalSection>

      <LegalSection title="Performance monitoring">
          <p>
            When explicitly enabled for production, monitoring may receive a Web Vitals metric name, numerical
            performance value, rating, approved page label, and release identifier. We do not include wallet or
            account data, email, transaction data, or URL query and fragment values in these measurements.
          </p>
      </LegalSection>

      <LegalSection title="No advertising sale">
          <p>
            We do not sell your wallet, email, or usage data to third parties for advertising. We may use operational
            data to secure the app, prevent abuse, debug failures, and improve reliability.
          </p>
      </LegalSection>

      <LegalSection title="Changes">
          <p>
            We may update this policy from time to time. The current version will always be on this page. Continued
            use of the site after changes means you accept the updated policy.
          </p>
      </LegalSection>

      <LegalSection title="Contact">
          <p>
            For privacy-related questions, contact us at{" "}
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
