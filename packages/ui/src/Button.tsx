import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "./cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "signal";
export type ButtonSize = "sm" | "md" | "lg";

const base =
  "inline-flex items-center justify-center gap-2 rounded-md px-4 font-sans text-[14.5px] font-medium leading-none tracking-[-0.01em] whitespace-nowrap no-underline " +
  "transition-[background-color,border-color,color,box-shadow] duration-[120ms] ease-[cubic-bezier(.2,0,0,1)] " +
  "disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:cursor-not-allowed aria-disabled:opacity-40";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-signal text-on-signal shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_1px_2px_rgba(20,26,43,0.2)] hover:bg-signal-ink",
  secondary: "border border-rule-strong bg-paper-raised text-ink shadow-1 hover:bg-hover",
  ghost: "text-ink-2 hover:bg-hover hover:text-ink",
  signal: "bg-ink text-paper hover:opacity-90",
};

/** Class names for anything that should look like a button (links included). */
export function buttonClass(variant: ButtonVariant = "primary", size: ButtonSize = "md", extra?: string): string {
  return cn(base, size === "lg" ? "h-12 px-5 text-[15.5px]" : size === "sm" ? "h-9 px-3.5 text-[14px]" : "h-10", variants[variant], extra);
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Why the button is disabled; shown as its tooltip. */
  disabledReason?: string;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", className, disabledReason, disabled, title, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled}
      title={disabled && disabledReason ? disabledReason : title}
      className={buttonClass(variant, size, className)}
      {...rest}
    />
  );
});
