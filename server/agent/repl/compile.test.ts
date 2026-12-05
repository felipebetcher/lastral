import { expect, test } from "bun:test";
import { bound, compile } from "./compile.ts";

test("top-level declarations become the VM's globals; the last expression is the value", () => {
  const out = compile(
    `// Lendo
const { a, b: [c] = [] } = await read("x") as any;
let y: number, z = 2
function f(x: string) { return \`a
\${x}
	b\` }
class K {}
const re = /a\\/b;/i, w = 1 >= 2;
await grep(/x/, { in: "library" })
// trailing comment`,
    ["read", "grep"],
  );
  if (!out.ok) throw new Error(out.error);
  expect(out.names).toEqual(["a", "c", "y", "z", "f", "K", "re", "w"]);
  expect(out.js).toContain('({ a, b: [c] = [] } = await read("x"));');
  expect(out.js).toContain("(y = undefined, z = 2);");
  expect(out.js).toContain("globalThis.f = f;");
  expect(out.js).toContain("K = class K {};");
  expect(out.js).toContain('return (await grep(/x/, { in: "library" }));');
  expect(out.js.startsWith("async ({ read, grep }) =>")).toBe(true);
});

test("an explicit return works, and a syntax error is reported", () => {
  const ok = compile("const x = 1;\nreturn x + 1;", []);
  expect(ok.ok && ok.js.includes("return x + 1;")).toBe(true);
  expect(compile("const = ;", []).ok).toBe(false);
});

test("binding patterns name what they declare", () => {
  expect(bound("{ a, b: { c }, d = 1, ...e }")).toEqual(["a", "c", "d", "e"]);
  expect(bound("[x, , [y], ...z]")).toEqual(["x", "y", "z"]);
});
