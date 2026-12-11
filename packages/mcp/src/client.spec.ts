import { afterEach, describe, expect, it, vi } from "vitest";
import { EffectApiClient } from "./client.js";

const hangingFetch = () =>
  vi.fn(
    (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal?.reason),
        );
      }),
  );

describe("EffectApiClient timeouts and retries", () => {
  const client = new EffectApiClient("http://api.test", "eff_live_test");

  afterEach(() => vi.unstubAllGlobals());

  it("aborts a request that never answers", async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      client.request("/account", { timeoutMs: 20 }),
    ).rejects.toMatchObject({ name: "TimeoutError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry a timeout even when retries are allowed", async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      client.request("/account", { timeoutMs: 20, retryOnNetworkError: true }),
    ).rejects.toMatchObject({ name: "TimeoutError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries an instant network failure once, on a fresh signal", async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      signals.push(init?.signal);
      if (signals.length === 1) throw new TypeError("fetch failed");
      return new Response('{"ok":true}', { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      client.request("/account", { retryOnNetworkError: true }),
    ).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(signals[1]).not.toBe(signals[0]);
  });

  it("does not retry a network failure unless asked to", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(client.request("/account")).rejects.toThrow("fetch failed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
