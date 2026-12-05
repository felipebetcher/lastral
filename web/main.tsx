import { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { Admin } from "./Admin.tsx";
import { api, SIGNED_OUT, type LibraryNode, type MatterItem, type Person } from "./api.ts";
import { AppContext, type App } from "./context.tsx";
import { Library } from "./Library.tsx";
import { Login } from "./Login.tsx";
import { MatterScreen, NewMatter } from "./Matter.tsx";
import { useRoute } from "./router.ts";
import { Sidebar } from "./Sidebar.tsx";

type Me = { person: Person; org: { slug: string; name: string } };

function Root() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  useEffect(() => {
    api<Me>("/me").then(setMe, () => setMe(null));
    const out = () => setMe(null);
    window.addEventListener(SIGNED_OUT, out);
    return () => window.removeEventListener(SIGNED_OUT, out);
  }, []);
  if (me === undefined) return null;
  if (me === null) return <Login onSignedIn={setMe} />;
  return <Signed me={me} onSignOut={() => setMe(null)} />;
}

function Signed({ me, onSignOut }: { me: Me; onSignOut(): void }) {
  const route = useRoute();
  const [nodes, setNodes] = useState<LibraryNode[] | null>(null);
  const [matters, setMatters] = useState<MatterItem[] | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: "neutral" | "danger"; at: number } | null>(null);

  const reloadLibrary = useCallback(async () => {
    const { nodes } = await api<{ nodes: LibraryNode[] }>("/library");
    setNodes(nodes);
    return nodes;
  }, []);
  const reloadMatters = useCallback(async () => {
    const { matters } = await api<{ matters: MatterItem[] }>("/matters");
    setMatters(matters);
  }, []);

  useEffect(() => {
    reloadLibrary().catch(() => setNodes([]));
    reloadMatters().catch(() => setMatters([]));
  }, [reloadLibrary, reloadMatters]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const app: App = useMemo(
    () => ({
      person: me.person,
      org: me.org,
      nodes,
      reloadLibrary,
      notify: (text, tone = "neutral") => setToast({ text, tone, at: Date.now() }),
    }),
    [me, nodes, reloadLibrary],
  );

  return (
    <AppContext.Provider value={app}>
      <div className="app">
        <Sidebar route={route} matters={matters} onSignOut={onSignOut} />
        <main className="main">
          {route.screen === "library" && <Library open={route.open} />}
          {route.screen === "matter" && <MatterScreen key={route.id} id={route.id} onChanged={reloadMatters} />}
          {route.screen === "new-matter" && <NewMatter onCreated={reloadMatters} />}
          {route.screen === "people" && (me.person.isAdmin ? <Admin /> : <p className="empty page-inner">Só administradores veem esta tela.</p>)}
        </main>
      </div>
      {toast && (
        <div key={toast.at} className={`toast${toast.tone === "danger" ? " toast-danger" : ""}`} role="status">
          {toast.text}
        </div>
      )}
    </AppContext.Provider>
  );
}

createRoot(document.getElementById("root")!).render(<Root />);
