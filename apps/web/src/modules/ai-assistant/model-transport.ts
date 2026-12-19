export type ModelCompletionRequest = Readonly<{ system: string; input: string }>;

/** Trusted transport adapter. The client validates its returned JSON text in the same way. */
export interface ModelAdapter {
  complete(request: ModelCompletionRequest, signal?: AbortSignal): Promise<string>;
}

export type OpenAiCompatibleOptions = Readonly<{
  endpoint: string;
  key?: string;
  model: string;
}>;

export type ModelClientErrorCode =
  | "invalid-configuration"
  | "invalid-input"
  | "request-failed"
  | "http-error"
  | "invalid-response"
  | "response-too-large"
  | "timeout"
  | "aborted";

const ERRORS: Readonly<Record<ModelClientErrorCode, string>> = {
  "invalid-configuration": "The model address, name, or temporary key is invalid.",
  "invalid-input": "The selected data is missing, invalid, or too large.",
  "request-failed": "The model request could not be completed.",
  "http-error": "The model endpoint returned an HTTP error.",
  "invalid-response": "The model response did not match the requested format.",
  "response-too-large": "The model response exceeded the size limit.",
  timeout: "The model request timed out.",
  aborted: "The model request was cancelled.",
};

export class ModelClientError extends Error {
  constructor(
    readonly code: ModelClientErrorCode,
    readonly status?: number,
  ) {
    super(ERRORS[code]);
    this.name = "ModelClientError";
  }
}

export const MAX_MODEL_RESPONSE_BYTES = 512 * 1024;

export function completionUrl(address: string): URL {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    throw new ModelClientError("invalid-configuration");
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new ModelClientError("invalid-configuration");
  const pathway = url.pathname.replace(/\/+$/, "");
  if (!pathway.endsWith("/chat/completions"))
    url.pathname = (pathway || "/v1") + "/chat/completions";
  return url;
}

/** Read at most the allowed number of bytes, including endpoints without Content-Length. */
async function readResponse(response: Response): Promise<unknown> {
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) > MAX_MODEL_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new ModelClientError("response-too-large");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new ModelClientError("invalid-response");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_MODEL_RESPONSE_BYTES) {
        await reader.cancel();
        throw new ModelClientError("response-too-large");
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return JSON.parse(chunks.join("")) as unknown;
  } catch (error) {
    if (error instanceof ModelClientError) throw error;
    // Cancel a malformed UTF-8 stream as well as rejecting the data.
    await reader.cancel().catch(() => undefined);
    throw new ModelClientError("invalid-response");
  } finally {
    reader.releaseLock();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assistantJson(payload: unknown): string {
  if (!isRecord(payload) || !Array.isArray(payload.choices) || payload.choices.length !== 1)
    throw new ModelClientError("invalid-response");
  const choice: unknown = payload.choices[0];
  if (!isRecord(choice) || (choice.finish_reason !== undefined && choice.finish_reason !== "stop"))
    throw new ModelClientError("invalid-response");
  const message = choice.message;
  if (
    !isRecord(message) ||
    message.role !== "assistant" ||
    typeof message.content !== "string" ||
    message.function_call != null ||
    message.refusal != null ||
    (message.tool_calls != null &&
      !(Array.isArray(message.tool_calls) && message.tool_calls.length === 0))
  )
    throw new ModelClientError("invalid-response");
  return message.content;
}

export function createOpenAiCompatibleAdapter(options: OpenAiCompatibleOptions): ModelAdapter {
  if (
    typeof options.endpoint !== "string" ||
    typeof options.model !== "string" ||
    (options.key !== undefined && typeof options.key !== "string")
  )
    throw new ModelClientError("invalid-configuration");
  const url = completionUrl(options.endpoint);
  const model = options.model.trim();
  const key = options.key?.trim();
  if (!model || (key && !/^[!-~]+$/.test(key))) throw new ModelClientError("invalid-configuration");

  async function complete(
    { system, input }: ModelCompletionRequest,
    signal?: AbortSignal,
  ): Promise<string> {
    if (signal?.aborted) throw new ModelClientError("aborted");
    try {
      const response = await fetch(url, {
        method: "POST",
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(key ? { Authorization: "Bearer " + key } : {}),
        },
        body: JSON.stringify({
          model,
          stream: false,
          messages: [
            { role: "system", content: system },
            { role: "user", content: input },
          ],
        }),
        signal,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new ModelClientError("http-error", response.status);
      }
      return assistantJson(await readResponse(response));
    } catch (error) {
      if (signal?.aborted) throw new ModelClientError("aborted");
      if (error instanceof ModelClientError) throw error;
      // Keep URLs, credentials, workbook contents, response bodies and raw errors out of diagnostics.
      throw new ModelClientError("request-failed");
    }
  }
  return { complete };
}
