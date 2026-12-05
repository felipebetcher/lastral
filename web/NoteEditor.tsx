// A Markdown note in the knowledge base: written on the left, read on the right; saved as "<name>.md".
import { useEffect, useState } from "react";
import { api, message, type LibraryNode } from "./api.ts";
import { Markdown } from "./Markdown.tsx";
import { loadView } from "./store.ts";
import { Dialog } from "./ui.tsx";

export function NoteEditor({ parent, node, onClose, onSaved }: { parent: number | null; node: LibraryNode | null; onClose(): void; onSaved(node: LibraryNode): void }) {
  const [name, setName] = useState(node ? node.name.replace(/\.md$/i, "") : "");
  const [content, setContent] = useState("");
  const [loaded, setLoaded] = useState(node === null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!node) return;
    loadView(node.id).then(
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
      onSaved(
        node
          ? await api<LibraryNode>(`/library/notes/${node.id}`, { method: "PUT", body: { content } })
          : await api<LibraryNode>("/library/notes", { body: { parent, name: `${name.trim().replace(/\.md$/i, "")}.md`, content } }),
      );
      onClose();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
    <Dialog title={node ? `Editar ${node.name}` : "Nova nota"} onClose={onClose} wide>
      {!node && (
        <label className="field">
          <span>Título</span>
          <span className="input">
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Signatário do Contrato 014" />
            <span className="suffix">.md</span>
          </span>
        </label>
      )}
      <div className="note-split">
        <textarea
          className="area"
          value={content}
          disabled={!loaded}
          autoFocus={!!node}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Escreva em Markdown"
        />
        <div className="note-preview">{content.trim() && <Markdown text={content} />}</div>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button className="btn" onClick={onClose}>
          Cancelar
        </button>
        <button className="btn btn-primary" onClick={save} disabled={busy || !loaded || (!node && !name.trim())}>
          {busy ? "Salvando…" : "Salvar"}
        </button>
      </div>
    </Dialog>
  );
}
