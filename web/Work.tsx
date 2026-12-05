// A matter's result in the pane beside its conversation, in the frame every viewer shares: the
// newest text of a work file, when it was updated, and, when the library changed under it, the
// warning and the request to update it.
import { useEffect, useState } from "react";
import { api, message, type WorkFile, type WorkVersion } from "./api.ts";
import { useApp } from "./context.tsx";
import { ago, fileTitle, when } from "./format.ts";
import { Icon } from "./icons.tsx";
import { ViewerBody, ViewerMeta, ViewerOnly } from "./frame.tsx";
import { Markdown } from "./Markdown.tsx";
import { putVersions, useStore } from "./store.ts";
import { PaneHead } from "./ui.tsx";

export function ResultPane({ matterId, file, onClose, onSend }: { matterId: number; file: WorkFile; onClose(): void; onSend(text: string): Promise<void> }) {
  const app = useApp();
  // Kept per file: a result seen before opens at once; a newer one is asked for while the kept one shows.
  const versions = useStore((d) => d.versions[file.id]) ?? null;
  const content = versions?.at(-1)?.content ?? null;
  const behind = !versions || versions.at(-1)!.n < file.rev;
  const [updating, setUpdating] = useState(false);
  // The request is sent long before the agent rewrites the file: one click until a new revision lands.
  useEffect(() => setUpdating(false), [file.rev]);

  useEffect(() => {
    if (!behind) return;
    api<{ versions: WorkVersion[] }>(`/matters/${matterId}/files/${file.id}/versions`).then(
      (r) => putVersions(file.id, r.versions),
      (err) => app.notify(message(err), "danger"),
    );
  }, [matterId, file.id, file.rev]);

  return (
    <>
      <PaneHead icon={file.isResult ? "table" : "note"} title={fileTitle(file)} onClose={onClose} />
      <ViewerMeta title={when(file.updatedAt)}>Atualizado {ago(file.updatedAt)}</ViewerMeta>
      {file.stale && (
        <div className="callout">
          <Icon name="alert" size={16} />
          <span className="callout-text">Desatualizado: {file.stale.reason}</span>
          <button
            className="btn btn-white btn-sm"
            disabled={updating}
            onClick={async () => {
              setUpdating(true);
              await onSend(`Atualize [[work/${file.path}]]: ${file.stale!.reason}`).catch(() => setUpdating(false));
            }}
          >
            <Icon name="refresh" size={14} />
            Atualizar
          </button>
        </div>
      )}
      {content === null ? (
        <ViewerOnly icon="spinner" text="Carregando…" />
      ) : (
        <ViewerBody kind="read">
          <Markdown text={content} />
        </ViewerBody>
      )}
    </>
  );
}
