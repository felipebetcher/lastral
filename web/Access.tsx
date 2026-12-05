// Who reads, edits or manages a folder or document: the grants on it and those it inherits from
// the folders above (which only add up), and adding or removing a person here.
import { useEffect, useState } from "react";
import { api, message, type Grant, type Level, type LibraryNode, type Person } from "./api.ts";
import { useApp } from "./context.tsx";
import { initials } from "./format.ts";
import { Dialog } from "./ui.tsx";

const levels: { value: Level; label: string }[] = [
  { value: "read", label: "Lê" },
  { value: "edit", label: "Edita" },
  { value: "manage", label: "Gerencia" },
];
const levelLabel = (l: Level) => levels.find((x) => x.value === l)!.label;

export function Access({ node, onClose }: { node: LibraryNode; onClose(): void }) {
  const app = useApp();
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [adding, setAdding] = useState<{ person: string; level: Level }>({ person: "", level: "read" });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ grants: Grant[]; people: Person[] }>(`/library/nodes/${node.id}/access`).then(
      (r) => {
        setGrants(r.grants);
        setPeople(r.people);
      },
      (err) => setError(message(err)),
    );
  }, [node.id]);

  // Shown at once, as if it worked; a failure puts the grants back and says why.
  const put = async (person: number, level: Level | null) => {
    setError(null);
    const before = grants;
    setGrants((list) => {
      const rest = (list ?? []).filter((g) => g.inherited || g.person !== person);
      return level ? [...rest, { person, level, node: node.id, nodePath: node.path, inherited: false, grantedBy: app.person.name, grantedAt: new Date().toISOString() }] : rest;
    });
    try {
      const r = await api<{ grants: Grant[] }>(`/library/nodes/${node.id}/access`, { method: "PUT", body: { person, level } });
      setGrants(r.grants);
    } catch (err) {
      setGrants(before);
      setError(message(err));
    }
  };

  const name = (id: number) => people.find((p) => p.id === id)?.name ?? `Pessoa ${id}`;
  const direct = (grants ?? []).filter((g) => !g.inherited);
  const inherited = (grants ?? []).filter((g) => g.inherited);
  const candidates = people.filter((p) => !direct.some((g) => g.person === p.id));

  return (
    <Dialog title={`Acesso · ${node.name}`} onClose={onClose}>
      {grants === null && !error && <p className="loading">Carregando…</p>}
      {grants && (
        <ul className="grants">
          {direct.map((g) => (
            <li key={`d${g.person}`} className="grant">
              <span className="avatar">{initials(name(g.person))}</span>
              <span className="grant-who">
                <span>{name(g.person)}</span>
                {g.grantedBy && <span className="meta">por {g.grantedBy}</span>}
              </span>
              <span className="input">
                <select value={g.level} onChange={(e) => put(g.person, e.target.value as Level)} aria-label={`Nível de ${name(g.person)}`}>
                  {levels.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </span>
              <button className="btn btn-sm" onClick={() => put(g.person, null)} disabled={g.person === app.person.id && g.level === "manage"} title={g.person === app.person.id ? "Seu próprio acesso" : undefined}>
                Remover
              </button>
            </li>
          ))}
          {inherited.map((g) => (
            <li key={`i${g.person}${g.node}`} className="grant inherited">
              <span className="avatar">{initials(name(g.person))}</span>
              <span className="grant-who">
                <span>{name(g.person)}</span>
                <span className="meta">via {g.nodePath}</span>
              </span>
              <span className="grant-fixed">{levelLabel(g.level)}</span>
            </li>
          ))}
          {grants.length === 0 && <li className="empty">Ninguém ainda</li>}
        </ul>
      )}
      {grants && candidates.length > 0 && (
        <form
          className="grant-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (!adding.person) return;
            put(Number(adding.person), adding.level);
            setAdding({ person: "", level: adding.level });
          }}
        >
          <span className="input grow">
            <select value={adding.person} onChange={(e) => setAdding({ ...adding, person: e.target.value })} aria-label="Pessoa">
              <option value="">Adicionar pessoa…</option>
              {candidates.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.email})
                </option>
              ))}
            </select>
          </span>
          <span className="input">
            <select value={adding.level} onChange={(e) => setAdding({ ...adding, level: e.target.value as Level })} aria-label="Nível">
              {levels.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </span>
          <button className="btn btn-primary" disabled={!adding.person}>
            Adicionar
          </button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
    </Dialog>
  );
}
