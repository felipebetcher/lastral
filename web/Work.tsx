// A matter's result in the pane beside its conversation: the newest text of a work file, when it
// was updated, and, when the library changed under it, the warning and the request to update it.
import { useEffect, useState } from "react";
import { api, message, type WorkFile, type WorkVersion } from "./api.ts";
import { useApp } from "./context.tsx";
import { ago, fileTitle, when } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Markdown } from "./Markdown.tsx";
import { PaneHead } from "./ui.tsx";

export function ResultPane({ matterId, file, onClose, onSend }: { matterId: number; file: WorkFile; onClose(): void; onSend(text: string): Promise<void> }) {
  const app = useApp();
  const [content, setContent] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);

  // Asked again whenever the file gets a new version; the newest is what the person reads.
  useEffect(() => {
    api<{ versions: WorkVersion[] }>(`/matters/${matterId}/files/${file.id}/versions`).then(
      (r) => setContent(r.versions.reduce<WorkVersion | null>((a, v) => (!a || v.n > a.n ? v : a), null)?.content ?? ""),
      (err) => app.notify(message(err), "danger"),
    );
  }, [matterId, file.id, file.rev]);

  return (
    <>
      <PaneHead icon={file.isResult ? "table" : "note"} title={fileTitle(file)} onClose={onClose} />
      <div className="pane-body">
        <div className="result-bar">
          <span className="result-when" title={when(file.updatedAt)}>
            Atualizado {ago(file.updatedAt)}
          </span>
        </div>
        {file.stale && (
          <div className="callout">
            <Icon name="alert" size={16} />
            <span className="callout-text">Desatualizado: {file.stale.reason}</span>
            <button
              className="btn btn-white btn-sm"
              disabled={updating}
              onClick={async () => {
                setUpdating(true);
                await onSend(`Atualize [[work/${file.path}]]: ${file.stale!.reason}`).catch(() => {});
                setUpdating(false);
              }}
            >
              <Icon name="refresh" size={14} />
              Atualizar
            </button>
          </div>
        )}
        {content === null && <p className="loading pane-pad">Carregando…</p>}
        {content !== null && (
          <div className="result-doc">
            <Markdown text={content} />
          </div>
        )}
      </div>
    </>
  );
}
