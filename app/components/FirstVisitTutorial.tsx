"use client";

import React, { useCallback, useEffect, useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { TabId } from "../lib/types";
import { DEMO_REOPEN_TUTORIAL_EVENT, useDemoMode } from "../hooks/useDemoMode";
import { useDialogFocusTrap } from "../hooks/useDialogFocusTrap";
import { UiButton } from "./ui/UiButton";
import { UiPanel } from "./ui/UiPanel";
import { uiTokens } from "./ui/tokens";

export const FIRST_VISIT_TUTORIAL_KEY = "lore:first-visit-tutorial:v1";
let tutorialDismissedInMemory = false;

export function readTutorialDismissed(): boolean {
  if (tutorialDismissedInMemory) return true;
  if (typeof window === "undefined") return false;
  try {
    const dismissed = window.localStorage.getItem(FIRST_VISIT_TUTORIAL_KEY);
    if (dismissed === null) return false;
    if (dismissed === "1") return true;
    if (dismissed === "true") {
      window.localStorage.setItem(FIRST_VISIT_TUTORIAL_KEY, "1");
      return true;
    }
    window.localStorage.removeItem(FIRST_VISIT_TUTORIAL_KEY);
    return false;
  } catch {
    return tutorialDismissedInMemory;
  }
}

export type TutorialStep = {
  eyebrow: string;
  title: string;
  body: string;
  bullets: string[];
  tab?: TabId;
};

const TUTORIAL_TAB_LABELS: Partial<Record<TabId, string>> = {
  hub: "Hub",
  analytics: "Analytics",
  leaderboards: "Leaderboards",
  rewards: "Rewards",
  faq: "FAQ",
  whitepaper: "White Paper",
};

export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    eyebrow: "Step 1 · How LORE Works",
    title: "Pick 1–25 tiles, bet LINEA, and split 94% of the pool",
    body: "Choose 1–25 tiles on the 5×5 grid before the block countdown ends and stake LINEA (with a tiny amount of Linea L2 ETH for gas). One winning tile splits 94% of the round pool plus jackpots, and adjacent tiles earn Near-Miss shares.",
    bullets: [
      "Use Coldest 5 to pick the lightest pools or Repeat Last to restore your previous manual selection.",
      "Toggle Demo Mode right on the Hub or in Wallet Settings to practice with 1,000 virtual LINEA before playing live.",
      "Automate multi-round play with Auto-Miner (keeps funds in your wallet while the tab stays open) or Batch (1 on-chain tx, ~77% less gas, runs offline with Solo Guard).",
    ],
    tab: "hub",
  },
  {
    eyebrow: "Step 2 · Wallet & Access",
    title: "Connect your wallet and open Wallet Settings",
    body: "Wallet Settings from the header wallet card is your control center for funding, transfers, Demo Mode, sound toggles, and key backups.",
    bullets: [
      "After email sign-in, Privy normally creates the embedded wallet. If it is not ready, create it in Wallet Settings; then copy its address, export a private-key backup, and fund it with ETH or LINEA. Sign in with the same enabled method to restore normal access while it remains available; keep the backup as an independent recovery route.",
      "Use Transfer to withdraw ETH or LINEA and General for Demo Mode, sound filters, and animation settings.",
      "Hot Tiles, live chat, and the header countdown stay accessible without leaving the Hub grid.",
    ],
    tab: "hub",
  },
  {
    eyebrow: "Step 3 · Rewards & Meta",
    title: "Claim winning, Near-Miss, and Season XP rewards",
    body: "When a round resolves on a winning tile, results appear in the live ticker, Recent Wins, Analytics, and Rewards for one-click claiming or compounding.",
    bullets: [
      "The Rewards panel tracks claimable epoch payouts plus Near-Miss shares for orthogonally adjacent tiles and Weekly Season XP Merkle drops.",
      "Analytics records your deposit history and unlocks achievement badges you can show in chat.",
      "White Paper and FAQ in the sidebar document payout splits, Jackpots, gas, approvals, and wallet recovery.",
    ],
    tab: "hub",
  },
];

interface FirstVisitTutorialProps {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  onTryDemo?: () => void;
  initialVisible?: boolean;
  initialStepIndex?: number;
}

export function FirstVisitTutorial({
  activeTab,
  onTabChange,
  onTryDemo,
  initialVisible = false,
  initialStepIndex = 0,
}: FirstVisitTutorialProps) {
  const [visible, setVisible] = useState(initialVisible);
  const [stepIndex, setStepIndex] = useState(() =>
    Math.min(Math.max(0, initialStepIndex), TUTORIAL_STEPS.length - 1),
  );
  const { demoState, setDemoEnabled } = useDemoMode();
  const titleId = useId();
  const stepTitleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    try {
      const automationBrowser =
        typeof navigator !== "undefined"
        && (navigator.webdriver || /Headless/i.test(navigator.userAgent));
      if (automationBrowser) {
        window.localStorage.setItem(FIRST_VISIT_TUTORIAL_KEY, "1");
        setVisible(false);
        return;
      }
      if (typeof document !== "undefined" && document.documentElement.dataset.backupGateOpen === "true") {
        setVisible(false);
        return;
      }
      if (activeTab === "hub" && !readTutorialDismissed()) {
        setVisible(true);
      }
    } catch {
      if (activeTab === "hub" && !tutorialDismissedInMemory) {
        setVisible(true);
      }
    }
  }, [activeTab]);

  useEffect(() => {
    const handleReopen = () => {
      setStepIndex(0);
      setVisible(true);
    };
    window.addEventListener(DEMO_REOPEN_TUTORIAL_EVENT, handleReopen);
    return () => window.removeEventListener(DEMO_REOPEN_TUTORIAL_EVENT, handleReopen);
  }, []);

  const currentStep = TUTORIAL_STEPS[stepIndex];
  const isFirstStep = stepIndex === 0;
  const isLastStep = stepIndex === TUTORIAL_STEPS.length - 1;

  useEffect(() => {
    if (!visible) return;
    document.documentElement.dataset.tutorialOpen = "true";
    return () => {
      delete document.documentElement.dataset.tutorialOpen;
    };
  }, [visible]);

  const progressPct = useMemo(
    () => ((stepIndex + 1) / TUTORIAL_STEPS.length) * 100,
    [stepIndex],
  );

  const dismiss = useCallback(() => {
    tutorialDismissedInMemory = true;
    setVisible(false);
    try {
      window.localStorage.setItem(FIRST_VISIT_TUTORIAL_KEY, "1");
    } catch {
      // ignore private mode / quota errors
    }
  }, []);

  const handleTryDemo = useCallback(() => {
    if (onTryDemo) {
      onTryDemo();
    } else {
      setDemoEnabled(true);
    }
    if (activeTab !== "hub") {
      onTabChange("hub");
    }
    dismiss();
  }, [activeTab, dismiss, onTabChange, onTryDemo, setDemoEnabled]);

  const dialogRef = useDialogFocusTrap<HTMLDivElement>(
    visible,
    dismiss,
    "[data-testid='tutorial-next-step']",
  );

  if (!visible) return null;

  const modalNode = (
    <div className="fixed inset-0 z-[290] flex items-end justify-center px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] md:items-center md:p-6">
      <div
        className="absolute inset-0 bg-[#09070d]/84"
        onClick={dismiss}
        aria-hidden="true"
      />
      <div
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${stepTitleId} ${descriptionId}`}
        className={`relative z-10 flex max-h-[calc(100dvh-1.5rem)] w-full max-w-3xl flex-col overflow-hidden md:max-h-[min(42rem,calc(100dvh-3rem))] ${uiTokens.radius.md}`}
      >
        <UiPanel
          tone="default"
          padding="md"
          className="flex min-h-0 flex-1 flex-col overflow-hidden border-[#8c6b4d]/45 bg-linear-to-b from-[#221b24] to-[#17131c] shadow-[inset_0_1px_0_rgba(255,232,198,0.12),0_24px_80px_rgba(4,2,6,0.82)]"
        >
          <h2 id={titleId} className="sr-only">First visit tutorial</h2>
          <div className="mb-4 flex shrink-0 items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="mb-1.5 inline-flex items-center rounded-md border border-[#8c6b4d]/42 bg-[#2a2026] px-2.5 py-0.5 text-xs font-semibold text-amber-200">
                {currentStep.eyebrow}
              </div>
              <h3 id={stepTitleId} className="lore-display text-xl font-bold tracking-[-0.01em] text-[#f3ece1] md:text-2xl">
                {currentStep.title}
              </h3>
              <p id={descriptionId} className="mt-2 max-w-[65ch] text-sm leading-relaxed text-[#dfd4c3] md:text-[15px]">
                {currentStep.body}
              </p>
            </div>

            <UiButton variant="ghost" size="sm" onClick={dismiss} className="min-h-11 min-w-11 shrink-0 px-3.5">
              Skip
            </UiButton>
          </div>

          <div className="mb-4 shrink-0">
            <div className="lore-nums mb-2 flex items-center justify-between text-xs font-semibold text-[#cbbda9]">
              <span>Step {stepIndex + 1} / {TUTORIAL_STEPS.length}</span>
            </div>
            <div
              role="progressbar"
              aria-label="Tutorial progress"
              aria-valuemin={1}
              aria-valuemax={TUTORIAL_STEPS.length}
              aria-valuenow={stepIndex + 1}
              className="h-2 overflow-hidden rounded-full border border-[#8c6b4d]/32 bg-[#141018]"
            >
              <div
                className="h-full w-full origin-left rounded-full bg-linear-to-r from-[#9c7348] via-amber-400 to-amber-200 transition-transform duration-300 ease-out"
                style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressPct / 100))})` }}
              />
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
            <div className="grid gap-3 md:grid-cols-3">
              {currentStep.bullets.map((bullet) => (
                <div
                  key={bullet}
                  className="rounded-xl border border-[#8c6b4d]/38 bg-[#18141d]/95 px-3.5 py-3 text-sm leading-relaxed text-[#dfd4c3] shadow-[inset_0_1px_0_rgba(255,232,198,0.06)]"
                >
                  {bullet}
                </div>
              ))}
            </div>
          </div>

          <div className="mt-5 flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-t border-[#8c6b4d]/24 pt-4">
            <UiButton
              variant="ghost"
              size="sm"
              onClick={() => setStepIndex((current) => Math.max(0, current - 1))}
              disabled={isFirstStep}
              className="min-h-11 min-w-11 px-3.5"
            >
              Back
            </UiButton>

            <div className="flex flex-wrap items-center gap-2">
              <UiButton
                variant="warning"
                size="sm"
                data-testid="tutorial-try-demo"
                onClick={handleTryDemo}
                className="min-h-11 min-w-11 px-3.5"
              >
                {demoState.enabled && !onTryDemo ? "Play Demo" : "Try Demo"}
              </UiButton>

              {currentStep.tab && activeTab !== currentStep.tab && (
                <UiButton
                  variant="secondary"
                  size="sm"
                  onClick={() => onTabChange(currentStep.tab as TabId)}
                  className="min-h-11 min-w-11 px-3.5"
                >
                  Open {TUTORIAL_TAB_LABELS[currentStep.tab] ?? currentStep.tab}
                </UiButton>
              )}

              <UiButton
                data-testid="tutorial-next-step"
                variant={isLastStep ? "success" : "primary"}
                size="sm"
                className="min-h-11 min-w-11 px-5"
                onClick={() => {
                  if (isLastStep) {
                    dismiss();
                    return;
                  }
                  setStepIndex((current) => Math.min(TUTORIAL_STEPS.length - 1, current + 1));
                }}
              >
                {isLastStep ? "Finish" : "Next"}
              </UiButton>
            </div>
          </div>
        </UiPanel>
      </div>
    </div>
  );

  if (typeof document !== "undefined" && typeof HTMLElement !== "undefined" && document.body instanceof HTMLElement) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
}
