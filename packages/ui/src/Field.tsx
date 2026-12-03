import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { cn } from "./cn";

const control =
  "h-11 w-full rounded-sm border border-rule bg-paper-raised px-3 text-ink placeholder:text-ink-3 " +
  "focus:border-ink focus:outline-2 focus:outline-signal focus:outline-offset-2 aria-[invalid=true]:border-negative";

export function Field({ label, helper, error, children, className }: { label: string; helper?: ReactNode; error?: string | null; children: (id: string, describedBy: string | undefined) => ReactNode; className?: string }) {
  const id = useId();
  const helpId = `${id}-help`;
  const errId = `${id}-err`;
  const describedBy = [helper ? helpId : null, error ? errId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <label htmlFor={id} className="t-label text-ink-2">
        {label}
      </label>
      {children(id, describedBy)}
      {helper ? (
        <p id={helpId} className="t-body-s text-ink-2">
          {helper}
        </p>
      ) : null}
      {error ? (
        <p id={errId} className="t-body-s text-negative" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(control, className)} {...rest} />;
}

export function Select({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn(control, "appearance-none", className)} {...rest} />;
}
