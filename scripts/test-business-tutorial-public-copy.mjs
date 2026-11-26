import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as backupGateModule from "../app/components/BackupGate.tsx";
import * as faqModule from "../app/components/FAQ.tsx";
import * as firstVisitTutorialModule from "../app/components/FirstVisitTutorial.tsx";

const backupGate = backupGateModule.default ?? backupGateModule;
const faq = faqModule.default ?? faqModule;
const firstVisitTutorial = firstVisitTutorialModule.default ?? firstVisitTutorialModule;

function faqCategoryText(category) {
  return faq.getFaqPresentationModel(category).items
    .flatMap((item) => [item.q, ...(Array.isArray(item.a) ? item.a : [item.a])])
    .join("\n");
}

function decodeHtmlEntities(markup) {
  return markup
    .replaceAll("&amp;", "&")
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'");
}

function renderTutorialStepsMarkup() {
  return firstVisitTutorial.TUTORIAL_STEPS.map((_, stepIndex) =>
    decodeHtmlEntities(renderToStaticMarkup(React.createElement(firstVisitTutorial.FirstVisitTutorial, {
      activeTab: "hub",
      onTabChange: () => undefined,
      initialVisible: true,
      initialStepIndex: stepIndex,
    }))),
  );
}

export function runTutorialAndPublicCopyTests() {
  const homePageSource = readFileSync("app/LorePage.tsx", "utf8");
  const rootPageSource = readFileSync("app/page.tsx", "utf8");
  const renderedTutorialSteps = renderTutorialStepsMarkup();
  const allTutorialMarkup = renderedTutorialSteps.join("\n");
  const backupGateMarkup = renderToStaticMarkup(React.createElement(backupGate.BackupGate, {
    embeddedWalletAddress: "0x1111111111111111111111111111111111111111",
    onExportPrivateKey: () => undefined,
    onConfirm: () => undefined,
  }));
  const gettingStartedFaq = faqCategoryText("Getting Started");
  const walletSecurityFaq = faqCategoryText("Wallet & Security");
  assert.match(
    gettingStartedFaq,
    /Sign in with email or connect an existing external wallet[\s\S]*After email sign-in, the embedded Privy wallet is normally created automatically[\s\S]*Wallet Settings and create it there[\s\S]*Export and safely back up its private key/,
    "FAQ must describe the real email/external-wallet entry path, normal embedded-wallet creation, Settings fallback, and private-key backup",
  );
  assert.match(
    walletSecurityFaq,
    /same enabled method that created it \(email or your external wallet\)[\s\S]*not an independent recovery guarantee[\s\S]*private key/,
    "FAQ recovery copy must bind normal restoration to the same enabled method and retain private-key recovery guidance",
  );
  assert.doesNotMatch(
    `${gettingStartedFaq}\n${walletSecurityFaq}`,
    /email, Google, or an existing wallet|same email or social account/,
    "FAQ must not promise unsupported Google or social recovery",
  );
  assert.match(
    allTutorialMarkup,
    /After email sign-in, Privy normally creates the embedded wallet[\s\S]*Wallet Settings[\s\S]*private-key backup[\s\S]*same enabled method/,
    "tutorial must match the email creation, Settings fallback, same-method restoration, and backup model",
  );
  assert.doesNotMatch(allTutorialMarkup, /Sign in with the same account to restore normal access/, "tutorial must not imply every account method restores the embedded wallet");
  assert.match(
    backupGateMarkup,
    /same enabled method that created it \(email or your external wallet\)[\s\S]*private-key backup is your independent recovery route/,
    "backup gate must distinguish same-method access from independent private-key recovery",
  );
  assert.doesNotMatch(backupGateMarkup, /same email or social login/, "backup gate must not promise social-login recovery");

  renderedTutorialSteps.forEach((stepMarkup, stepIndex) => {
    const labelledBy = stepMarkup.match(/\baria-labelledby="([^"]+)"/)?.[1];
    const describedBy = stepMarkup.match(/\baria-describedby="([^"]+)"/)?.[1];
    assert.ok(labelledBy, `tutorial step ${stepIndex + 1} must expose aria-labelledby on dialog`);
    assert.ok(describedBy, `tutorial step ${stepIndex + 1} must expose aria-describedby on dialog`);
    const [stepTitleId, descriptionId] = describedBy.split(" ");
    assert.ok(stepTitleId && descriptionId, "aria-describedby must reference both step title and description ids");
    assert.ok(
      stepMarkup.includes(`<h2 id="${labelledBy}" class="sr-only">First visit tutorial</h2>`),
      "first-visit tutorial dialog must bind its stable heading id to aria-labelledby",
    );
    assert.ok(
      stepMarkup.includes(`<h3 id="${stepTitleId}"`) && stepMarkup.includes(`<p id="${descriptionId}"`),
      "first-visit tutorial dialog must bind step title and body ids to aria-describedby",
    );
    assert.doesNotMatch(
      stepMarkup,
      /aria-label="First visit tutorial"/,
      "first-visit tutorial must not fall back to a generic dialog label",
    );
    assert.match(
      stepMarkup,
      new RegExp(`role="progressbar"[^>]*aria-label="Tutorial progress"[^>]*aria-valuemin="1"[^>]*aria-valuemax="3"[^>]*aria-valuenow="${stepIndex + 1}"`),
      `first-visit tutorial progress must expose step ${stepIndex + 1} to assistive technology`,
    );
  });

  const store = new Map();
  const previousWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); },
    },
  };
  try {
    assert.equal(firstVisitTutorial.readTutorialDismissed(), false, "unset tutorial dismissed flag must evaluate false");
    store.set(firstVisitTutorial.FIRST_VISIT_TUTORIAL_KEY, "1");
    assert.equal(firstVisitTutorial.readTutorialDismissed(), true, "canonical tutorial dismissed flag must evaluate true");
    store.set(firstVisitTutorial.FIRST_VISIT_TUTORIAL_KEY, "true");
    assert.equal(firstVisitTutorial.readTutorialDismissed(), true, "legacy dismissed flag must evaluate true");
    assert.equal(store.get(firstVisitTutorial.FIRST_VISIT_TUTORIAL_KEY), "1", "legacy dismissed flag must normalize to '1'");
    store.set(firstVisitTutorial.FIRST_VISIT_TUTORIAL_KEY, "bogus");
    assert.equal(firstVisitTutorial.readTutorialDismissed(), false, "invalid tutorial dismissed value must fail false");
    assert.equal(store.has(firstVisitTutorial.FIRST_VISIT_TUTORIAL_KEY), false, "invalid tutorial dismissed value must be cleared");
  } finally {
    if (previousWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = previousWindow;
    }
  }

  assert.match(
    homePageSource,
    /Promise\.all\(\[\s*getInitialLiveState\(\),\s*getInitialRecentWins\(\),?\s*\]\)/,
    "homepage SSR must load independent live-state and recent-wins bootstrap data concurrently",
  );
  assert.match(rootPageSource, /import \{ LorePage \} from "\.\/LorePage";[\s\S]*return <LorePage \/>;/, "root route must render the shared homepage SSR entrypoint");
  assert.match(
    homePageSource,
    /MAX_TIMER_DELAY_MS = 2_147_483_647[\s\S]*function withTimeout<T>\(promise: Promise<T>, timeoutMs: number\)[\s\S]*Number\.isSafeInteger\(timeoutMs\)[\s\S]*timeoutMs <= 0[\s\S]*timeoutMs > MAX_TIMER_DELAY_MS[\s\S]*return Promise\.resolve\(null\)/,
    "homepage SSR timeout helper must fail closed on fractional, unsafe, or oversized timer delays",
  );
  const presentation = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/test-public-copy-presentation.tsx"], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: { ...process.env },
  });
  assert.equal(presentation.error, undefined, `public-copy presentation fixture failed to launch: ${presentation.error?.message ?? "unknown error"}`);
  assert.equal(presentation.signal, null, `public-copy presentation fixture was terminated by ${presentation.signal ?? "an unknown signal"}`);
  assert.equal(presentation.status, 0, `public-copy presentation fixture failed:\n${presentation.stderr || presentation.stdout}`);

  assert.match(allTutorialMarkup, /Coldest 5[\s\S]*Repeat Last[\s\S]*Demo Mode/, "3-step tutorial must cover Coldest 5, Repeat Last, and Demo Mode");
  assert.equal(firstVisitTutorial.TUTORIAL_STEPS.length, 3, "tutorial must stay condensed to 3 Hub-focused interactive steps");
  assert.ok(firstVisitTutorial.TUTORIAL_STEPS.every((step) => step.tab === "hub"), "every condensed tutorial step must target the hub tab");
}
