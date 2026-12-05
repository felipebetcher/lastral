// The small parts the screens share: a dialog, a menu behind a button, a screen's head, the split
// that opens a pane beside a screen (resizable, its width remembered), the pane's head, the edge
// that resizes, and Escape handling.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Icon, type IconName } from "./icons.tsx";

export function Dialog({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  useEscape(onClose);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="dialog-head">
          <h2>{title}</h2>
          <button className="btn btn-sm btn-icon" onClick={onClose} aria-label="Fechar">
            <Icon name="close" size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** A dialog that asks one name: a new folder, a rename. */
export function AskName({ title, initial = "", action, onClose, onSubmit }: { title: string; initial?: string; action: string; onClose(): void; onSubmit(name: string): Promise<void> }) {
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
        <span className="input">
          <input
            autoFocus
            aria-label="Nome"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onFocus={(e) => {
              // A rename selects the name and leaves the extension alone.
              const dot = e.target.value.lastIndexOf(".");
              e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length);
            }}
          />
        </span>
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={busy || !name.trim()}>
            {action}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export type MenuItem = { label: string; icon?: IconName; danger?: boolean; onSelect(): void } | "separator" | null | false;

/** A button that opens a menu under it (above it near the bottom of the screen), aligned to its right edge. */
export function MenuButton({ items, label, icon = "more", text, className = "btn btn-sm btn-icon", align = "end" }: { items: MenuItem[]; label: string; icon?: IconName | null; text?: ReactNode; className?: string; align?: "start" | "end" }) {
  const [at, setAt] = useState<{ x: number; y: number; up: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    const close = (e: Event) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !button.current?.contains(t)) setAt(null);
    };
    document.addEventListener("mousedown", close);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("resize", close);
    };
  }, [at]);
  useEscape(() => setAt(null), at !== null);
  const shown = items.filter((i): i is Exclude<MenuItem, null | false> => !!i);
  if (!shown.some((i) => i !== "separator")) return null;
  return (
    <>
      <button
        ref={button}
        className={className}
        aria-label={text ? undefined : label}
        title={text ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => {
          e.stopPropagation();
          if (at) return setAt(null);
          const r = e.currentTarget.getBoundingClientRect();
          const up = r.bottom + 260 > window.innerHeight;
          setAt({ x: align === "end" ? r.right : r.left, y: up ? r.top - 4 : r.bottom + 4, up });
        }}
      >
        {icon && <Icon name={icon} size={16} />}
        {text}
      </button>
      {at && (
        <div
          ref={pop}
          className="pop"
          style={{ left: at.x, top: at.y, transform: `translate(${align === "end" ? "-100%" : "0"}, ${at.up ? "-100%" : "0"})` }}
          onClick={(e) => e.stopPropagation()}
        >
          <ul className="menu" role="menu">
            {shown.map((item, i) =>
              item === "separator" ? (
                <li key={`s${i}`} className="menu-sep" role="separator" />
              ) : (
                <li key={item.label}>
                  <button
                    role="menuitem"
                    className={`menu-item${item.danger ? " danger" : ""}`}
                    onClick={() => {
                      setAt(null);
                      item.onSelect();
                    }}
                  >
                    {item.icon && <Icon name={item.icon} size={16} />}
                    {item.label}
                  </button>
                </li>
              ),
            )}
          </ul>
        </div>
      )}
    </>
  );
}

export function Status({ text, tone, pulse = false }: { text: string; tone: "neutral" | "positive" | "warning" | "danger"; pulse?: boolean }) {
  return (
    <span className={`status tone-${tone}`}>
      <span className={`dot${pulse ? " dot-pulse" : ""}`} />
      {text}
    </span>
  );
}

/** The head of a screen: its title and its tools, a hairline under it, level with the pane's head. */
export function Topbar({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="topbar">
      <h1 className="topbar-title">{title}</h1>
      {children}
    </header>
  );
}

/**
 * An edge dragged to resize what it borders, as the sidebar and panes of Notion and Linear are.
 * `onMove` gets the pointer's x, and `done` on the release, to remember the size there: the last
 * move may not have rendered yet.
 */
export function Resizer({ onMove }: { onMove(x: number, done: boolean): void }) {
  const [dragging, setDragging] = useState(false);
  return (
    <div
      className={`resizer${dragging ? " dragging" : ""}`}
      onPointerDown={(e) => {
        // No text selection while dragging across the screen.
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
      }}
      onPointerMove={(e) => dragging && onMove(e.clientX, false)}
      onPointerUp={(e) => {
        setDragging(false);
        onMove(e.clientX, true);
      }}
    />
  );
}

/**
 * A screen with a pane open beside it, as Notion opens a page from a list and claude.ai an artifact
 * from the conversation: the screen keeps working on the left. The pane's share of the width is
 * dragged at its edge and remembered per kind of screen.
 */
export function Split({ main, pane, remember }: { main: ReactNode; pane: ReactNode | null; remember: string }) {
  const key = `lastral.pane.${remember}`;
  const [share, setShare] = useState(() => Number(localStorage.getItem(key)) || 0.5);
  const box = useRef<HTMLDivElement>(null);
  return (
    <div className="split" ref={box}>
      <div className="split-main">{main}</div>
      {pane && (
        <aside className="split-pane" style={{ width: `calc(${share * 100}% - 8px)` }}>
          <Resizer
            onMove={(x, done) => {
              const r = box.current!.getBoundingClientRect();
              const next = Math.min(0.72, Math.max(0.3, (r.right - x) / r.width));
              setShare(next);
              if (done) localStorage.setItem(key, String(next));
            }}
          />
          {pane}
        </aside>
      )}
    </div>
  );
}

/** The head of a pane: what it shows, its tools, and its close (with a back, when it was opened from another pane). */
export function PaneHead({ icon, title, onClose, onBack, children }: { icon: IconName; title: ReactNode; onClose(): void; onBack?: () => void; children?: ReactNode }) {
  useEscape(onClose);
  return (
    <header className="pane-head">
      {onBack && (
        <button className="btn btn-icon" onClick={onBack} aria-label="Voltar" title="Voltar">
          <Icon name="back" size={16} />
        </button>
      )}
      <div className="pane-title">
        <Icon name={icon} size={16} />
        <span className="pane-title-text">{title}</span>
      </div>
      {children}
      <button className="btn btn-icon" onClick={onClose} aria-label="Fechar" title="Fechar">
        <Icon name="close" size={16} />
      </button>
    </header>
  );
}

// Escape closes only what was opened last: a menu in a dialog over a pane closes alone.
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
