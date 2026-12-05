// Claude on Bedrock. Opus 5.5 is reachable only through the Mantle endpoint in the hackathon account.
import { AnthropicBedrockMantle } from "@anthropic-ai/bedrock-sdk";
import { env } from "./env.ts";

export const MODEL = "anthropic.claude-opus-5-5";

let client: AnthropicBedrockMantle | undefined;
export function ai(): AnthropicBedrockMantle {
  return (client ??= new AnthropicBedrockMantle({ awsRegion: env.region }));
}
