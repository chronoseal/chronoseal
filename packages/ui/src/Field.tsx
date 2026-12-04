import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { cn } from "./cn";

const control =
  "h-10 w-full rounded-md border border-rule-strong bg-paper-raised px-3 text-[15px] text-ink shadow-1 placeholder:text-ink-3 " +
  "transition-[border-color,box-shadow] duration-[120ms] focus:border-signal focus:outline-none focus:ring-4 focus:ring-signal/15 aria-[invalid=true]:border-negative";

export function Field({ label, helper, error, children, className }: { label: string; helper?: ReactNode; error?: string | null; children: (id: string, describedBy: string | undefined) => ReactNode; className?: string }) {
  const id = useId();
  const helpId = `${id}-help`;
  const errId = `${id}-err`;
  const describedBy = [helper ? helpId : null, error ? errId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <label htmlFor={id} className="t-label text-ink">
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
  return (
    <select
      className={cn(
        control,
        "appearance-none bg-[length:16px] bg-[right_10px_center] bg-no-repeat pr-9",
        "bg-[url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%23848ca0' stroke-width='1.5'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E\")]",
        className,
      )}
      {...rest}
    />
  );
}
