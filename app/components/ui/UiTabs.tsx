"use client";

import React, { useId, useRef } from "react";
import { cn } from "../../lib/cn";
import { uiTokens } from "./tokens";

export interface UiTabItem<T extends string = string> {
  id: T;
  label: React.ReactNode;
  dot?: boolean;
  pulseDot?: boolean;
  badge?: React.ReactNode;
  disabled?: boolean;
}

type UiTabsSize = "sm" | "md";
type UiTabsVariant = "violet" | "sky" | "parchment" | "stone";

const sizeClasses: Record<UiTabsSize, string> = {
  sm: "px-3 py-1.5 text-[13px]",
  md: "px-3.5 py-2 text-sm",
};

const activeVariantClasses: Record<UiTabsVariant, string> = {
  violet:
    "border-purple-400/55 bg-[#292038] text-[#f3ece1] font-bold",
  sky:
    "border-cyan-400/55 bg-[#182f3a] text-cyan-50 font-bold",
  parchment:
    "border-[#5b3a22] bg-[#dfcaa2] text-[#1e1610] font-bold shadow-[inset_0_1px_0_rgba(255,248,225,0.6),0_-3px_8px_rgba(0,0,0,0.35)]",
  stone:
    "border-[#5a6c87]/70 bg-[#232a39] text-[#fff8ec] font-bold shadow-[inset_0_2px_0_rgba(56,232,255,0.65),0_-4px_10px_rgba(0,0,0,0.45)]",
};

const inactiveVariantClasses: Record<UiTabsVariant, string> = {
  violet:
    "border-transparent bg-transparent text-[#cbbda9] hover:bg-[#f3ece1]/6 hover:text-[#f3ece1]",
  sky:
    "border-transparent bg-transparent text-[#cbbda9] hover:bg-[#f3ece1]/6 hover:text-[#f3ece1]",
  parchment:
    "border-[#23140c] bg-[#362216] text-[#d9c7aa] shadow-[inset_0_1px_0_rgba(255,220,175,0.12)] hover:bg-[#492e1e] hover:text-[#fff5e2]",
  stone:
    "border-[#272e3d] bg-[#141822]/95 text-[#9ca7bb] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] hover:bg-[#1c2230] hover:text-[#f3ece1]",
};

const containerVariantClasses: Record<UiTabsVariant, string> = {
  violet: "border-[#f3ece1]/14 bg-[#141218]",
  sky: "border-[#f3ece1]/14 bg-[#141218]",
  parchment: "border-[#1e1610]/25 bg-[#1e1610]/10",
  stone: "border-transparent bg-transparent",
};

const badgeActiveVariantClasses: Record<UiTabsVariant, string> = {
  violet: "bg-purple-400/20 text-purple-100",
  sky: "bg-cyan-400/20 text-cyan-100",
  parchment: "bg-[#1e1610]/15 text-[#1e1610]",
  stone: "bg-cyan-400/20 text-cyan-100",
};

export interface UiTabsProps<T extends string = string> {
  items: readonly UiTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: UiTabsSize;
  variant?: UiTabsVariant;
  fullWidth?: boolean;
  scrollable?: boolean;
  className?: string;
  idPrefix?: string;
  sharedPanelId?: string;
  "aria-label"?: string;
}

export function getUiTabId(idPrefix: string, itemId: string): string {
  return `${idPrefix}-tab-${itemId}`;
}

export function getUiTabPanelId(idPrefix: string, itemId: string): string {
  return `${idPrefix}-panel-${itemId}`;
}

export function UiTabs<T extends string = string>({
  items,
  value,
  onChange,
  size = "sm",
  variant = "violet",
  fullWidth = false,
  scrollable = false,
  className,
  idPrefix,
  sharedPanelId,
  "aria-label": ariaLabel = "Sections",
}: UiTabsProps<T>) {
  const generatedId = useId();
  const resolvedPrefix = idPrefix ?? generatedId;
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    const enabledIndices = items
      .map((item, idx) => (item.disabled ? -1 : idx))
      .filter((idx) => idx !== -1);
    if (enabledIndices.length === 0) return;

    const currentPos = enabledIndices.indexOf(currentIndex);
    let targetIndex: number | undefined;

    if (event.key === "ArrowRight") {
      targetIndex = enabledIndices[(currentPos + 1) % enabledIndices.length];
    } else if (event.key === "ArrowLeft") {
      targetIndex = enabledIndices[(currentPos - 1 + enabledIndices.length) % enabledIndices.length];
    } else if (event.key === "Home") {
      targetIndex = enabledIndices[0];
    } else if (event.key === "End") {
      targetIndex = enabledIndices[enabledIndices.length - 1];
    } else {
      return;
    }

    event.preventDefault();
    const targetItem = items[targetIndex];
    if (!targetItem) return;
    tabRefs.current[targetIndex]?.focus();
    if (targetItem.id !== value) {
      onChange(targetItem.id);
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center gap-1 border p-1",
        containerVariantClasses[variant],
        uiTokens.radius.md,
        fullWidth && "flex w-full",
        scrollable && "flex max-w-full overflow-x-auto flex-nowrap no-scrollbar",
        className,
      )}
    >
      {items.map((item, index) => {
        const isActive = item.id === value;
        const controlsId = sharedPanelId ?? (idPrefix ? getUiTabPanelId(idPrefix, item.id) : undefined);
        return (
          <button
            key={item.id}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            id={getUiTabId(resolvedPrefix, item.id)}
            type="button"
            role="tab"
            aria-selected={isActive}
            aria-controls={controlsId}
            tabIndex={isActive ? 0 : -1}
            disabled={item.disabled}
            onClick={() => {
              if (!item.disabled && item.id !== value) {
                onChange(item.id);
              }
            }}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={cn(
              "lore-display inline-flex items-center justify-center gap-1.5 border font-semibold transition-colors duration-150 select-none touch-manipulation",
              uiTokens.radius.sm,
              uiTokens.focusRing,
              sizeClasses[size],
              fullWidth && "flex-1",
              scrollable && "shrink-0 whitespace-nowrap min-h-11 sm:min-h-0",
              isActive
                ? activeVariantClasses[variant]
                : inactiveVariantClasses[variant],
              item.disabled && "cursor-not-allowed opacity-50",
            )}
          >
            {item.dot && (
              <span
                aria-hidden="true"
                className={cn(
                  "h-1.5 w-1.5 shrink-0 rounded-full",
                  variant === "sky" ? "bg-sky-400" : "bg-violet-400",
                  item.pulseDot && "animate-synced-pulse",
                )}
              />
            )}
            <span className="truncate">{item.label}</span>
            {item.badge !== undefined && item.badge !== null && (
              <span
                className={cn(
                  "lore-nums rounded px-1.5 py-0.5 text-xs font-bold leading-none",
                  isActive ? badgeActiveVariantClasses[variant] : "bg-[#f3ece1]/10 text-[#d8cbb8]",
                )}
              >
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
