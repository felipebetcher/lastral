// One QuickJS context in a Bun Worker: the VM of one agent (a matter's lead or one of its tasks).
// It stays open across scripts, so what one script declares at its top the
// next reads. Every host function is a promise answered by the parent over messages; nothing else
// reaches out of it. A loop that never awaits, or a heap past its bound, stops the VM: it says it is
// dead and the parent ends it.
import { getQuickJS, type QuickJSContext, type QuickJSDeferredPromise, type QuickJSHandle, type QuickJSRuntime } from "quickjs-emscripten";

export type OpenRequest = { type: "open"; methods: string[]; memoryBytes: number; stretchMs: number };
/** `js` evaluates to an async function of the API; `names`, the globals it declares. */
export type EvalRequest = { type: "eval"; eval: number; js: string; names: string[] };
export type CallMessage = { type: "call"; eval: number; id: number; method: string; args: string };
export type ReplyMessage = { type: "reply"; id: number; ok: boolean; value?: string; error?: string };
export type DoneMessage = { type: "done"; eval: number; ok: boolean; value?: unknown; error?: string; logs: string[] };
export type OpenedMessage = { type: "opened" } | { type: "dead"; error: string };

declare const self: Worker;

const QuickJS = await getQuickJS();
const heap = () => ((QuickJS as any).module.HEAPU8 as Uint8Array).length;

const maxLogLines = 1000;
const maxLogChars = 200_000;

type Vm = {
  runtime: QuickJSRuntime;
  vm: QuickJSContext;
  pending: Map<number, QuickJSDeferredPromise>;
  logs: Map<number, { lines: string[]; chars: number }>;
  stretch: number;
  stopped: string | null;
};
let current: Vm | null = null;

self.onmessage = (e: MessageEvent<OpenRequest | EvalRequest | ReplyMessage>) => {
  const m = e.data;
  if (m.type === "open") open(m);
  else if (m.type === "eval") void run(m);
  else answer(m);
};

function drain(v: Vm) {
  v.stretch = Date.now();
  const r = v.runtime.executePendingJobs();
  if (!r.error) return;
  if (v.stopped) return die(v.stopped);
  // A job that threw outside any script's promise: nobody awaits it.
  r.error.dispose();
}

function die(error: string) {
  self.postMessage({ type: "dead", error } satisfies OpenedMessage);
  current = null;
}

function answer(m: ReplyMessage) {
  const v = current;
  const d = v?.pending.get(m.id);
  if (!v || !d) return;
  v.pending.delete(m.id);
  if (m.ok) {
    const h = v.vm.newString(m.value ?? "null");
    d.resolve(h);
    h.dispose();
  } else {
    const err = v.vm.newError(m.error ?? "error");
    d.reject(err);
    err.dispose();
  }
  drain(v);
}

// What every script is handed: one function per method (`ns.name` methods grouped in a frozen
// namespace object) and `console.log`, bound to that script so the parent knows whose call it
// answers. A RegExp crosses as { $regexp, flags }, since JSON would drop it.
function prelude(methods: string[]) {
  const spaces: Record<string, string[]> = {};
  const globals: string[] = [];
  for (const m of methods) {
    const [space, name] = m.split(".");
    if (name) (spaces[space!] ??= []).push(name);
    else globals.push(space!);
  }
  const fn = (m: string) => `(...a) => __call(n, ${JSON.stringify(m)}, __send(a)).then((r) => JSON.parse(r))`;
  const entries = Object.entries(spaces).map(([space, names]) => `${space}: Object.freeze({ ${names.map((x) => `${x}: ${fn(`${space}.${x}`)}`).join(", ")} })`);
  for (const g of globals) entries.push(`${g}: ${fn(g)}`);
  return `
    const __send = (a) => JSON.stringify(a, (k, v) => (v instanceof RegExp ? { $regexp: v.source, flags: v.flags } : v));
    const __show = (v) => typeof v === "string" ? v : (() => { try { return JSON.stringify(v, null, 2); } catch { return String(v); } })();
    globalThis.__api = (n) => {
      const log = (...a) => __log(n, a.map(__show).join(" "));
      return Object.freeze({ ${entries.join(", ")}, console: Object.freeze({ log, info: log, warn: log, error: log }) });
    };
    const __unset = Symbol("unset");
    const __values = new Map();
    // A name a script declares at its top lives here, for every later script; read before it is set, it says so.
    globalThis.__declare = (names) => {
      for (const name of names) {
        if (__values.has(name)) continue;
        __values.set(name, __unset);
        Object.defineProperty(globalThis, name, {
          configurable: false,
          enumerable: true,
          get() {
            const value = __values.get(name);
            if (value === __unset) throw new ReferenceError(name + " was declared by an earlier call that ended before setting it.");
            return value;
          },
          set(v) { __values.set(name, v); },
        });
      }
    };
`;
}

function describe(vm: QuickJSContext, h: QuickJSHandle): string {
  const e = vm.dump(h) as { name?: string; message?: string } | string;
  h.dispose();
  // Its stack would name lines of the compiled code, not of what the model wrote.
  if (typeof e === "object" && e) return `${e.name ?? "Error"}: ${e.message ?? ""}`;
  return String(e);
}

function open(req: OpenRequest) {
  const startHeap = heap();
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(req.memoryBytes);
  runtime.setMaxStackSize(1024 * 1024);
  const vm = runtime.newContext();
  const v: Vm = { runtime, vm, pending: new Map(), logs: new Map(), stretch: Date.now(), stopped: null };
  runtime.setInterruptHandler(() => {
    if (heap() - startHeap > req.memoryBytes * 2) v.stopped = `The VM used more than ${Math.round(req.memoryBytes / 2 ** 20)} MB and was stopped; its variables are lost.`;
    else if (Date.now() - v.stretch > req.stretchMs) v.stopped = `Code ran ${req.stretchMs / 1000} s without awaiting anything and the VM was stopped; its variables are lost.`;
    return v.stopped !== null;
  });
  let next = 0;
  const call = vm.newFunction("__call", (evalH, methodH, argsH) => {
    const id = next++;
    const d = vm.newPromise();
    v.pending.set(id, d);
    self.postMessage({ type: "call", eval: vm.getNumber(evalH), id, method: vm.getString(methodH), args: vm.getString(argsH) } satisfies CallMessage);
    return d.handle;
  });
  vm.setProp(vm.global, "__call", call);
  call.dispose();
  const log = vm.newFunction("__log", (evalH, textH) => {
    const l = v.logs.get(vm.getNumber(evalH));
    if (!l) return;
    const line = vm.getString(textH);
    if (l.lines.length < maxLogLines && l.chars < maxLogChars) {
      l.lines.push(line.slice(0, maxLogChars - l.chars));
      l.chars += line.length;
    } else if (l.lines.at(-1) !== "…") l.lines.push("…");
  });
  vm.setProp(vm.global, "__log", log);
  log.dispose();
  current = v;
  const r = vm.evalCode(prelude(req.methods), "prelude.js");
  if (r.error) return die(describe(vm, r.error));
  r.value.dispose();
  self.postMessage({ type: "opened" } satisfies OpenedMessage);
}

async function run(req: EvalRequest) {
  const v = current;
  if (!v) return self.postMessage({ type: "done", eval: req.eval, ok: false, error: "The VM is not open.", logs: [] } satisfies DoneMessage);
  const logs = { lines: [] as string[], chars: 0 };
  v.logs.set(req.eval, logs);
  const finish = (m: { ok: boolean; value?: unknown; error?: string }) => {
    v.logs.delete(req.eval);
    self.postMessage({ type: "done", eval: req.eval, logs: logs.lines, ...m } satisfies DoneMessage);
  };
  v.stretch = Date.now();
  const started = v.vm.evalCode(`__declare(${JSON.stringify(req.names)});\n(${req.js})(__api(${req.eval}))`, `call-${req.eval}.js`);
  drain(v);
  if (current !== v) return;
  if (started.error) return finish({ ok: false, error: v.stopped ?? describe(v.vm, started.error) });
  const settled = v.vm.resolvePromise(started.value);
  started.value.dispose();
  drain(v);
  const result = await settled;
  if (current !== v) return;
  if (result.error) return finish({ ok: false, error: describe(v.vm, result.error) });
  const value = v.vm.dump(result.value);
  result.value.dispose();
  finish({ ok: true, value });
}
