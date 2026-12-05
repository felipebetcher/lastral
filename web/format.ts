// How dates, sizes, paths and input steps read in pt-BR.
import type { IngestStatus } from "./api.ts";

const dayFormat = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short" });
const fullFormat = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 60) return "agora";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  if (s < 7 * 86400) return `há ${Math.floor(s / 86400)} d`;
  return dayFormat.format(new Date(iso));
}

export function when(iso: string): string {
  return fullFormat.format(new Date(iso));
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** A work file's name without ".md". */
export function workTitle(path: string): string {
  return baseName(path).replace(/\.md$/i, "");
}

/** What a work file is called: its first heading, else its name. */
export function fileTitle(file: { path: string; title: string | null }): string {
  return file.title ?? workTitle(file.path);
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

export type Tone = "neutral" | "positive" | "warning" | "danger";

const steps: Record<string, string> = {
  received: "Na fila",
  reading: "Lendo",
  crops: "Recortes",
  figures: "Figuras",
  transcribing: "Transcrevendo",
  indexing: "Indexando",
  done: "Pronto",
};

/** The pill a document's input shows: the step in words, and whether it runs, ended or failed. */
export function ingestLabel(s: IngestStatus): { text: string; tone: Tone; running: boolean } {
  if (s.state === "failed") return { text: "Falhou", tone: "danger", running: false };
  if (s.state === "done") return { text: "Pronto", tone: "positive", running: false };
  if (s.state === "queued") return { text: "Na fila", tone: "neutral", running: true };
  let text = steps[s.step] ?? s.step;
  if (s.step === "reading" && s.detail) {
    const m = s.detail.match(/(\d+)\D+(\d+)/);
    text = m ? `Lendo — página ${m[1]} de ${m[2]}` : `Lendo — ${s.detail}`;
  }
  return { text, tone: "warning", running: true };
}

export function isRunning(s: IngestStatus | null): boolean {
  return s !== null && (s.state === "queued" || s.state === "running");
}

/** A quote as people read it: a sheet's row ("| a | b |") with its cells apart, not its pipes. */
export function readable(quote: string): string {
  const q = quote.trim();
  if (!q.startsWith("|")) return q;
  return q
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim())
    .filter(Boolean)
    .join(" · ");
}

/** Text as a quote is compared: case and runs of whitespace do not count. */
export function norm(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}
