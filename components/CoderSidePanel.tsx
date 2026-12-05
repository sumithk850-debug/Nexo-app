"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown, PanelBottomClose } from "lucide-react";

/**
 * Container for the code / project workspace in Coder mode.
 *
 * On a phone it sits under the chat as a bottom sheet with a real height (so the code inside can
 * scroll instead of being clipped) and a 44px bar that collapses it, leaving the chat and the input
 * usable. From the xl breakpoint it becomes the familiar half-width side panel.
 */
export function CoderSidePanel({ children, title = "Code workspace" }: { children: ReactNode; title?: string }) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div className="flex w-full shrink-0 animate-fade-up flex-col overflow-hidden border-t border-edge bg-void/50 xl:h-auto xl:max-h-none xl:w-1/2 xl:animate-fade-left xl:border-l xl:border-t-0">
      <button
        type="button"
        onClick={() => setCollapsed((value) => !value)}
        aria-expanded={!collapsed}
        className="flex min-h-[44px] w-full shrink-0 items-center justify-between gap-2 border-b border-edge bg-panel-raised/60 px-4 text-left text-sm font-medium text-ink xl:hidden"
      >
        <span className="inline-flex items-center gap-2"><PanelBottomClose className="h-4 w-4 text-cyan" />{title}</span>
        <span className="inline-flex items-center gap-1 text-xs text-ink-muted">{collapsed ? "Show" : "Hide"}<ChevronDown className={`h-4 w-4 transition ${collapsed ? "" : "rotate-180"}`} /></span>
      </button>
      <div className={`${collapsed ? "hidden xl:block" : "block"} h-[42dvh] min-h-0 p-3 xl:h-full xl:p-4`}>
        {children}
      </div>
    </div>
  );
}
