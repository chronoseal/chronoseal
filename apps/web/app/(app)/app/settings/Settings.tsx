"use client";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Field, Input, RuledList, Skeleton, formatUtc } from "@chronoseal/ui";
import { apiAuth } from "@/lib/api";
import { useDeliveryKey } from "@/lib/delivery-key";
import { useSessions } from "@/lib/my";
import { useSession } from "@/lib/session";

type Theme = "paper" | "graphite";

/** Sets the theme on the page and in the cs_theme cookie the server reads. */
export function applyTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  document.cookie = `cs_theme=${t}; Max-Age=${365 * 86400}; Path=/; SameSite=Lax; Secure`;
}

function ThemeSetting() {
  const [theme, setTheme] = useState<Theme>("paper");
  useEffect(() => setTheme(document.documentElement.dataset.theme === "graphite" ? "graphite" : "paper"), []);
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="t-h4">Appearance</legend>
      <div className="flex gap-2" role="radiogroup" aria-label="Theme">
        {(["paper", "graphite"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={theme === t}
            onClick={() => {
              setTheme(t);
              applyTheme(t);
            }}
            className={`h-11 rounded-sm border px-4 t-body-s ${theme === t ? "border-ink bg-ink text-paper" : "border-rule hover:bg-hover"}`}
          >
            {t === "paper" ? "Paper (light)" : "Graphite (dark)"}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function DeliveryKeySetting() {
  const dk = useDeliveryKey();
  const [reveal, setReveal] = useState(false);
  const [paste, setPaste] = useState("");
  return (
    <section className="flex flex-col gap-4" aria-labelledby="dk-h">
      <h2 id="dk-h" className="t-h4">
        Delivery key
      </h2>
      <p className="t-body-s text-ink-2 measure">
        Opens the calls delivered to you. Made by signing a fixed message with your wallet, so signing again on any device gives the same key. Some smart
        wallets sign differently each time; if yours does, export the key and keep it safe.
      </p>
      {dk.secret ? (
        <>
          <RuledList items={[{ term: "Public key (onchain)", value: <span className="t-data-s break-all">{dk.publicKey}</span> }]} />
          <label className="flex items-center gap-3 t-body-s">
            <input type="checkbox" className="h-4 w-4 accent-[var(--ink)]" checked={dk.remembered} onChange={(e) => dk.setRemembered(e.target.checked)} />
            Remember on this device (stored in this browser; anyone using it can read your calls)
          </label>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setReveal((r) => !r)} aria-expanded={reveal}>
              {reveal ? "Hide secret" : "Show secret for an agent"}
            </Button>
            <Button variant="ghost" onClick={dk.forget}>
              Forget on this device
            </Button>
          </div>
          {reveal ? (
            <div className="flex flex-col gap-2 border border-caution p-4">
              <p className="t-body-s">
                Anyone with this can read every call sent to this key. Give it only to your own agent as <code className="t-code">CHRONOSEAL_DELIVERY_SECRET</code>.
              </p>
              <code className="t-data-s break-all select-all">{dk.secret}</code>
            </div>
          ) : null}
        </>
      ) : (
        <div className="flex flex-col gap-3">
          <Button className="self-start" onClick={() => void dk.derive()} disabled={dk.busy}>
            {dk.busy ? "Check your wallet…" : "Unlock with my wallet"}
          </Button>
          <Field label="Or use a secret from the command line">
            {(id) => (
              <div className="flex gap-2">
                <Input id={id} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="0x…" autoComplete="off" spellCheck={false} />
                <Button variant="secondary" onClick={() => dk.importSecret(paste)}>
                  Use
                </Button>
              </div>
            )}
          </Field>
        </div>
      )}
      {dk.error ? <p className="t-body-s text-negative" role="alert">{dk.error}</p> : null}
    </section>
  );
}

function SessionsSetting() {
  const q = useSessions();
  const qc = useQueryClient();
  const session = useSession();
  const [error, setError] = useState<string | null>(null);
  const revoke = async (id: string) => {
    setError(null);
    try {
      await apiAuth("DELETE", `/me/sessions/${id}`);
      await qc.invalidateQueries({ queryKey: ["my", "sessions"] });
    } catch {
      setError("Couldn't end that session. Try again.");
    }
  };
  return (
    <section className="flex flex-col gap-4" aria-labelledby="sess-h">
      <h2 id="sess-h" className="t-h4">
        Sessions
      </h2>
      {q.isPending ? (
        <Skeleton rows={2} />
      ) : (
        <ul className="flex flex-col">
          {(q.data?.data ?? []).map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 border-b border-rule py-3">
              <span className="t-body-s">{s.kind === "agent" ? "Agent token" : "Browser"}</span>
              <span className="t-data-s text-ink-3">
                since {formatUtc(s.createdAt)} · expires {formatUtc(s.expiresAt)}
              </span>
              {s.current ? (
                <span className="ml-auto t-label text-ink-2">This browser</span>
              ) : (
                <Button variant="ghost" className="ml-auto" onClick={() => void revoke(s.id)}>
                  End
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error ? <p className="t-body-s text-negative" role="alert">{error}</p> : null}
      <Button variant="secondary" className="self-start" onClick={() => void session.signOut()}>
        Sign out
      </Button>
    </section>
  );
}

export function Settings() {
  return (
    <div className="flex max-w-[720px] flex-col gap-12">
      <h1 className="t-h2">Settings</h1>
      <ThemeSetting />
      <DeliveryKeySetting />
      <SessionsSetting />
    </div>
  );
}
