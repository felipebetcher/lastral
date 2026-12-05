// Describes a crop of a non-text region (signature, logo, stamp…) with Claude, in pt-BR. The only
// model call of the input phase.
import type { FigureType } from "./engine.ts";
import { MODEL, ai } from "../ai.ts";

export type Figure = {
  type: FigureType;
  /** Short pt-BR description for <figDesc>, e.g. "assinatura manuscrita". */
  description: string;
  /** When the crop is a stamp: its kind and the text read in it (the result becomes <stamp>). */
  stamp: { type: "notarial" | "received" | "other"; text: string } | null;
};

const figureTypes = ["signature", "initials", "seal", "logo", "chart", "photo", "other"] as const;
const stampTypes = ["notarial", "received", "other"] as const;

// Flat and all-required: the simplest shape structured outputs accept, mapped to Figure below.
const schema = {
  type: "object",
  additionalProperties: false,
  required: ["type", "description", "is_stamp", "stamp_type", "stamp_text"],
  properties: {
    type: { type: "string", enum: figureTypes },
    description: { type: "string" },
    is_stamp: { type: "boolean" },
    stamp_type: { type: "string", enum: stampTypes },
    stamp_text: { type: "string" },
  },
};

const system = `You describe one image cropped from a scanned legal document (a contract, an amendment, a power of attorney…). The description goes into a faithful transcription of the document, read later by lawyers and by a search agent.

Return:
- type: signature (a handwritten signature), initials (a short handwritten rubric/initials), seal (an embossed or round seal without readable text), logo, chart, photo, or other.
- description: in Brazilian Portuguese, short (2 to 8 words), lowercase, no final period, saying what it is, not interpreting it. Quote any name or text that identifies it. Examples: assinatura manuscrita; rubrica; logotipo "Construtora Alfa"; gráfico de barras; foto de equipamento; selo em relevo.
- is_stamp: true when the image is an ink stamp with text (a notary's acknowledgment of signatures, an authentication, a "received" stamp with date…). Printed body text or handwriting that merely looks colored is not a stamp.
- stamp_type: notarial for a notary office (tabelião, cartório, reconhecimento de firma, autenticação); received for a receipt stamp (recebido, protocolo); other otherwise. When is_stamp is false, use other.
- stamp_text: when is_stamp is true, every word you can read in the stamp, in reading order, exactly as written, on one line; otherwise an empty string.

Never guess text you cannot read.`;

export async function describeFigure(png: Uint8Array, context: { hint?: FigureType; nearbyText?: string }): Promise<Figure> {
  const notes = [
    context.hint && `The layout analysis classified it as: ${context.hint}.`,
    context.nearbyText && `Text read in or next to it by OCR: ${context.nearbyText}`,
  ].filter(Boolean);
  const response = await ai().messages.create({
    model: MODEL,
    max_tokens: 4000,
    system,
    output_config: { effort: "low", format: { type: "json_schema", schema } },
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: Buffer.from(png).toString("base64") } },
          { type: "text", text: ["Describe this crop.", ...notes].join("\n") },
        ],
      },
    ],
  });
  // A declined or cut-off answer must not fail the whole document: the crop stays, undescribed.
  const text = response.content.find((b) => b.type === "text")?.text;
  if (response.stop_reason !== "end_turn" || !text) {
    console.warn("describeFigure: no description", response.stop_reason);
    return { type: context.hint ?? "other", description: "figura não descrita", stamp: null };
  }
  const out = JSON.parse(text) as {
    type: FigureType;
    description: string;
    is_stamp: boolean;
    stamp_type: NonNullable<Figure["stamp"]>["type"];
    stamp_text: string;
  };
  return {
    type: out.type,
    description: out.description.trim(),
    stamp: out.is_stamp ? { type: out.stamp_type, text: out.stamp_text.trim() } : null,
  };
}
