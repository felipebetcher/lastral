// The sidebar: the mode (Entrada for bringing documents, Pesquisa for asking), the library, the
// person's matters, the admin's people, and who is signed in.
import { api, type MatterItem } from "./api.ts";
import { useApp } from "./context.tsx";
import { ago, initials } from "./format.ts";
import { Icon } from "./icons.tsx";
import { go, href, type Route } from "./router.ts";

export function Sidebar({ route, matters, onSignOut }: { route: Route; matters: MatterItem[] | null; onSignOut(): void }) {
  const app = useApp();
  const research = route.screen === "matter" || route.screen === "new-matter";
  const signOut = async () => {
    await api("/logout", { method: "POST" }).catch(() => {});
    onSignOut();
  };
  const sorted = [...(matters ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return (
    <nav className="sidebar" aria-label="Navegação">
      <div className="side-top">
        <span className="wordmark">glis</span>
        <span className="side-org">{app.org.name}</span>
      </div>
      <div className="mode" role="tablist" aria-label="Modo">
        <button role="tab" aria-selected={!research && route.screen !== "admin"} onClick={() => go({ screen: "library", folder: null })}>
          Entrada
        </button>
        <button role="tab" aria-selected={research} onClick={() => go(sorted[0] ? { screen: "matter", id: sorted[0].id } : { screen: "new-matter" })}>
          Pesquisa
        </button>
      </div>
      <div className="side-list">
        <a className="side-item" href={href({ screen: "library", folder: null })} aria-current={route.screen === "library"}>
          <Icon name="library" />
          <span className="side-item-title">Acervo</span>
        </a>
        <div className="side-group">Assuntos</div>
        <a className="side-item side-new" href={href({ screen: "new-matter" })} aria-current={route.screen === "new-matter"}>
          <Icon name="plus" />
          <span className="side-item-title">Novo assunto</span>
        </a>
        {sorted.map((m) => (
          <a key={m.id} className="side-item" href={href({ screen: "matter", id: m.id })} aria-current={route.screen === "matter" && route.id === m.id}>
            <span className="side-item-text">
              <span className="side-item-title">{m.title || "Sem título"}</span>
              <span className="side-item-meta">{m.running ? "Trabalhando…" : ago(m.updatedAt)}</span>
            </span>
            {m.running && <span className="k-tone-positive k-dot k-dot-pulse" aria-label="Em andamento" />}
          </a>
        ))}
        {matters?.length === 0 && <p className="side-empty">Nenhum assunto ainda.</p>}
        {app.person.isAdmin && (
          <>
            <div className="side-group">Administração</div>
            <a className="side-item" href={href({ screen: "admin" })} aria-current={route.screen === "admin"}>
              <Icon name="people" />
              <span className="side-item-title">Pessoas</span>
            </a>
          </>
        )}
      </div>
      <div className="side-me">
        <span className="avatar">{initials(app.person.name)}</span>
        <span className="person-text">
          <span className="person-name">{app.person.name}</span>
          <span className="person-role">{app.person.email}</span>
        </span>
        <button className="k-pill k-pill-plain k-pill-small" onClick={signOut} title="Sair">
          <Icon name="logout" size={16} />
          Sair
        </button>
      </div>
    </nav>
  );
}
