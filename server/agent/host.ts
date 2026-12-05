// The host functions run_code reaches, by name, each answered with one tool context. A ToolError is
// the tool's answer to the agent; anything else is logged and reported as an internal failure.
import type { HostFn } from "./repl/vm.ts";
import { cite } from "./tools/cite.ts";
import { ToolError, type ToolContext } from "./tools/context.ts";
import { grep, type Pattern } from "./tools/grep.ts";
import { read, type ReadOpts } from "./tools/read.ts";
import { tree } from "./tools/tree.ts";
import { editWork, writeWork } from "./tools/work.ts";

export type TaskApi = {
  start(t: { title: string; brief: string; scope?: string[]; effort?: string }): Promise<unknown>;
  wait(ids?: string[]): Promise<unknown>;
  send(id: string, message: string): Promise<unknown>;
  cancel(id: string): Promise<unknown>;
};

export const libraryMethods = ["tree", "read", "grep", "cite", "write", "edit"];
export const taskMethods = ["task.start", "task.wait", "task.send", "task.cancel"];

export function hostFor(c: ToolContext, tasks: TaskApi | null): HostFn {
  const methods: Record<string, (args: any[]) => Promise<unknown>> = {
    tree: ([path, opts]) => tree(c, path, opts),
    read: ([target, opts]) => read(c, target, opts as ReadOpts),
    grep: ([pattern, opts]) => grep(c, pattern as Pattern, opts),
    cite: ([path, quote]) => cite(c, path, quote),
    write: ([path, content, opts]) => writeWork(c, path, content, opts),
    edit: ([path, change]) => editWork(c, path, change),
  };
  if (tasks) {
    methods["task.start"] = ([t]) => tasks.start(t);
    methods["task.wait"] = ([ids]) => tasks.wait(ids);
    methods["task.send"] = ([id, message]) => tasks.send(id, message);
    methods["task.cancel"] = ([id]) => tasks.cancel(id);
  }
  return async (method, args) => {
    const m = methods[method];
    if (!m) throw new Error(`${method} is not available here.`);
    if (!c.tools.includes(method)) c.tools.push(method);
    try {
      return await m(args);
    } catch (e) {
      if (e instanceof ToolError) throw e;
      console.error(`agent tool ${method} failed`, e);
      throw new Error(`${method} failed inside the platform: ${(e as Error).message}`);
    }
  };
}
