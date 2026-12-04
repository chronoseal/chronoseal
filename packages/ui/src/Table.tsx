import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { cn } from "./cn";

/**
 * A table on its own panel. Below 768px each row stacks into label/value pairs: cells carry
 * `label` so the stacked view knows what to print.
 */
export function Table({ className, children, caption }: { className?: string; children: ReactNode; caption?: string }) {
  return (
    <div className={cn("panel w-full overflow-x-auto", className)}>
      <table className="cs-table w-full border-collapse text-left">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        {children}
      </table>
    </div>
  );
}

export function THead({ children }: { children: ReactNode }) {
  return <thead className="bg-paper-sunken/60 max-md:hidden">{children}</thead>;
}

export function TH({ numeric, className, ...rest }: ThHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }) {
  return <th scope="col" className={cn("h-10 border-b border-rule px-4 text-[12.5px] font-medium text-ink-2 first:pl-5 last:pr-5", numeric && "text-right", className)} {...rest} />;
}

export function TR({ className, interactive, ...rest }: HTMLAttributes<HTMLTableRowElement> & { interactive?: boolean }) {
  return <tr className={cn("border-b border-rule last:border-0 max-md:block max-md:px-4 max-md:py-3", interactive && "transition-colors hover:bg-hover", className)} {...rest} />;
}

export function TD({ numeric, label, className, ...rest }: TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean; label?: string }) {
  return (
    <td
      data-label={label}
      className={cn(
        "h-14 px-4 align-middle first:pl-5 last:pr-5 max-md:flex max-md:h-auto max-md:justify-between max-md:gap-4 max-md:px-0 max-md:py-1",
        "max-md:before:text-[12.5px] max-md:before:text-ink-3 max-md:before:content-[attr(data-label)]",
        numeric && "t-data text-right",
        className,
      )}
      {...rest}
    />
  );
}
