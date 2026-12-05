// Markdown notes and plain text: the transcription is the text as written (docs/design.md, section 4).
import type { Engine } from "../engine.ts";

export const markdownEngine: Engine = {
  name: "markdown",
  accepts: (ext) => ext === "md" || ext === "txt",
  async translate({ bytes }) {
    const text = new TextDecoder().decode(bytes).replace(/^﻿/, "").replace(/\r\n?/g, "\n").trimEnd();
    return { markdown: text, parts: [], words: [], pageImages: [], pages: null, children: [] };
  },
};
