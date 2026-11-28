"use client";

import React, { useCallback, useEffect, useId, useMemo, useState } from "react";
import type { TabId } from "../lib/types";
import { useDialogFocusTrap } from "../hooks/useDialogFocusTrap";
import { UiButton } from "./ui/UiButton";
import { UiPanel } from "./ui/UiPanel";

export const FIRST_VISIT_TUTORIAL_KEY = "lore:first-visit-tutorial:v1";

export function readTutorialDismissed(): boolean {
  if (typeof window === "undefined") return false;
  const dismissed = window.localStorage.getItem(FIRST_VISIT_TUTORIAL_KEY);
  if (dismissed === null) return false;
  if (dismissed === "1") return true;
  if (dismissed === "true") {
    window.localStorage.setItem(FIRST_VISIT_TUTORIAL_KEY, "1");
    return true;
  }
  window.localStorage.removeItem(FIRST_VISIT_TUTORIAL_KEY);
  return false;
}

export type TutorialStep = {
  eyebrow: string;
  title: string;
  body: string;
  bullets: string[];
  tab?: TabId;
};

export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    eyebrow: "Step 1 · Mining Grid",
    title: "Pick tiles, check live multipliers, or try Demo Mode",
    body: "Select any tile on the 5×5 grid before the epoch countdown ends. Live payout multipliers and heatmap intensity update on every tile, and Demo Mode lets you test rounds risk-free.",
    bullets: [
      "Use Coldest 5 to pick the lightest pools or Repeat Last to restore your previous manual selection.",
      "Toggle Demo Mode right on the Hub or in Wallet Settings to practice with virtual LINEA before playing live.",
      "Auto-Miner automates multiple consecutive rounds once your Bet Size, Targets, and Cycles are set.",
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
  initialVisible?: boolean;
  initialStepIndex?: number;
}

export function FirstVisitTutorial({
  activeTab,
  onTabChange,
  initialVisible = false,
  initialStepIndex = 0,
}: FirstVisitTutorialProps) {
  const [visible, setVisible] = useState(initialVisible);
  const [stepIndex, setStepIndex] = useState(() =>
    Math.min(Math.max(0, initialStepIndex), TUTORIAL_STEPS.length - 1),
  );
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
      if (!readTutorialDismissed()) {
        setVisible(true);
      }
    } catch {
      setVisible(true);
    }
  }, []);

  useEffect(() => {
    const handleReopen = () => {
      setStepIndex(0);
      setVisible(true);
    };
    window.addEventListener("lore:open-tutorial", handleReopen);
    return () => window.removeEventListener("lore:open-tutorial", handleReopen);
  }, []);

  const currentStep = TUTORIAL_STEPS[stepIndex];
  const isFirstStep = stepIndex === 0;
  const isLastStep = stepIndex === TUTORIAL_STEPS.length - 1;

  useEffect(() => {
    if (!visible) return;
    if (!currentStep?.tab) return;
    if (activeTab === currentStep.tab) return;
    onTabChange(currentStep.tab);
  }, [activeTab, currentStep, onTabChange, visible]);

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
    setVisible(false);
    try {
      window.localStorage.setItem(FIRST_VISIT_TUTORIAL_KEY, "1");
    } catch {
      // ignore private mode / quota errors
    }
  }, []);
  const dialogRef = useDialogFocusTrap<HTMLDivElement>(visible, dismiss);

  if (!visible) return null;

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-[260] flex items-end justify-center bg-black/70 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-sm md:items-center md:p-6"
    >
      <UiPanel
        tone="default"
        padding="md"
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden border-violet-400/20 bg-[#090914]/96 shadow-[0_24px_80px_rgba(2,6,23,0.6)] md:max-h-[min(42rem,calc(100dvh-3rem))]"
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${stepTitleId} ${descriptionId}`}
      >
        <h2 id={titleId} className="sr-only">First visit tutorial</h2>
        <div className="mb-4 flex shrink-0 items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.24em] text-violet-300/80">
              {currentStep.eyebrow}
            </div>
            <h3 id={stepTitleId} className="text-xl font-black text-white md:text-2xl">{currentStep.title}</h3>
            <p id={descriptionId} className="mt-2 max-w-xl text-sm leading-relaxed text-slate-300 md:text-[15px]">
              {currentStep.body}
            </p>
          </div>

          <UiButton variant="ghost" size="xs" uppercase onClick={dismiss} className="min-h-11 shrink-0">
            Skip
          </UiButton>
        </div>

        <div className="mb-4 shrink-0">
          <div className="mb-2 flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.22em] text-slate-400">
            <span>Step {stepIndex + 1} / {TUTORIAL_STEPS.length}</span>
            <span>{activeTab}</span>
          </div>
          <div
            role="progressbar"
            aria-label="Tutorial progress"
            aria-valuemin={1}
            aria-valuemax={TUTORIAL_STEPS.length}
            aria-valuenow={stepIndex + 1}
            className="h-2 overflow-hidden rounded-full bg-white/6"
          >
            <div
              className="h-full rounded-full bg-linear-to-r from-violet-500 via-fuchsia-500 to-sky-400 transition-[width] duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
          <div className="grid gap-3 md:grid-cols-2">
            {currentStep.bullets.map((bullet) => (
              <div
                key={bullet}
                className="rounded-2xl border border-white/6 bg-white/2 px-3 py-3 text-sm leading-relaxed text-slate-300"
              >
                {bullet}
              </div>
            ))}
          </div>
        </div>

        <div className="mt-5 flex shrink-0 items-center justify-between gap-3">
          <UiButton
            variant="ghost"
            size="sm"
            uppercase
            onClick={() => setStepIndex((current) => Math.max(0, current - 1))}
            disabled={isFirstStep}
            className="min-h-11"
          >
            Back
          </UiButton>

          <div className="flex items-center gap-2">
            {currentStep.tab && activeTab !== currentStep.tab && (
              <UiButton
                variant="secondary"
                size="sm"
                uppercase
                onClick={() => onTabChange(currentStep.tab as TabId)}
                className="min-h-11"
              >
                Open {currentStep.tab}
              </UiButton>
            )}

            <UiButton
              variant={isLastStep ? "success" : "primary"}
              size="sm"
              uppercase
              className="min-h-11"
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
  );
}
