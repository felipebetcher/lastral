// The small parts the screens share: a dialog, a "more" menu, a status pill, a form's error line.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Icon, type IconName } from "./icons.tsx";
import type { Tone } from "./format.ts";

export function Dialog({ title, onClose, children, wide = false }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  useEscape(onClose);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog${wide ? " dialog-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="dialog-head">
          <h2>{title}</h2>
          <button className="k-pill k-pill-plain k-pill-small k-pill-round" onClick={onClose} aria-label="Fechar">
            <Icon name="close" size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** A dialog that asks one name: a new folder, a rename. */
export function AskName({ title, label, initial = "", action, onClose, onSubmit }: { title: string; label: string; initial?: string; action: string; onClose(): void; onSubmit(name: string): Promise<void> }) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(name.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label className="k-field">
          <span className="k-label">{label}</span>
          <span className="k-input">
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onFocus={(e) => {
                // A rename selects the name and leaves the extension alone.
                const dot = e.target.value.lastIndexOf(".");
                e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length);
              }}
            />
          </span>
        </label>
        {error && <p className="k-error">{error}</p>}
        <div className="form-actions">
          <button type="button" className="k-pill k-pill-plain" onClick={onClose}>
            Cancelar
          </button>
          <button className="k-pill k-pill-ink" disabled={busy || !name.trim()}>
            {action}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export type MenuItem = { label: string; icon?: IconName; danger?: boolean; onSelect(): void } | null | false;

export function More({ items, label = "Mais ações" }: { items: MenuItem[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  useEscape(() => setOpen(false), open);
  const shown = items.filter((i): i is Exclude<MenuItem, null | false> => !!i);
  if (shown.length === 0) return null;
  return (
    <div className="more" ref={ref}>
      <button
        className="k-pill k-pill-plain k-pill-small k-pill-round more-button"
        aria-label={label}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        <Icon name="more" size={16} />
      </button>
      {open && (
        <ul className="k-menu" role="menu">
          {shown.map((item) => (
            <li key={item.label}>
              <button
                role="menuitem"
                className={item.danger ? "danger" : ""}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                  item.onSelect();
                }}
              >
                {item.icon && <Icon name={item.icon} size={16} />}
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function StatusPill({ text, tone, pulse = false }: { text: string; tone: Tone; pulse?: boolean }) {
  return (
    <span className={`status-pill k-tone-${tone}`}>
      <span className={`k-dot${pulse ? " k-dot-pulse" : ""}`} />
      {text}
    </span>
  );
}

// Escape closes only what was opened last: a menu in a dialog over the viewer closes alone.
const escapes: { current: () => void }[] = [];
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") escapes[escapes.length - 1]?.current();
});

export function useEscape(fn: () => void, active = true) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    if (!active) return;
    escapes.push(latest);
    return () => {
      escapes.splice(escapes.lastIndexOf(latest), 1);
    };
  }, [active]);
}
