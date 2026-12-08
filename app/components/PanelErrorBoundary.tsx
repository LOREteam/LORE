"use client";

import React from "react";
import { cn } from "../lib/cn";
import { UiButton } from "./ui/UiButton";

export interface PanelErrorBoundaryProps {
  panelName: string;
  children: React.ReactNode;
  fallbackClassName?: string;
}

interface PanelErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class PanelErrorBoundary extends React.Component<
  PanelErrorBoundaryProps,
  PanelErrorBoundaryState
> {
  override state: PanelErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: unknown): PanelErrorBoundaryState {
    const message =
      error instanceof Error && error.message.trim()
        ? error.message.trim()
        : "Unexpected panel error";
    return {
      hasError: true,
      errorMessage: message,
    };
  }

  override componentDidCatch(error: unknown, errorInfo: React.ErrorInfo): void {
    console.error(`[PanelErrorBoundary:${this.props.panelName}]`, error, errorInfo.componentStack);
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, errorMessage: null });
  };

  override render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        data-testid={`panel-error-boundary-${this.props.panelName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
        className={cn(
          "flex flex-col items-start justify-between gap-3 rounded-2xl border border-red-400/38 bg-[#1b1418]/96 p-4 text-sm text-[#f3ece1] shadow-[inset_0_1px_0_rgba(255,232,198,0.08),0_12px_28px_rgba(0,0,0,0.58)]",
          this.props.fallbackClassName,
        )}
      >
        <div className="min-w-0 space-y-1">
          <p className="lore-display text-sm font-bold text-red-200">
            {this.props.panelName} encountered a display error
          </p>
          <p className="text-xs leading-relaxed text-[#dfd4c3]">
            Other LORE panels and wallet state remain safe. Retry rendering this panel below.
          </p>
          {this.state.errorMessage && (
            <p className="max-w-full truncate font-mono text-[11px] text-red-200/80">
              {this.state.errorMessage}
            </p>
          )}
        </div>
        <UiButton
          type="button"
          variant="secondary"
          size="sm"
          onClick={this.handleRetry}
          className="min-h-11 min-w-11 px-4 sm:min-h-9"
        >
          Retry {this.props.panelName}
        </UiButton>
      </div>
    );
  }
}
