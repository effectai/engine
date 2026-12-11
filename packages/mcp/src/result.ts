import { EffectApiError } from "./client.js";

let consoleUrl: string | undefined;

export const setConsoleUrl = (url: string): void => {
  consoleUrl = url;
};

export type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

export const jsonResult = (data: unknown): ToolResult => ({
  content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
});

export const errorResult = (text: string): ToolResult => ({
  content: [{ type: "text", text }],
  isError: true,
});

const partialPayload = (body: unknown): string | undefined => {
  if (!body || typeof body !== "object" || Array.isArray(body))
    return undefined;
  const rest = Object.fromEntries(
    Object.entries(body as Record<string, unknown>).filter(
      ([field]) => field !== "error",
    ),
  );
  return Object.keys(rest).length ? JSON.stringify(rest, null, 2) : undefined;
};

const describeError = (err: unknown): string => {
  if (err instanceof EffectApiError) {
    let text = `Effect API error ${err.status} (${err.code}): ${err.message}`;
    if (err.code === "insufficient_credits")
      text +=
        "\nCredit top-ups are currently manual. Tell the user they can check " +
        "their balance and start a top-up in the Effect console" +
        (consoleUrl ? ` at ${consoleUrl}` : "") +
        ", then retry.";
    if (err.code === "rate_limited")
      text +=
        "\nThe API allows 120 requests per minute per key. Wait before retrying.";
    const partial = partialPayload(err.body);
    if (partial)
      text += `\nWork completed before the failure (already created and charged):\n${partial}`;
    return text;
  }
  if (err instanceof Error && err.name === "TimeoutError")
    return (
      "The Effect API did not answer before the request timed out. Check " +
      "EFFECT_API_URL with get_api_health, or try again."
    );
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
};

export const runTool = async (
  operation: () => Promise<unknown>,
): Promise<ToolResult> => {
  try {
    return jsonResult(await operation());
  } catch (err) {
    return errorResult(describeError(err));
  }
};
