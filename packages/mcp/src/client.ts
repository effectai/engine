export class EffectApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: unknown;

  constructor(status: number, code: string, message: string, body?: unknown) {
    super(message);
    this.name = "EffectApiError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean | undefined>;
  retryOnNetworkError?: boolean;
  timeoutMs?: number;
};

export const DEFAULT_TIMEOUT_MS = 30_000;

export class EffectApiClient {
  readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(baseUrl: string, apiKey: string) {
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
  }

  async request<ResponseShape>(
    path: string,
    options: RequestOptions = {},
  ): Promise<ResponseShape> {
    const url = new URL(`${this.baseUrl}/v1${path}`);
    for (const [name, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }

    const init: RequestInit = {
      method: options.method ?? "GET",
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        ...(options.body !== undefined
          ? { "content-type": "application/json" }
          : {}),
        ...options.headers,
      },
      body:
        options.body !== undefined ? JSON.stringify(options.body) : undefined,
    };

    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let response: globalThis.Response;
    try {
      response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (networkError) {
      const timedOut =
        networkError instanceof Error && networkError.name === "TimeoutError";
      if (timedOut || !options.retryOnNetworkError) throw networkError;
      response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
    }

    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text };
    }

    if (!response.ok) {
      const errorBody = (
        parsed as { error?: { code?: string; message?: string } }
      ).error;
      throw new EffectApiError(
        response.status,
        errorBody?.code ?? "http_error",
        errorBody?.message ?? `HTTP ${response.status} from ${url.pathname}`,
        parsed,
      );
    }
    return parsed as ResponseShape;
  }
}
