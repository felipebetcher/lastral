import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { Admin } from "./Admin.tsx";
import { AppContext, type App } from "./context.tsx";
import { Library } from "./Library.tsx";
import { Login } from "./Login.tsx";
import { MatterScreen, NewMatter } from "./Matter.tsx";
import { useRoute } from "./router.ts";
import { Sidebar } from "./Sidebar.tsx";
import { boot, signIn, useStore, type Me } from "./store.ts";

function Root() {
  const status = useStore((d) => d.status);
  const me = useStore((d) => d.me);
  if (status === "booting") return null;
  if (status === "signed-out" || !me) return <Login onSignedIn={signIn} />;
  return <Signed me={me} />;
}

function Signed({ me }: { me: Me }) {
  const route = useRoute();
  const nodes = useStore((d) => d.nodes);
  const matters = useStore((d) => d.matters);
  const [toast, setToast] = useState<{ text: string; tone: "neutral" | "danger"; at: number } | null>(null);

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
      notify: (text, tone = "neutral") => setToast({ text, tone, at: Date.now() }),
    }),
    [me, nodes],
  );

  return (
    <AppContext.Provider value={app}>
      <div className="app">
        <Sidebar route={route} matters={matters} />
        <main className="main">
          {route.screen === "library" && <Library open={route.open} />}
          {route.screen === "matter" && <MatterScreen key={route.id} id={route.id} />}
          {route.screen === "new-matter" && <NewMatter />}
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

// The saved view is read before the first render, so a reload shows it before the network answers.
void boot().finally(() => createRoot(document.getElementById("root")!).render(<Root />));
