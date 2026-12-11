import { describe, expect, it } from "vitest";
import {
  type EffectApiClient,
  EffectApiError,
  type RequestOptions,
} from "./client.js";
import { runTool, setConsoleUrl } from "./result.js";
import {
  buildBulkBody,
  bulkRunCostLamports,
  createResultTracker,
  submitJob,
} from "./tools/jobs.js";

describe("createResultTracker", () => {
  const fakeResultsApi = (taskIds: string[]) => {
    const offsetsRequested: number[] = [];
    const client = {
      request: async (_path: string, options: RequestOptions = {}) => {
        const limit = Number(options.query?.limit);
        const offset = Number(options.query?.offset);
        offsetsRequested.push(offset);
        return {
          results: taskIds
            .slice(offset, offset + limit)
            .map((taskId) => ({ taskId, input: {} })),
        };
      },
    } as unknown as EffectApiClient;
    return { client, offsetsRequested };
  };

  const idsFrom = (start: number, count: number): string[] =>
    Array.from({ length: count }, (_unused, position) =>
      `task-${String(start + count - position).padStart(5, "0")}`,
    );

  it("finds an answer to an old task that sits past the first page", async () => {
    const answered = idsFrom(301, 1200);
    const api = fakeResultsApi(answered);
    const tracker = createResultTracker(api.client);
    expect(await tracker.fetchNew("job", answered.length)).toHaveLength(1200);

    answered.push("task-00001");
    const fresh = await tracker.fetchNew("job", answered.length);
    expect(fresh.map((row) => row.taskId)).toEqual(["task-00001"]);
  });

  it("makes no request once every completed task has been returned", async () => {
    const api = fakeResultsApi(idsFrom(1, 3));
    const tracker = createResultTracker(api.client);
    await tracker.fetchNew("job", 3);
    api.offsetsRequested.length = 0;

    expect(await tracker.fetchNew("job", 3)).toEqual([]);
    expect(api.offsetsRequested).toEqual([]);
  });

  it("stops paging as soon as the completed count is accounted for", async () => {
    const answered = idsFrom(1, 2500);
    const api = fakeResultsApi(answered);
    const tracker = createResultTracker(api.client);
    await tracker.fetchNew("job", answered.length);
    api.offsetsRequested.length = 0;

    answered.unshift("task-99999");
    expect(await tracker.fetchNew("job", answered.length)).toHaveLength(1);
    expect(api.offsetsRequested).toEqual([0]);
  });
});

describe("bulkRunCostLamports", () => {
  it("multiplies the per-row estimate by the workers per row", () => {
    expect(bulkRunCostLamports("0.1", 15)).toBe(1_500_000n);
  });

  it("keeps sub-lamport precision out of the result", () => {
    expect(bulkRunCostLamports("0.000001", 3)).toBe(3n);
  });

  it("handles runs far above the safe integer range", () => {
    expect(bulkRunCostLamports("100000", 10_000)).toBe(1_000_000_000_000_000n);
  });
});

describe("buildBulkBody", () => {
  const base = { templateId: "abc", reward: "0.05", maxTasks: 15 };

  it("serializes JSON rows into the csv field", () => {
    const body = buildBulkBody({
      ...base,
      rows: [{ imageUrl: "a.png" }, { imageUrl: "b.png" }],
    });
    expect(body.csv).toBe('"imageUrl"\n"a.png"\n"b.png"');
  });

  it("defaults uniqueWorker to true, which is the point of a bulk run", () => {
    expect(buildBulkBody({ ...base, rows: [{ item: "x" }] }).uniqueWorker).toBe(
      true,
    );
  });

  it("respects an explicit uniqueWorker: false", () => {
    const body = buildBulkBody({
      ...base,
      rows: [{ item: "x" }],
      uniqueWorker: false,
    });
    expect(body.uniqueWorker).toBe(false);
  });

  it("passes raw CSV through untouched", () => {
    const csv = "item\nx\ny";
    expect(buildBulkBody({ ...base, csv }).csv).toBe(csv);
  });

  it("rejects rows and csv together", () => {
    expect(() =>
      buildBulkBody({ ...base, rows: [{ item: "x" }], csv: "item\nx" }),
    ).toThrow(/either 'rows' or 'csv'/);
  });

  it("rejects a run with no rows at all", () => {
    expect(() => buildBulkBody({ ...base, csv: "   " })).toThrow(/'rows'/);
  });

  it("omits optional fields the caller did not set", () => {
    const body = buildBulkBody({ ...base, rows: [{ item: "x" }] });
    expect(body).not.toHaveProperty("name");
    expect(body).not.toHaveProperty("capability");
    expect(body).not.toHaveProperty("timeLimitSeconds");
  });
});

describe("runTool error reporting", () => {
  it("keeps the jobs a partial bulk run already created and charged", async () => {
    const partialRun = {
      batchId: "01K",
      created: 12,
      jobs: [{ id: "01J" }],
      failedRow: 12,
      error: { code: "insufficient_credits", message: "out of credits" },
    };
    const result = await runTool(() => {
      throw new EffectApiError(
        402,
        "insufficient_credits",
        "out of credits",
        partialRun,
      );
    });

    expect(result.isError).toBe(true);
    const [{ text }] = result.content;
    expect(text).toContain("insufficient_credits");
    expect(text).toContain('"batchId": "01K"');
    expect(text).toContain('"created": 12');
    expect(text).not.toContain('"error"');
  });

  it("points a flat balance at the console once one is configured", async () => {
    setConsoleUrl("https://api.effect.ai/");
    const result = await runTool(() => {
      throw new EffectApiError(402, "insufficient_credits", "out of credits", {
        error: { code: "insufficient_credits", message: "out of credits" },
      });
    });

    const [{ text }] = result.content;
    expect(text).toContain("https://api.effect.ai/");
  });

  it("reports a plain failure without a partial section", async () => {
    const result = await runTool(() => {
      throw new EffectApiError(404, "not_found", "Job not found.", {
        error: { code: "not_found", message: "Job not found." },
      });
    });

    expect(result.content[0].text).not.toContain("already created and charged");
  });
});

describe("runTool timeout reporting", () => {
  it("explains a timed-out request instead of echoing the DOMException", async () => {
    const result = await runTool(() => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("did not answer");
    expect(result.content[0].text).toContain("EFFECT_API_URL");
  });
});

describe("submitJob idempotency", () => {
  const fakeClient = () => {
    const calls: { path: string; options: RequestOptions }[] = [];
    const client = {
      request: async (path: string, options: RequestOptions = {}) => {
        calls.push({ path, options });
        return { id: "01J" };
      },
    } as unknown as EffectApiClient;
    return { client, calls };
  };
  const config = { apiUrl: "http://api.test", apiKey: "eff_live_test" };
  const body = {
    type: "constant",
    templateId: "t",
    reward: "0.05",
    maxTasks: 3,
    data: { question: "x" },
  };

  it("sends the same key for the same body", async () => {
    const { client, calls } = fakeClient();
    await submitJob(client, config, body);
    await submitJob(client, config, { ...body });
    const keys = calls.map((call) => call.options.headers?.["Idempotency-Key"]);
    expect(keys[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(keys[1]).toBe(keys[0]);
  });

  it("sends a different key when any argument differs", async () => {
    const { client, calls } = fakeClient();
    await submitJob(client, config, body);
    await submitJob(client, config, { ...body, maxTasks: 4 });
    await submitJob(client, config, { ...body, name: "second run" });
    const keys = new Set(
      calls.map((call) => call.options.headers?.["Idempotency-Key"]),
    );
    expect(keys.size).toBe(3);
  });
});
