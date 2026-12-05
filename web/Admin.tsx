// People of the organisation: create, change a password, make or unmake an admin. Being admin
// manages people and grants; it does not read the library.
import { useEffect, useState, type FormEvent } from "react";
import { api, message, type Person } from "./api.ts";
import { useApp } from "./context.tsx";
import { initials } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Dialog } from "./ui.tsx";

export function Admin() {
  const app = useApp();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [password, setPassword] = useState<Person | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => api<{ people: Person[] }>("/admin/people").then((r) => setPeople(r.people), (err) => setError(message(err)));
  useEffect(() => {
    load();
  }, []);

  const toggleAdmin = async (p: Person) => {
    try {
      const updated = await api<Person>(`/admin/people/${p.id}`, { method: "PATCH", body: { isAdmin: !p.isAdmin } });
      setPeople((list) => list?.map((x) => (x.id === p.id ? updated : x)) ?? null);
    } catch (err) {
      app.notify(message(err), "danger");
    }
  };

  return (
    <div className="screen admin">
      <header className="screen-head">
        <h1 className="screen-title">Pessoas</h1>
        <div className="head-actions">
          <button className="k-pill k-pill-ink k-pill-small" onClick={() => setCreating(true)}>
            <Icon name="plus" size={16} />
            Nova pessoa
          </button>
        </div>
      </header>
      <div className="admin-body">
        <p className="k-hint">Quem é administrador gerencia pessoas e acessos, mas não lê o acervo por isso. O acesso a pastas e documentos se concede no Acervo, em “Acesso”.</p>
        {error && <p className="k-error">{error}</p>}
        {people === null && !error && <p className="k-loading">Carregando…</p>}
        {people && (
          <table className="k-table people-table">
            <thead>
              <tr>
                <th>Nome</th>
                <th>E-mail</th>
                <th>Administrador</th>
                <th aria-label="Ações" />
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.id}>
                  <td>
                    <span className="person-cell">
                      <span className="avatar">{initials(p.name)}</span>
                      {p.name}
                    </span>
                  </td>
                  <td className="meta">{p.email}</td>
                  <td>
                    <label className="switch">
                      <input type="checkbox" checked={p.isAdmin} disabled={p.id === app.person.id} onChange={() => toggleAdmin(p)} />
                      <span>{p.isAdmin ? "Sim" : "Não"}</span>
                    </label>
                  </td>
                  <td className="row-actions">
                    <button className="k-pill k-pill-plain k-pill-small" onClick={() => setPassword(p)}>
                      Trocar senha
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {creating && (
        <CreatePerson
          onClose={() => setCreating(false)}
          onCreated={(p) => {
            setPeople((list) => [...(list ?? []), p]);
            app.notify(`Pessoa criada: ${p.name}.`);
          }}
        />
      )}
      {password && <ChangePassword person={password} onClose={() => setPassword(null)} />}
    </div>
  );
}

function CreatePerson({ onClose, onCreated }: { onClose(): void; onCreated(p: Person): void }) {
  const [form, setForm] = useState({ name: "", email: "", password: "", isAdmin: false });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onCreated(await api<Person>("/admin/people", { body: form }));
      onClose();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };
  return (
    <Dialog title="Nova pessoa" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label className="k-field">
          <span className="k-label">Nome</span>
          <span className="k-input">
            <input autoFocus required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </span>
        </label>
        <label className="k-field">
          <span className="k-label">E-mail</span>
          <span className="k-input">
            <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </span>
        </label>
        <label className="k-field">
          <span className="k-label">Senha inicial</span>
          <span className="k-input">
            <input type="password" required minLength={6} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </span>
        </label>
        <label className="switch">
          <input type="checkbox" checked={form.isAdmin} onChange={(e) => setForm({ ...form, isAdmin: e.target.checked })} />
          <span>Administrador</span>
        </label>
        {error && <p className="k-error">{error}</p>}
        <div className="form-actions">
          <button type="button" className="k-pill k-pill-plain" onClick={onClose}>
            Cancelar
          </button>
          <button className="k-pill k-pill-ink" disabled={busy}>
            Criar pessoa
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ChangePassword({ person, onClose }: { person: Person; onClose(): void }) {
  const app = useApp();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api(`/admin/people/${person.id}`, { method: "PATCH", body: { password } });
      app.notify(`Senha de ${person.name} alterada.`);
      onClose();
    } catch (err) {
      setError(message(err));
    }
  };
  return (
    <Dialog title={`Trocar a senha de ${person.name}`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label className="k-field">
          <span className="k-label">Nova senha</span>
          <span className="k-input">
            <input type="password" autoFocus required minLength={6} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </span>
        </label>
        {error && <p className="k-error">{error}</p>}
        <div className="form-actions">
          <button type="button" className="k-pill k-pill-plain" onClick={onClose}>
            Cancelar
          </button>
          <button className="k-pill k-pill-ink">Trocar senha</button>
        </div>
      </form>
    </Dialog>
  );
}
