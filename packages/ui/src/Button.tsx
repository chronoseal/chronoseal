import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "./cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "signal";
export type ButtonSize = "md" | "lg";

const base =
  "inline-flex items-center justify-center gap-2 rounded-sm px-5 font-sans text-[15px] font-semibold leading-none whitespace-nowrap " +
  "transition-colors duration-[120ms] ease-[cubic-bezier(.2,0,0,1)] disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:cursor-not-allowed aria-disabled:opacity-40";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-ink text-paper hover:bg-black [[data-theme=graphite]_&]:hover:bg-white",
  secondary: "border border-ink text-ink hover:bg-hover",
  ghost: "text-ink underline-offset-4 hover:underline px-0",
  signal: "bg-signal text-paper hover:bg-signal-ink",
};

/** Class names for anything that should look like a button (links included). */
export function buttonClass(variant: ButtonVariant = "primary", size: ButtonSize = "md", extra?: string): string {
  return cn(base, size === "lg" ? "h-[52px]" : "h-11", variants[variant], extra);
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
