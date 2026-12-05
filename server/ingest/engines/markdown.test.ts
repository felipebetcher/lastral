import { expect, test } from "bun:test";
import type { EngineInput } from "../engine.ts";
import { markdownEngine } from "./markdown.ts";

test("markdown: the text as written, with normalized line endings", async () => {
  const bytes = new TextEncoder().encode("﻿# Nota\r\n\r\nTexto com \\_\\_ campo.\r\n\r\n\r\n");
  const input = { bytes, name: "nota.md", ext: "md", mime: "text/markdown" } as EngineInput;
  expect(markdownEngine.accepts("txt", "text/plain")).toBe(true);
  expect(markdownEngine.accepts("pdf", "application/pdf")).toBe(false);
  const t = await markdownEngine.translate(input);
  expect(t.markdown).toBe("# Nota\n\nTexto com \\_\\_ campo.");
  expect(t.pages).toBeNull();
});
