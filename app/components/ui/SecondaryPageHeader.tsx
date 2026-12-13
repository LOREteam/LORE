import React from "react";
import { cn } from "../../lib/cn";

export interface SecondaryPageHeaderProps {
  title: string;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}

export function SecondaryPageHeader({
  title,
  subtitle,
  badge,
  actions,
  className,
  children,
}: SecondaryPageHeaderProps) {
  return (
    <header
      className={cn(
        "rounded-xl border border-[#8c6b4d]/45 bg-linear-to-b from-[#22242c]/96 to-[#171920]/96 px-4 py-3.5 sm:px-5 shadow-[inset_0_1px_0_rgba(255,234,202,0.14),0_12px_26px_rgba(0,0,0,0.52)]",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="lore-display lore-stone-text text-xl font-bold tracking-[-0.02em] text-[#f3ece1] sm:text-2xl">
              {title}
            </h1>
            {badge}
          </div>
          {subtitle && (
            <p className="mt-1 max-w-[65ch] text-[13px] leading-relaxed text-[#cbbda9]">
              {subtitle}
            </p>
          )}
        </div>
        {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </header>
  );
}

export interface SubPanelHeaderProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export function SubPanelHeader({
  title,
  subtitle,
  actions,
  className,
}: SubPanelHeaderProps) {
  return (
    <div className={cn("mb-3 flex flex-wrap items-start justify-between gap-2.5", className)}>
      <div className="min-w-0">
        <h2 className="lore-display text-[15px] font-bold tracking-[0.01em] text-[#f3ece1]">
          {title}
        </h2>
        {subtitle && (
          <p className="mt-0.5 max-w-[65ch] text-[13px] leading-relaxed text-[#b4a390]">
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
