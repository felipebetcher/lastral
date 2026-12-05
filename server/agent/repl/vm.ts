// A VM: one QuickJS context in a Bun Worker (`worker.ts`), reached only through `host`, which the
// worker calls by method name with JSON arguments. Past a script's wall time the worker is ended.
import type { CallMessage, DoneMessage, EvalRequest, OpenRequest, OpenedMessage, ReplyMessage } from "./worker.ts";

export type Outcome = { ok: true; value: unknown; logs: string[] } | { ok: false; error: string; logs: string[] };
export type HostFn = (method: string, args: unknown[]) => Promise<unknown>;

export const limits = { wallMs: 5 * 60_000, memoryBytes: 64 * 2 ** 20, stretchMs: 20_000 };

export class Vm {
  private next = 1;
  private running = new Map<number, (o: Outcome) => void>();
  private opened: Promise<void>;
  /** Why it ended, once it has. */
  ended: string | null = null;

  private constructor(
    private worker: Worker,
    private host: HostFn,
    methods: string[],
  ) {
    this.opened = new Promise((resolve, reject) => {
      worker.onerror = (e) => this.end(`The VM failed: ${e.message}`);
      worker.onmessage = async (e: MessageEvent<CallMessage | DoneMessage | OpenedMessage>) => {
        const m = e.data;
        if (m.type === "opened") return resolve();
        if (m.type === "dead") {
          reject(new Error(m.error));
          return this.end(m.error);
        }
        if (m.type === "done") {
          const settle = this.running.get(m.eval);
          this.running.delete(m.eval);
          return settle?.(m.ok ? { ok: true, value: m.value ?? null, logs: m.logs } : { ok: false, error: m.error ?? "error", logs: m.logs });
        }
        const reply = await this.host(m.method, JSON.parse(m.args) as unknown[]).then(
          (value): ReplyMessage => ({ type: "reply", id: m.id, ok: true, value: JSON.stringify(value ?? null) }),
          (err): ReplyMessage => ({ type: "reply", id: m.id, ok: false, error: (err as Error).message }),
        );
        if (!this.ended) worker.postMessage(reply);
      };
    });
    worker.postMessage({ type: "open", methods, memoryBytes: limits.memoryBytes, stretchMs: limits.stretchMs } satisfies OpenRequest);
  }

  static async open(methods: string[], host: HostFn): Promise<Vm> {
    const vm = new Vm(new Worker(new URL("./worker.ts", import.meta.url).href), host, methods);
    await vm.opened;
    return vm;
  }

  /** Runs `js` (JavaScript evaluating to an async function of the API), declaring `names` as globals. */
  run(js: string, names: string[], wallMs = limits.wallMs): Promise<Outcome> {
    const id = this.next++;
    return new Promise<Outcome>((resolve) => {
      if (this.ended) return resolve({ ok: false, error: this.ended, logs: [] });
      const timer = setTimeout(() => this.end(`A call ran past ${Math.round(wallMs / 1000)} s and the VM was stopped; its variables are lost.`), wallMs);
      this.running.set(id, (o) => {
        clearTimeout(timer);
        resolve(o);
      });
      this.worker.postMessage({ type: "eval", eval: id, js, names } satisfies EvalRequest);
    });
  }

  end(why: string) {
    if (this.ended) return;
    this.ended = why;
    this.worker.terminate();
    for (const settle of this.running.values()) settle({ ok: false, error: why, logs: [] });
    this.running.clear();
  }
}
