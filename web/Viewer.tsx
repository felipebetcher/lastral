// The original of a document, in a pane, in the frame every viewer shares (frame.tsx): pages with the
// quote's boxes drawn over them, a DOCX in pages with the quote marked, a sheet with its row marked,
// an email, a note rendered. Opened at an evidence, its quote stays above the original, which
// scrolls to it.
import { useContext, useEffect, useState } from "react";
import { fileUrl, message, type Evidence, type View } from "./api.ts";
import { MatterContext, useApp, type PaneTarget } from "./context.tsx";
import { Email } from "./Email.tsx";
import { ago, displayName, ingestLabel, isRunning } from "./format.ts";
import { Marked, QuoteBar, ViewerBody, ViewerMeta, ViewerOnly } from "./frame.tsx";
import { Icon, iconOf } from "./icons.tsx";
import { Markdown, pagesLabel, whereOf } from "./Markdown.tsx";
import { Docx, Pages } from "./Paper.tsx";
import { Sheet } from "./Sheet.tsx";
import { loadEvidence, loadView, useStore, viewKey } from "./store.ts";
import { PaneHead } from "./ui.tsx";

export function OriginalPane({ target, onClose, onBack, onOpen }: { target: { kind: "node"; id: number } | { kind: "evidence"; id: string }; onClose(): void; onBack?: () => void; onOpen(t: PaneTarget): void }) {
  const app = useApp();
  const matter = useContext(MatterContext);
  const nodeId = target.kind === "node" ? target.id : null;
  const evidenceId = target.kind === "evidence" ? target.id : null;
  // What the store already holds shows at once; only what was never seen is asked for.
  const key = useStore(() => (nodeId === null ? null : viewKey(nodeId)));
  const keptView = useStore((d) => (key ? d.views[key] : undefined));
  const storedEvidence = useStore((d) => (evidenceId ? d.evidence[evidenceId] : undefined));
  // A matter's state carries its evidence without the view the viewer draws, so that one only names
  // the document while the full evidence is asked for.
  const known = (evidenceId ? matter?.evidence(evidenceId) : undefined) ?? storedEvidence;
  const keptEvidence = known && (known.view || !known.readable) ? known : storedEvidence;
  const [asked, setAsked] = useState<View | Evidence | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Whether the original shows the quote where the evidence says; null until it was looked for.
  const [found, setFound] = useState<boolean | null>(null);

  useEffect(() => {
    setError(null);
    if (evidenceId !== null) {
      if (!keptEvidence) loadEvidence(evidenceId).then(setAsked, (err) => setError(message(err)));
    } else if (!keptView) loadView(nodeId!).then(setAsked, (err) => setError(message(err)));
    // Asked again when the document's version (or the end of its input) gives it a new key.
  }, [nodeId, evidenceId, key, attempt]);

  const node = app.nodes?.find((n) => n.id === (nodeId ?? keptEvidence?.doc ?? known?.doc));
  const ev = evidenceId !== null ? (keptEvidence ?? (asked as Evidence | null)) : null;
  const view = evidenceId !== null ? (ev?.view ?? null) : (keptView ?? (asked as View | null));
  const denied = ev !== null && !ev.readable;
  const name = ev ? whereOf(ev, app.nodes).doc : (node?.name ?? "");
  const loading = !error && (evidenceId !== null ? !ev : !view);
  const title = denied ? "Fonte fora do seu acesso" : name ? displayName(name) : error ? "Não foi possível abrir" : "Abrindo…";

  let meta = "";
  if (ev && !denied) meta = whereOf(ev, app.nodes).section;
  else if (node && !ev) {
    const v = node.version;
    meta = [node.path.split("/").slice(0, -1).join(" / "), v && ago(v.createdAt), v?.createdBy].filter(Boolean).join(" · ");
  }
  const note = ev ? [ev.pages.length > 0 && pagesLabel(ev.pages), !ev.exact && "trecho aproximado", found === false && "não localizado no original"].filter(Boolean).join(" · ") : "";

  let body;
  if (error)
    body = (
      <ViewerOnly icon="alert" text="Não foi possível abrir" detail={error}>
        <button className="btn btn-white" onClick={() => setAttempt((n) => n + 1)}>
          Tentar de novo
        </button>
      </ViewerOnly>
    );
  else if (denied) body = <ViewerOnly icon="lock" text="Fonte fora do seu acesso" detail="Peça acesso a quem gerencia a pasta." />;
  else if (loading) body = <ViewerOnly icon="spinner" text="Carregando…" />;
  else if (!view) body = <Unshown file={null} name={name} />;
  else body = <Body view={view} evidence={ev} quote={ev?.quote ?? null} onOpen={onOpen} onFound={setFound} preparing={node && isRunning(node.ingest) ? ingestLabel(node.ingest!).text : null} name={name} />;

  return (
    <>
      <PaneHead icon={denied ? "lock" : iconOf({ kind: "document", name })} title={title} onClose={onClose} onBack={onBack}>
        {view && !denied && (
          <a className="btn btn-icon" href={fileUrl(view.file)} download={name} aria-label="Baixar o original" title="Baixar o original">
            <Icon name="download" size={16} />
          </a>
        )}
      </PaneHead>
      {meta && <ViewerMeta>{meta}</ViewerMeta>}
      {ev && !denied && view && <QuoteBar quote={ev.quote} note={note} showable={found !== false} />}
      {body}
    </>
  );
}

function Body({ view, evidence, quote, onOpen, onFound, preparing, name }: { view: View; evidence: Evidence | null; quote: string | null; onOpen(t: PaneTarget): void; onFound(found: boolean): void; preparing: string | null; name: string }) {
  switch (view.kind) {
    case "pages":
      // A scan's pages exist once its input read them.
      if (view.pages.length === 0) return preparing ? <ViewerOnly icon="spinner" text={preparing} /> : <Unshown file={view.file} name={name} />;
      return <Pages view={view} evidence={evidence} />;
    case "docx":
      return <Docx file={view.file} quote={quote} onFound={onFound} />;
    case "sheet":
      return <Sheet view={view} quote={quote} onFound={onFound} />;
    case "email":
      return (
        <ViewerBody kind="read">
          <Email view={view} quote={quote} onOpen={onOpen} onFound={onFound} />
        </ViewerBody>
      );
    case "markdown":
      return (
        <ViewerBody kind="read">
          <Marked quote={quote} onFound={onFound}>
            <Markdown text={view.text} />
          </Marked>
        </ViewerBody>
      );
  }
}

/** An original with nothing to draw: it can still be downloaded. */
function Unshown({ file, name }: { file: string | null; name: string }) {
  return (
    <ViewerOnly icon="doc" text="Sem visualização para este documento">
      {file && (
        <a className="btn btn-white" href={fileUrl(file)} download={name}>
          <Icon name="download" size={16} />
          Baixar o original
        </a>
      )}
    </ViewerOnly>
  );
}
