// The sidebar: the organisation, its knowledge base and a new matter; the person's matters; the
// people (for admins), and who is signed in. Its width is dragged at its edge and remembered.
import { api, type MatterItem } from "./api.ts";
import { useApp } from "./context.tsx";
import { initials, isRunning } from "./format.ts";
import { Icon } from "./icons.tsx";
import { href, type Route } from "./router.ts";
import { signOut } from "./store.ts";
import { useState } from "react";
import { MenuButton, Resizer } from "./ui.tsx";

export function Sidebar({ route, matters }: { route: Route; matters: MatterItem[] | null }) {
  const app = useApp();
  // Notion's bounds, in px; null keeps the stylesheet's width.
  const [width, setWidth] = useState(() => Number(localStorage.getItem("glis.side")) || null);
  const leave = async () => {
    await api("/logout", { method: "POST" }).catch(() => {});
    signOut();
  };
  const sorted = [...(matters ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const reading = app.nodes?.some((n) => isRunning(n.ingest)) ?? false;

  return (
    <nav className="side" aria-label="Navegação" style={width ? { width } : undefined}>
      <Resizer
        onMove={(x, done) => {
          const next = Math.min(480, Math.max(200, Math.round(x)));
          setWidth(next);
          if (done) localStorage.setItem("glis.side", String(next));
        }}
      />
      <div className="side-org">
        <span className="side-org-mark">{app.org.name.trim()[0]?.toUpperCase() ?? "g"}</span>
        <span className="side-org-name" title={app.org.name}>
          {app.org.name}
        </span>
      </div>
      <a className="side-row" href={href({ screen: "library", open: null })} aria-current={route.screen === "library"}>
        <Icon name="book" size={18} />
        <span className="side-row-text">Base de conhecimento</span>
        {reading && <span className="dot dot-pulse tone-positive" aria-label="Preparando documentos" title="Preparando documentos" />}
      </a>
      <a className="side-row" href={href({ screen: "new-matter" })} aria-current={route.screen === "new-matter"}>
        <Icon name="compose" size={18} />
        <span className="side-row-text">Novo assunto</span>
      </a>
      <div className="side-list" aria-label="Assuntos">
        {sorted.map((m) => (
          <a key={m.id} className="side-row" href={href({ screen: "matter", id: m.id })} aria-current={route.screen === "matter" && route.id === m.id} title={m.title || "Sem título"}>
            <span className="side-row-text">{m.title || "Sem título"}</span>
            {m.running && <span className="dot dot-pulse tone-positive" aria-label="Trabalhando" />}
          </a>
        ))}
      </div>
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
