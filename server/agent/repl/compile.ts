// The model's TypeScript, as the VM runs it: types stripped by oxc-transform, wrapped in an async
// function of the API whose top-level declarations become the VM's globals (so the next call sees
// them), and whose last expression is its value. There is no type check: TypeScript 7 has no
// in-process API, and a wrong call fails at run time with the tool's own message.
//
// The body is wrapped before the transform, so oxc prints it formatted: every top-level statement
// starts a line with exactly one tab. A small scanner skips strings, templates, comments and regex
// literals to find those lines and the extent of each declaration.
import { transformSync } from "oxc-transform";

export type Compiled = { ok: true; js: string; names: string[] } | { ok: false; error: string };

const head = "async function __call() {\n";

export function compile(code: string, api: string[]): Compiled {
  const out = transformSync("call.ts", `${head}${code}\n}`, {});
  if (out.errors.length) {
    return { ok: false, error: out.errors.map((e) => e.message.replace(/call\.ts/g, "code")).join("\n") };
  }
  const start = out.code.indexOf("{\n") + 2;
  const end = out.code.lastIndexOf("}");
  const body = out.code.slice(start, end);
  const statements = topLevel(body);
  const names: string[] = [];
  const hoisted: string[] = [];
  let js = "";
  let at = 0;
  const isComment = (s: Span) => body.startsWith("//", s.start) || body.startsWith("/*", s.start);
  const last = statements.findLast((s) => !isComment(s));
  for (const s of statements) {
    if (isComment(s)) continue;
    js += body.slice(at, s.start);
    let text = body.slice(s.start, s.end);
    const decl = /^(const|let|var)\s+/.exec(text);
    const fn = /^(async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/.exec(text);
    const cls = /^class\s+([A-Za-z_$][\w$]*)/.exec(text);
    if (decl) {
      const inner = text.slice(decl[0].length).replace(/;\s*$/, "");
      const parts = split(inner, ",").map((d) => {
        const eq = splitFirst(d, "=");
        const target = eq ? eq[0].trim() : d.trim();
        names.push(...bound(target));
        return eq ? `${target} = ${eq[1].trim()}` : `${target} = undefined`;
      });
      text = `(${parts.join(", ")});`;
    } else if (fn) {
      names.push(fn[2]!);
      hoisted.push(`globalThis.${fn[2]} = ${fn[2]};`);
    } else if (cls) {
      names.push(cls[1]!);
      text = `${cls[1]} = ${text};`;
    } else if (s === last && isExpression(text)) {
      text = `return (${text.replace(/;\s*$/, "")});`;
    }
    js += text;
    at = s.end;
  }
  js += body.slice(at);
  const params = api.length ? `{ ${api.join(", ")} }` : "_";
  return { ok: true, js: `async (${params}) => {\n${hoisted.join("\n")}\n${js}\n}`, names: [...new Set(names)] };
}

const statementKeywords = /^(if|for|while|do|switch|try|return|throw|break|continue|import|export|label|debugger|with)\b|^[{;]|^\/\//;
const isExpression = (text: string) => !statementKeywords.test(text) && text.trim() !== "";

/** The names a binding target declares: `a`, or each name inside `{ a, b: [c], ...d }`. */
export function bound(target: string): string[] {
  const t = target.trim();
  if (/^[A-Za-z_$][\w$]*$/.test(t)) return [t];
  if (t.startsWith("...")) return bound(t.slice(3));
  const open = t[0];
  if (open !== "{" && open !== "[") return [];
  const inner = t.slice(1, -1);
  return split(inner, ",").flatMap((element) => {
    const e = element.trim();
    if (!e) return [];
    const withoutDefault = splitFirst(e, "=")?.[0] ?? e;
    if (open === "{" && !e.startsWith("...")) {
      const kv = splitFirst(withoutDefault, ":");
      return bound(kv ? kv[1] : withoutDefault);
    }
    return bound(withoutDefault);
  });
}

type Span = { start: number; end: number };

/**
 * Walks `text`, calling `visit(i, depth)` for every character outside strings, templates, comments
 * and regex literals. Depth counts (), [] and {} (a template's `${` included).
 */
function scan(text: string, visit: (i: number, depth: number) => boolean | void) {
  let depth = 0;
  // Each open template literal remembers the depth its `${` opened at.
  const templates: number[] = [];
  let prev = ""; // the last significant character, to tell a regex from a division
  let i = 0;
  const regexAllowed = () => prev === "" || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev) || /\b(return|typeof|case|in|of|await|yield|void|delete|new)$/.test(text.slice(Math.max(0, i - 8), i).trimEnd());
  const skipString = (q: string) => {
    i++;
    while (i < text.length && text[i] !== q) i += text[i] === "\\" ? 2 : 1;
    i++;
  };
  const skipTemplate = () => {
    // From inside a template, up to its end or the next `${`.
    while (i < text.length) {
      if (text[i] === "\\") i += 2;
      else if (text[i] === "`") {
        i++;
        return;
      } else if (text[i] === "$" && text[i + 1] === "{") {
        templates.push(depth);
        depth++;
        i += 2;
        return;
      } else i++;
    }
  };
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"' || c === "'") {
      skipString(c);
      prev = "a";
      continue;
    }
    if (c === "`") {
      i++;
      skipTemplate();
      prev = "a";
      continue;
    }
    if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      i = close < 0 ? text.length : close + 2;
      continue;
    }
    if (c === "/" && regexAllowed()) {
      i++;
      let inClass = false;
      while (i < text.length && (inClass || text[i] !== "/") && text[i] !== "\n") {
        if (text[i] === "\\") i++;
        else if (text[i] === "[") inClass = true;
        else if (text[i] === "]") inClass = false;
        i++;
      }
      i++;
      while (/[a-z]/.test(text[i] ?? "")) i++;
      prev = "a";
      continue;
    }
    if (c === "}" && templates.length && templates.at(-1) === depth - 1) {
      templates.pop();
      depth--;
      i++;
      skipTemplate();
      prev = "a";
      continue;
    }
    if (visit(i, depth)) return;
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    if (!/\s/.test(c)) prev = c;
    i++;
  }
}

/** The top-level statements of a body printed by oxc: each starts a line with exactly one tab. */
function topLevel(body: string): Span[] {
  const starts: number[] = [];
  scan(body, (i, depth) => {
    if (depth === 0 && body[i] === "\t" && (i === 0 || body[i - 1] === "\n") && !/\s/.test(body[i + 1] ?? " ")) starts.push(i + 1);
  });
  return starts.map((start, k) => {
    const next = starts[k + 1] ?? body.length;
    // The statement ends where the next begins, less the indentation and newline between them.
    let end = next;
    while (end > start && /\s/.test(body[end - 1]!)) end--;
    return { start, end };
  });
}

/** `text` split at `sep` where it stands at depth 0. */
function split(text: string, sep: string): string[] {
  const parts: string[] = [];
  let from = 0;
  scan(text, (i, depth) => {
    if (depth === 0 && text[i] === sep) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  });
  parts.push(text.slice(from));
  return parts;
}

/** `text` split at the first `sep` at depth 0 (an `=` not part of `==`, `=>`, `<=`…), or null. */
function splitFirst(text: string, sep: string): [string, string] | null {
  let at = -1;
  scan(text, (i, depth) => {
    if (depth !== 0 || text[i] !== sep) return;
    if (sep === "=" && (/[=!<>+\-*/%&|^?]/.test(text[i - 1] ?? "") || /[=>]/.test(text[i + 1] ?? ""))) return;
    at = i;
    return true;
  });
  return at < 0 ? null : [text.slice(0, at), text.slice(at + 1)];
}
