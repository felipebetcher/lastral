// The sidebar: the LASTRAL wordmark, the knowledge base and a new matter; the person's matters; the
// people (for admins), and who is signed in. Its width is dragged at its edge and remembered.
import { api, message, type MatterItem } from "./api.ts";
import { useApp } from "./context.tsx";
import { initials, isRunning } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Logo } from "./Logo.tsx";
import { go, href, type Route } from "./router.ts";
import { removeMatter, signOut, upsertMatter } from "./store.ts";
import { useState } from "react";
import { Dialog, MenuButton, Resizer } from "./ui.tsx";

export function Sidebar({ route, matters }: { route: Route; matters: MatterItem[] | null }) {
  const app = useApp();
  // Notion's bounds, in px; null keeps the stylesheet's width.
  const [width, setWidth] = useState(() => Number(localStorage.getItem("lastral.side")) || null);
  const leave = async () => {
    await api("/logout", { method: "POST" }).catch(() => {});
    signOut();
  };
  const sorted = [...(matters ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const [deleting, setDeleting] = useState<MatterItem | null>(null);
  // Gone at once, as if it worked; a failure brings it back and says why.
  const remove = async (m: MatterItem) => {
    setDeleting(null);
    if (route.screen === "matter" && route.id === m.id) go({ screen: "new-matter" });
    removeMatter(m.id);
    try {
      await api(`/matters/${m.id}`, { method: "DELETE" });
    } catch (err) {
      upsertMatter(m);
      app.notify(message(err), "danger");
    }
  };
  const reading = app.nodes?.some((n) => isRunning(n.ingest)) ?? false;

  return (
    <nav className="side" aria-label="Navegação" style={width ? { width } : undefined}>
      <Resizer
        onMove={(x, done) => {
          const next = Math.min(480, Math.max(200, Math.round(x)));
          setWidth(next);
          if (done) localStorage.setItem("lastral.side", String(next));
        }}
      />
      <a className="side-logo" href={href({ screen: "new-matter" })} aria-label="LASTRAL, nova consulta">
        <Logo />
      </a>
      <a className="side-row" href={href({ screen: "library", open: null })} aria-current={route.screen === "library"}>
        <Icon name="book" size={18} />
        <span className="side-row-text">Base de conhecimento</span>
        {reading && <span className="dot dot-pulse tone-positive" aria-label="Preparando documentos" title="Preparando documentos" />}
      </a>
      <a className="side-row" href={href({ screen: "new-matter" })} aria-current={route.screen === "new-matter"}>
        <Icon name="compose" size={18} />
        <span className="side-row-text">Nova consulta</span>
      </a>
      <div className="side-list" aria-label="Consultas">
        {sorted.map((m) => (
          // The link and its menu side by side: a button cannot sit inside a link.
          <div key={m.id} className="side-item">
            <a className="side-row" href={href({ screen: "matter", id: m.id })} aria-current={route.screen === "matter" && route.id === m.id} title={m.title || "Sem título"}>
              <span className="side-row-text">{m.title || "Sem título"}</span>
              {m.running && <span className="dot dot-pulse tone-positive" aria-label="Trabalhando" />}
            </a>
            <MenuButton label="Opções da consulta" icon="more-vertical" className="btn btn-sm btn-icon side-item-menu" items={[{ label: "Apagar", icon: "trash", danger: true, onSelect: () => setDeleting(m) }]} />
          </div>
        ))}
      </div>
      {deleting && (
        <Dialog title="Apagar esta consulta?" onClose={() => setDeleting(null)}>
          <p className="meta">A conversa e os resultados dela deixam de aparecer.</p>
          <div className="actions">
            <button className="btn" onClick={() => setDeleting(null)}>
              Cancelar
            </button>
            <button className="btn btn-primary" onClick={() => remove(deleting)}>
              Apagar
            </button>
          </div>
        </Dialog>
      )}
      <div className="side-foot">
        {app.person.isAdmin && (
          <a className="side-row" href={href({ screen: "people" })} aria-current={route.screen === "people"}>
            <Icon name="people" size={18} />
            <span className="side-row-text">Pessoas</span>
          </a>
        )}
        <MenuButton
          label="Conta"
          icon={null}
          className="side-row side-me"
          align="start"
          text={
            <>
              <span className="avatar">{initials(app.person.name)}</span>
              <span className="side-row-text">{app.person.name}</span>
            </>
          }
          items={[{ label: "Sair", icon: "logout", onSelect: leave }]}
        />
      </div>
    </nav>
  );
}
