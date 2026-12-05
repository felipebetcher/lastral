// Describes a crop of a non-text region (signature, logo, stamp…) with Claude, in pt-BR. The only
// model call of the input phase. Implemented together with the PDF engine.
import type { FigureType } from "./engine.ts";

export type Figure = {
  type: FigureType;
  /** Short pt-BR description for <figDesc>, e.g. "assinatura manuscrita". */
  description: string;
  /** When the crop is a stamp: its kind and the text read in it (the result becomes <stamp>). */
  stamp: { type: "notarial" | "received" | "other"; text: string } | null;
};

export async function describeFigure(_png: Uint8Array, _context: { hint?: FigureType; nearbyText?: string }): Promise<Figure> {
  throw new Error("describeFigure is not implemented yet");
}
