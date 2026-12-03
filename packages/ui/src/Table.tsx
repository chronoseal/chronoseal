import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { cn } from "./cn";

/**
 * Full-bleed hairline table. Below 768px each row stacks into label/value pairs: cells carry
 * `label` so the stacked view knows what to print.
 */
export function Table({ className, children, caption }: { className?: string; children: ReactNode; caption?: string }) {
  return (
    <div className={cn("w-full overflow-x-auto", className)}>
      <table className="cs-table w-full border-collapse text-left">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        {children}
      </table>
    </div>
  );
}

export function THead({ children }: { children: ReactNode }) {
  return <thead className="bg-paper-raised max-md:hidden">{children}</thead>;
}

export function TH({ numeric, className, ...rest }: ThHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }) {
  return <th scope="col" className={cn("t-label h-11 border-b border-rule-strong px-3 font-medium text-ink-2", numeric && "text-right", className)} {...rest} />;
}

export function TR({ className, interactive, ...rest }: HTMLAttributes<HTMLTableRowElement> & { interactive?: boolean }) {
  return <tr className={cn("border-b border-rule max-md:block max-md:py-3", interactive && "cursor-pointer hover:bg-hover", className)} {...rest} />;
}

export function TD({ numeric, label, className, ...rest }: TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean; label?: string }) {
  return (
    <td
      data-label={label}
      className={cn(
        "h-11 px-3 align-middle max-md:flex max-md:h-auto max-md:justify-between max-md:gap-4 max-md:py-1",
        "max-md:before:t-label max-md:before:text-ink-3 max-md:before:content-[attr(data-label)]",
        numeric && "t-data text-right",
        className,
      )}
      {...rest}
    />
  );
}
