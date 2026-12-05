// A Markdown note in the library: written on the left, read on the right; saved as "<name>.md".
import { useEffect, useState } from "react";
import { api, message, type LibraryNode, type View } from "./api.ts";
import { Markdown } from "./Markdown.tsx";
import { Dialog } from "./ui.tsx";

export function NoteEditor({ parent, node, onClose, onSaved }: { parent: number | null; node: LibraryNode | null; onClose(): void; onSaved(): void }) {
  const [name, setName] = useState(node ? node.name.replace(/\.md$/i, "") : "");
  const [content, setContent] = useState("");
  const [loaded, setLoaded] = useState(node === null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!node) return;
    api<View>(`/library/nodes/${node.id}/view`).then(
      (view) => {
        if (view.kind === "markdown") setContent(view.text);
        setLoaded(true);
      },
      (err) => setError(message(err)),
    );
  }, [node]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (node) await api(`/library/notes/${node.id}`, { method: "PUT", body: { content } });
      else await api("/library/notes", { body: { parent, name: `${name.trim().replace(/\.md$/i, "")}.md`, content } });
      onSaved();
      onClose();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
    <Dialog title={node ? `Editar ${node.name}` : "Nova nota"} onClose={onClose} wide>
      {!node && (
        <label className="k-field">
          <span className="k-label">Título</span>
          <span className="k-input">
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Signatário do Contrato 014" />
            <span className="k-unit">.md</span>
          </span>
        </label>
      )}
      <div className="note-split">
        <textarea
          className="k-box note-text"
          value={content}
          disabled={!loaded}
          autoFocus={!!node}
          onChange={(e) => setContent(e.target.value)}
          placeholder={"Escreva em Markdown.\n\n## Observação\nO nome ilegível na assinatura é João Pereira."}
        />
        <div className="note-preview">{content.trim() ? <Markdown text={content} /> : <p className="meta">A pré-visualização aparece aqui.</p>}</div>
      </div>
      {error && <p className="k-error">{error}</p>}
      <div className="form-actions">
        <span className="meta form-hint">{node ? "Salvar cria uma nova versão." : "A nota entra no acervo e nas pesquisas."}</span>
        <button className="k-pill k-pill-plain" onClick={onClose}>
          Cancelar
        </button>
        <button className="k-pill k-pill-ink" onClick={save} disabled={busy || !loaded || (!node && !name.trim())}>
          {busy ? "Salvando…" : "Salvar nota"}
        </button>
      </div>
    </Dialog>
  );
}
