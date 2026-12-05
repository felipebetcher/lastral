// Each agent (a matter's lead, or one of its tasks) has one persistent VM: what a call declares at
// its top stays for every later call, across turns. A VM is dropped after `idleMs` unused or when
// more than `live` are open (least recently used first), and when the server restarts; the first
// call after that is told so.
import { compile } from "./compile.ts";
import { Vm, type HostFn, type Outcome } from "./vm.ts";

export const sessionLimits = { idleMs: 30 * 60_000, live: 24 };

type Session = { key: string; vm: Vm; host: { fn: HostFn | null }; used: number; idle?: ReturnType<typeof setTimeout> };

const sessions = new Map<string, Session>();

export type Ran = Outcome & { reset: boolean };

/**
 * Runs `code` in the VM of agent `key`, whose host functions are answered by `host` for this call.
 * `methods` are the names of the host functions (`ns.name` for a namespace); `hadCalls`, whether
 * this agent ran code before (so a fresh VM means its variables were lost).
 */
export async function runCode(key: string, methods: string[], host: HostFn, code: string, hadCalls: boolean): Promise<Ran> {
  const api = [...new Set(methods.map((m) => m.split(".")[0]!)), "console"];
  const compiled = compile(code, api);
  if (!compiled.ok) return { ok: false, error: `The code does not parse; nothing ran.\n${compiled.error}`, logs: [], reset: false };
  const { s, fresh } = await sessionOf(key, methods);
  const reset = fresh && hadCalls;
  s.used = Date.now();
  clearTimeout(s.idle);
  s.host.fn = host;
  try {
    return { ...(await s.vm.run(compiled.js, compiled.names)), reset };
  } finally {
    s.host.fn = null;
    s.used = Date.now();
    s.idle = setTimeout(() => endSession(key, "idle"), sessionLimits.idleMs);
    s.idle.unref?.();
  }
}

async function sessionOf(key: string, methods: string[]): Promise<{ s: Session; fresh: boolean }> {
  const had = sessions.get(key);
  if (had && !had.vm.ended) return { s: had, fresh: false };
  if (had) sessions.delete(key);
  if (sessions.size >= sessionLimits.live) {
    const [oldest] = [...sessions.values()].sort((a, b) => a.used - b.used);
    if (oldest) endSession(oldest.key, "Too many VMs were open; this one was the least recently used.");
  }
  const host: Session["host"] = { fn: null };
  const vm = await Vm.open(methods, (method, args) => {
    if (!host.fn) return Promise.reject(new Error("No call is running: a function kept from an earlier call cannot reach the tools after it ended."));
    return host.fn(method, args);
  });
  const s: Session = { key, vm, host, used: Date.now() };
  sessions.set(key, s);
  return { s, fresh: true };
}

export function endSession(key: string, why: string) {
  const s = sessions.get(key);
  if (!s) return;
  sessions.delete(key);
  clearTimeout(s.idle);
  s.vm.end(why);
}
