"use client";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "./cn";

/** Dialog that becomes a bottom sheet below 768px. */
export function Dialog({ open, onOpenChange, title, description, children, trigger }: { open?: boolean; onOpenChange?: (o: boolean) => void; title: string; description?: string; children: ReactNode; trigger?: ReactNode }) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger> : null}
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-[#090d1a]/40 backdrop-blur-[2px]" />
        <DialogPrimitive.Content
          className={cn(
            "fixed z-50 flex max-h-[90vh] flex-col gap-4 overflow-y-auto border border-rule bg-paper-raised p-6 text-ink [box-shadow:var(--shadow-overlay)]",
            "max-md:inset-x-0 max-md:bottom-0 max-md:rounded-t-xl",
            "md:left-1/2 md:top-1/2 md:w-full md:max-w-[520px] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-xl",
          )}
        >
          <div aria-hidden className="mx-auto h-1 w-10 rounded-pill bg-rule md:hidden" />
          <div className="flex items-start justify-between gap-4">
            <DialogPrimitive.Title className="t-h3">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close aria-label="Close" className="-m-1 rounded-md p-1 text-ink-2 hover:bg-hover hover:text-ink">
              <X size={18} strokeWidth={1.5} />
            </DialogPrimitive.Close>
          </div>
          {description ? <DialogPrimitive.Description className="t-body-s text-ink-2">{description}</DialogPrimitive.Description> : null}
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function Tabs({ tabs, defaultValue, value, onValueChange, className }: { tabs: { value: string; label: string; content: ReactNode }[]; defaultValue?: string; value?: string; onValueChange?: (v: string) => void; className?: string }) {
  return (
    <TabsPrimitive.Root defaultValue={defaultValue ?? tabs[0]?.value} value={value} onValueChange={onValueChange} className={className}>
      <TabsPrimitive.List className="inline-flex max-w-full gap-1 overflow-x-auto rounded-md bg-paper-sunken p-1">
        {tabs.map((t) => (
          <TabsPrimitive.Trigger
            key={t.value}
            value={t.value}
            className="h-8 whitespace-nowrap rounded-sm px-3 t-label text-ink-2 transition-colors hover:text-ink data-[state=active]:bg-paper-raised data-[state=active]:text-ink data-[state=active]:shadow-1"
          >
            {t.label}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {tabs.map((t) => (
        <TabsPrimitive.Content key={t.value} value={t.value} className="pt-4">
          {t.content}
        </TabsPrimitive.Content>
      ))}
    </TabsPrimitive.Root>
  );
}

export function Tooltip({ content, children }: { content: ReactNode; children: ReactNode }) {
  return (
    <TooltipPrimitive.Provider delayDuration={200}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content sideOffset={6} className="z-50 max-w-xs rounded-md bg-ink px-3 py-2 t-body-s text-paper [box-shadow:var(--shadow-overlay)]">
            {content}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
