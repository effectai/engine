import { createHash, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EffectApiClient } from "../client.js";
import type { McpConfig } from "../config.js";
import { rowsToCsv } from "../csv.js";
import { errorResult, runTool } from "../result.js";
import { effectToLamports, lamportsToEffect } from "../units.js";

type EstimateResponse = {
  type: string;
  taskCount: number;
  rewardPerTask: string;
  cost: string;
  currency: string;
  balance: string;
  sufficient: boolean;
};

export type JobView = {
  id: string;
  name: string;
  type: string;
  status: string;
  templateId: string;
  reward: string;
  taskCount: number;
  uniqueWorker: boolean;
  batch: { id: string; index: number; size: number } | null;
  createdAt: number;
  tasks: {
    queued: number;
    active: number;
    completed: number;
    cancelled: number;
    failed: number;
  };
  credits: {
    currency: string;
    reserved: string;
    consumed: string;
    refunded: string;
    remaining: string;
  };
};

type JobListResponse = {
  jobs: JobView[];
  total: number;
  limit: number;
  offset: number;
};

type ResultRow = {
  taskId: string;
  submittedAt?: number;
  worker?: string;
  input: unknown;
  result?: string;
};

type ResultsResponse = {
  jobId: string;
  count: number;
  total: number;
  limit: number;
  offset: number;
  results: ResultRow[];
};

type BulkRunResponse = {
  batchId: string;
  created: number;
  jobs: JobView[];
};

const jobInputShape = {
  type: z
    .enum(["csv", "constant"])
    .describe(
      "'csv': one task per data row, each row shown to one worker (labelling, " +
        "classification). 'constant': the same data shown to up to maxTasks " +
        "workers (surveys, repeated annotation).",
    ),
  templateId: z
    .string()
    .describe(
      "Template the workers will see (from list_templates or create_template)",
    ),
  reward: z
    .union([z.string(), z.number()])
    .describe('EFFECT paid per completed task, e.g. "0.05" (0.001 to 100)'),
  name: z.string().max(200).optional().describe("Job name shown in listings"),
  tasks: z
    .array(z.record(z.union([z.string(), z.number(), z.boolean()])))
    .optional()
    .describe(
      "csv jobs: task rows as JSON objects (preferred). Keys must cover every " +
        "${field} in the template. Max 10,000 rows.",
    ),
  csv: z
    .string()
    .optional()
    .describe("csv jobs: raw CSV alternative to 'tasks' (header row required)"),
  maxTasks: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("constant jobs: how many workers may complete the task"),
  data: z
    .record(z.union([z.string(), z.number(), z.boolean()]))
    .optional()
    .describe(
      "constant jobs: the data every worker sees; keys must cover every " +
        "${field} in the template",
    ),
  timeLimitSeconds: z
    .number()
    .int()
    .min(60)
    .max(86_400)
    .optional()
    .describe("Seconds a worker gets per task (default 600)"),
  capability: z
    .string()
    .optional()
    .describe(
      "Restrict to workers holding this capability. Closed vocabulary: only " +
        "an id from list_capabilities is accepted, anything else is " +
        "rejected. Omit it (the usual case) to allow any worker.",
    ),
  uniqueWorker: z
    .boolean()
    .optional()
    .describe(
      "When true each worker may answer at most once in the whole job. " +
        "Essential for surveys where answers must come from distinct people.",
    ),
};

type JobInput = {
  type: "csv" | "constant";
  templateId: string;
  reward: string | number;
  name?: string;
  tasks?: Record<string, string | number | boolean>[];
  csv?: string;
  maxTasks?: number;
  data?: Record<string, string | number | boolean>;
  timeLimitSeconds?: number;
  capability?: string;
  uniqueWorker?: boolean;
};

const csvFromInput = (
  rows: Record<string, string | number | boolean>[] | undefined,
  csv: string | undefined,
  rowsField: string,
): string => {
  if (rows && csv)
    throw new Error(`Provide either '${rowsField}' or 'csv', not both.`);
  if (rows) return rowsToCsv(rows);
  if (csv?.trim()) return csv;
  throw new Error(
    `Provide '${rowsField}' (JSON rows) or 'csv' (raw CSV with a header row).`,
  );
};

const buildJobBody = (input: JobInput): Record<string, unknown> => {
  const body: Record<string, unknown> = {
    type: input.type,
    templateId: input.templateId,
    reward: String(input.reward),
  };
  if (input.name) body.name = input.name;
  if (input.timeLimitSeconds !== undefined)
    body.timeLimitSeconds = input.timeLimitSeconds;
  if (input.capability) body.capability = input.capability;
  if (input.uniqueWorker !== undefined) body.uniqueWorker = input.uniqueWorker;

  if (input.type === "csv") {
    body.csv = csvFromInput(input.tasks, input.csv, "tasks");
  } else {
    if (!input.maxTasks)
      throw new Error("constant jobs need 'maxTasks' (number of workers).");
    if (!input.data)
      throw new Error(
        "constant jobs need 'data' (the values filling the template's fields).",
      );
    body.maxTasks = input.maxTasks;
    body.data = input.data;
  }
  return body;
};

const bulkInputShape = {
  templateId: z
    .string()
    .describe(
      "Template every row is shown through (from list_templates or create_template)",
    ),
  reward: z
    .union([z.string(), z.number()])
    .describe('EFFECT paid per completed task, e.g. "0.05" (0.001 to 100)'),
  maxTasks: z
    .number()
    .int()
    .positive()
    .describe(
      "How many workers answer EACH row. Total cost is reward x rows x maxTasks.",
    ),
  rows: z
    .array(z.record(z.union([z.string(), z.number(), z.boolean()])))
    .optional()
    .describe(
      "The things to survey, one job per row, as JSON objects (preferred). " +
        "Keys must cover every ${field} in the template.",
    ),
  csv: z
    .string()
    .optional()
    .describe("Raw CSV alternative to 'rows' (header row required)"),
  name: z.string().max(200).optional().describe("Name shared by every job"),
  timeLimitSeconds: z
    .number()
    .int()
    .min(60)
    .max(86_400)
    .optional()
    .describe("Seconds a worker gets per task (default 600)"),
  capability: z
    .string()
    .optional()
    .describe(
      "Restrict to workers holding this capability (must be an id from " +
        "list_capabilities; rarely needed)",
    ),
  uniqueWorker: z
    .boolean()
    .optional()
    .describe(
      "Default true, which is the point of a bulk run: a worker may answer " +
        "every row once but no row twice. Set false only to allow repeats.",
    ),
};

type BulkInput = {
  templateId: string;
  reward: string | number;
  maxTasks: number;
  rows?: Record<string, string | number | boolean>[];
  csv?: string;
  name?: string;
  timeLimitSeconds?: number;
  capability?: string;
  uniqueWorker?: boolean;
};

export const buildBulkBody = (input: BulkInput): Record<string, unknown> => {
  const body: Record<string, unknown> = {
    templateId: input.templateId,
    reward: String(input.reward),
    maxTasks: input.maxTasks,
    uniqueWorker: input.uniqueWorker ?? true,
    csv: csvFromInput(input.rows, input.csv, "rows"),
  };
  if (input.name) body.name = input.name;
  if (input.timeLimitSeconds !== undefined)
    body.timeLimitSeconds = input.timeLimitSeconds;
  if (input.capability) body.capability = input.capability;
  return body;
};

export const bulkRunCostLamports = (
  csvEstimateCost: string,
  maxTasks: number,
): bigint => effectToLamports(csvEstimateCost) * BigInt(maxTasks);

const sessionSalt = randomUUID();

export const submitJob = async (
  client: EffectApiClient,
  config: McpConfig,
  body: Record<string, unknown>,
): Promise<JobView> => {
  if (config.maxJobCostLamports !== undefined) {
    const estimate = await client.request<EstimateResponse>("/jobs/estimate", {
      method: "POST",
      body,
    });
    const costLamports = effectToLamports(estimate.cost);
    if (costLamports > config.maxJobCostLamports)
      throw new Error(
        `Job cost ${estimate.cost} EFFECT exceeds this MCP server's spend limit of ${lamportsToEffect(config.maxJobCostLamports)} EFFECT (EFFECT_MAX_JOB_COST). Nothing was charged. Reduce the task count or reward, or ask the operator to raise the limit.`,
      );
  }

  return client.request<JobView>("/jobs", {
    method: "POST",
    body,
    headers: {
      "Idempotency-Key": createHash("sha256")
        .update(sessionSalt + JSON.stringify(body))
        .digest("hex"),
    },
    retryOnNetworkError: true,
  });
};

const submitBulkRun = async (
  client: EffectApiClient,
  config: McpConfig,
  body: Record<string, unknown>,
) => {
  const perRow = await client.request<EstimateResponse>("/jobs/estimate", {
    method: "POST",
    body: { ...body, type: "csv" },
    retryOnNetworkError: true,
  });

  const maxTasks = Number(body.maxTasks);
  const totalLamports = bulkRunCostLamports(perRow.cost, maxTasks);
  const totalCost = lamportsToEffect(totalLamports);

  if (
    config.maxJobCostLamports !== undefined &&
    totalLamports > config.maxJobCostLamports
  )
    throw new Error(
      `Bulk run cost ${totalCost} EFFECT (${perRow.taskCount} rows x ${maxTasks} workers x ${perRow.rewardPerTask} EFFECT) exceeds this MCP server's spend limit of ${lamportsToEffect(config.maxJobCostLamports)} EFFECT (EFFECT_MAX_JOB_COST). Nothing was charged. Reduce the rows, workers per row, or reward, or ask the operator to raise the limit.`,
    );

  const balanceLamports = effectToLamports(perRow.balance);
  if (balanceLamports < totalLamports)
    throw new Error(
      `Bulk run costs ${totalCost} EFFECT (${perRow.taskCount} rows x ${maxTasks} workers x ${perRow.rewardPerTask} EFFECT) but the balance is ${perRow.balance} EFFECT. Nothing was charged: the API creates rows one at a time and would have stopped partway, leaving a half-finished survey that is already paid for. Reduce the rows or workers per row, or top up the balance.`,
    );

  const run = await client.request<BulkRunResponse>("/jobs/bulk", {
    method: "POST",
    body,
  });

  return {
    ...run,
    rows: perRow.taskCount,
    workersPerRow: maxTasks,
    totalCost,
    currency: "EFFECT",
  };
};

const RESULTS_PAGE_LIMIT = 1000;
const RESULTS_MAX_PAGES = 10;

export const createResultTracker = (client: EffectApiClient) => {
  const seenResultsByJob = new Map<string, Set<string>>();

  const seenFor = (jobId: string): Set<string> => {
    let seen = seenResultsByJob.get(jobId);
    if (!seen) {
      seen = new Set();
      seenResultsByJob.set(jobId, seen);
    }
    return seen;
  };

  const fetchNew = async (
    jobId: string,
    completedCount: number,
  ): Promise<ResultRow[]> => {
    const seen = seenFor(jobId);
    const collected: ResultRow[] = [];

    for (
      let pageIndex = 0;
      pageIndex < RESULTS_MAX_PAGES && seen.size < completedCount;
      pageIndex++
    ) {
      const page = await client.request<ResultsResponse>(
        `/jobs/${encodeURIComponent(jobId)}/results`,
        {
          query: {
            limit: RESULTS_PAGE_LIMIT,
            offset: pageIndex * RESULTS_PAGE_LIMIT,
          },
          retryOnNetworkError: true,
        },
      );
      for (const row of page.results) {
        if (seen.has(row.taskId)) continue;
        seen.add(row.taskId);
        collected.push(row);
      }
      if (page.results.length < RESULTS_PAGE_LIMIT) break;
    }
    return collected;
  };

  return { fetchNew };
};

export const registerJobTools = (
  server: McpServer,
  client: EffectApiClient,
  config: McpConfig,
): void => {
  const resultTracker = createResultTracker(client);

  server.registerTool(
    "estimate_job",
    {
      description:
        "Validate and price a job WITHOUT creating it or charging credits. " +
        "Returns the task count, total cost, current balance (all in EFFECT) " +
        "and whether the balance is sufficient. Always call this before " +
        "create_job and confirm 'sufficient' is true.",
      inputSchema: jobInputShape,
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runTool(() =>
        client.request<EstimateResponse>("/jobs/estimate", {
          method: "POST",
          body: buildJobBody(args as JobInput),
        }),
      ),
  );

  server.registerTool(
    "create_job",
    {
      description:
        "Create a job and post its tasks to workers on the Effect network. " +
        "SPENDS CREDITS: the full cost (reward x task count, in EFFECT) is " +
        "debited upfront; credits for tasks never completed are refunded on " +
        "cancel. Call estimate_job first. Retries are safe: calling again " +
        "with identical arguments in this session returns the existing job " +
        "instead of creating a second one (change 'name' to run another " +
        "copy). Returns the job with id, task counts, and credit breakdown; " +
        "then poll with wait_for_results.",
      inputSchema: jobInputShape,
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      let body: Record<string, unknown>;
      try {
        body = buildJobBody(args as JobInput);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }

      return runTool(() => submitJob(client, config, body));
    },
  );

  server.registerTool(
    "create_bulk_survey",
    {
      description:
        "Ask several DIFFERENT people about EACH of many items: one survey " +
        "job per row, every row answered by 'maxTasks' distinct workers. Use " +
        "it when create_job's two shapes do not fit, i.e. you have many " +
        "items AND want redundant answers per item (rating 50 images with 15 " +
        "opinions each, A/B preference across a catalogue). A csv job would " +
        "give one answer per item; a constant job covers only one item. " +
        "SPENDS CREDITS: reward x rows x maxTasks EFFECT debited upfront. " +
        "The run is refused before charging if the balance cannot cover " +
        "every row. Retries are NOT safe here: a repeat call creates and " +
        "charges the whole run again. Returns a batchId; poll it with " +
        "wait_for_batch_results.",
      inputSchema: bulkInputShape,
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (args) => {
      let body: Record<string, unknown>;
      try {
        body = buildBulkBody(args as BulkInput);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }

      return runTool(() => submitBulkRun(client, config, body));
    },
  );

  server.registerTool(
    "list_jobs",
    {
      description:
        "List this account's jobs, newest first, with live task counts " +
        "(queued / active / completed / cancelled / failed) and credit usage " +
        "in EFFECT. " +
        "Pass batchId to see only the jobs of one bulk run.",
      inputSchema: {
        batchId: z
          .string()
          .optional()
          .describe(
            "Keep only the jobs of this bulk run (from create_bulk_survey)",
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("Page size (default 100, max 1000)"),
        offset: z.number().int().min(0).optional().describe("Rows to skip"),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runTool(() =>
        client.request<JobListResponse>("/jobs", {
          query: {
            batchId: args.batchId,
            limit: args.limit,
            offset: args.offset,
          },
          retryOnNetworkError: true,
        }),
      ),
  );

  server.registerTool(
    "get_job",
    {
      description:
        "Get one job: status, live task counts (queued / active / completed " +
        "/ cancelled / failed) and credit breakdown in EFFECT. A job is finished when " +
        "'tasks.completed' equals 'taskCount'.",
      inputSchema: { jobId: z.string().describe("Job id from create_job") },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runTool(() =>
        client.request<JobView>(`/jobs/${encodeURIComponent(args.jobId)}`, {
          retryOnNetworkError: true,
        }),
      ),
  );

  server.registerTool(
    "get_job_results",
    {
      description:
        "Fetch completed results for a job, paginated. Ordered by task, most " +
        "recently created task first, not by when it was answered, so a new " +
        "answer can appear on any page. Each " +
        "result has taskId, submittedAt, worker, input (the task's data) and " +
        "result (the worker's answer, template-defined, often JSON). For " +
        "polling new results as they arrive prefer wait_for_results.",
      inputSchema: {
        jobId: z.string().describe("Job id from create_job"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("Page size (default 100, max 1000)"),
        offset: z.number().int().min(0).optional().describe("Rows to skip"),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runTool(() =>
        client.request<ResultsResponse>(
          `/jobs/${encodeURIComponent(args.jobId)}/results`,
          {
            query: { limit: args.limit, offset: args.offset },
            retryOnNetworkError: true,
          },
        ),
      ),
  );

  server.registerTool(
    "wait_for_results",
    {
      description:
        "Wait for NEW results on a job (results not yet returned by this " +
        "tool in this session; the first call returns everything completed " +
        "so far). Polls until minNewResults arrive, the job finishes, or " +
        "timeoutSeconds elapses, whichever is first. On timeout it returns " +
        "whatever arrived (possibly none) with timedOut: true; simply call " +
        "again to keep waiting. Human workers take minutes, not seconds: for " +
        "long jobs consider doing other work between calls.",
      inputSchema: {
        jobId: z.string().describe("Job id from create_job"),
        minNewResults: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe(
            "Return as soon as this many new results arrived (default 1)",
          ),
        timeoutSeconds: z
          .number()
          .int()
          .min(5)
          .max(240)
          .optional()
          .describe("Max seconds to wait before returning (default 60)"),
        pollIntervalSeconds: z
          .number()
          .int()
          .min(3)
          .max(60)
          .optional()
          .describe("Seconds between polls (default 5)"),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runTool(async () => {
        const minNewResults = args.minNewResults ?? 1;
        const timeoutMs = (args.timeoutSeconds ?? 60) * 1000;
        const pollIntervalMs = (args.pollIntervalSeconds ?? 5) * 1000;
        const deadline = Date.now() + timeoutMs;

        const newResults: ResultRow[] = [];
        let job: JobView;
        let timedOut = false;

        for (;;) {
          job = await client.request<JobView>(
            `/jobs/${encodeURIComponent(args.jobId)}`,
            { retryOnNetworkError: true },
          );
          newResults.push(
            ...(await resultTracker.fetchNew(args.jobId, job.tasks.completed)),
          );

          const finished =
            job.status !== "active" || job.tasks.completed >= job.taskCount;
          if (newResults.length >= minNewResults || finished) break;
          if (Date.now() + pollIntervalMs > deadline) {
            timedOut = true;
            break;
          }
          await sleep(pollIntervalMs);
        }

        const complete =
          job.tasks.completed >= job.taskCount || job.status !== "active";
        return {
          jobId: job.id,
          jobStatus: job.status,
          tasks: job.tasks,
          complete,
          timedOut,
          newCount: newResults.length,
          newResults,
          hint: complete
            ? "The job is finished; no more results will arrive."
            : timedOut && newResults.length === 0
              ? "No new results yet. Call wait_for_results again to keep waiting."
              : undefined,
        };
      }),
  );

  const minBatchIntervalSeconds = (jobCount: number): number =>
    Math.ceil((jobCount + 1) / 2);

  server.registerTool(
    "wait_for_batch_results",
    {
      description:
        "Wait for NEW results across every job of a bulk run (results not " +
        "yet returned in this session; the first call returns everything " +
        "completed so far). Each result carries its jobId and batchIndex, " +
        "which is the row's position in the CSV you submitted, so answers " +
        "can be grouped back per row. Polls until minNewResults arrive, all " +
        "jobs finish, or timeoutSeconds elapses; call again to keep waiting. " +
        "Human workers take minutes, not seconds.",
      inputSchema: {
        batchId: z.string().describe("Batch id from create_bulk_survey"),
        minNewResults: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe(
            "Return as soon as this many new results arrived (default 1)",
          ),
        timeoutSeconds: z
          .number()
          .int()
          .min(5)
          .max(240)
          .optional()
          .describe("Max seconds to wait before returning (default 60)"),
        pollIntervalSeconds: z
          .number()
          .int()
          .min(3)
          .max(120)
          .optional()
          .describe(
            "Seconds between polls (default 10, raised automatically for " +
              "large batches to stay under the rate limit)",
          ),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runTool(async () => {
        const minNewResults = args.minNewResults ?? 1;
        const deadline = Date.now() + (args.timeoutSeconds ?? 60) * 1000;

        const newResults: (ResultRow & {
          jobId: string;
          batchIndex: number;
        })[] = [];
        let jobs: JobView[] = [];
        let timedOut = false;

        for (;;) {
          const page = await client.request<JobListResponse>("/jobs", {
            query: { batchId: args.batchId, limit: 1000 },
            retryOnNetworkError: true,
          });
          jobs = page.jobs;
          if (jobs.length === 0)
            throw new Error(
              `No jobs found for batch ${args.batchId}. Check the batchId returned by create_bulk_survey.`,
            );

          for (const job of jobs) {
            for (const row of await resultTracker.fetchNew(
              job.id,
              job.tasks.completed,
            ))
              newResults.push({
                ...row,
                jobId: job.id,
                batchIndex: job.batch?.index ?? 0,
              });
          }

          const finished = jobs.every(
            (job) =>
              job.status !== "active" || job.tasks.completed >= job.taskCount,
          );
          if (newResults.length >= minNewResults || finished) break;

          const pollIntervalMs =
            Math.max(
              args.pollIntervalSeconds ?? 10,
              minBatchIntervalSeconds(jobs.length),
            ) * 1000;
          if (Date.now() + pollIntervalMs > deadline) {
            timedOut = true;
            break;
          }
          await sleep(pollIntervalMs);
        }

        const tasks = jobs.reduce(
          (totals, job) => ({
            queued: totals.queued + job.tasks.queued,
            active: totals.active + job.tasks.active,
            completed: totals.completed + job.tasks.completed,
            cancelled: totals.cancelled + job.tasks.cancelled,
            failed: totals.failed + job.tasks.failed,
          }),
          { queued: 0, active: 0, completed: 0, cancelled: 0, failed: 0 },
        );
        const complete = jobs.every(
          (job) =>
            job.status !== "active" || job.tasks.completed >= job.taskCount,
        );

        return {
          batchId: args.batchId,
          jobCount: jobs.length,
          tasks,
          complete,
          timedOut,
          newCount: newResults.length,
          newResults,
          hint: complete
            ? "Every job in the batch is finished; no more results will arrive."
            : timedOut && newResults.length === 0
              ? "No new results yet. Call wait_for_batch_results again to keep waiting."
              : undefined,
        };
      }),
  );

  server.registerTool(
    "cancel_job",
    {
      description:
        "Cancel a job: queued and unclaimed tasks are dropped and refunded. " +
        "Tasks a worker is already working on are left for them to finish " +
        "(paid) or give up (refunded), so tasks.active may stay non-zero for " +
        "a while. Results already submitted stay available and stay paid. " +
        "Irreversible; safe to repeat, which retries the withdrawal. A " +
        "network_unavailable error means queued tasks were refunded but " +
        "posted ones could not be withdrawn: call this again in a few minutes.",
      inputSchema: { jobId: z.string().describe("Job id from create_job") },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async (args) =>
      runTool(() =>
        client.request<JobView>(
          `/jobs/${encodeURIComponent(args.jobId)}/cancel`,
          { method: "POST", retryOnNetworkError: true, timeoutMs: 120_000 },
        ),
      ),
  );
};
