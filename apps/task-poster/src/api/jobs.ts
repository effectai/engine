import type { Task } from "@effectai/protocol";
import type { Express, Router, Request, Response } from "express";
import { ulid } from "ulid";
import {
  type Account,
  type AuthedRequest,
  listApiKeys,
  requireApiKey,
} from "./accounts.js";
import {
  type ApiErrorCode,
  apiError,
  apiJson,
  asyncHandler,
  effectToLamports,
  lamportsToEffect,
  parsePagination,
  withLock,
} from "./api-util.js";
import { type DatasetRecord, getDataset, writeDataset } from "../dataset.js";
import {
  type Fetcher,
  cancelTasks,
  countTasks,
  createFetcher,
  getFetcher,
  importCsvIntoFetcher,
  parseCsv,
  writeFetcher,
} from "../fetcher.js";
import {
  InsufficientCreditsError,
  debit,
  getBalance,
  refund,
} from "./ledger.js";
import { isRequestableCapability } from "@effectai/capabilities";
import { db } from "../state.js";
import {
  getAccountTemplateIds,
  getTemplate,
  getTemplateFields,
  isTemplateApproved,
  type TemplateRecord,
} from "../templates.js";

export type JobType = "csv" | "constant";
export type JobStatus = "active" | "cancelled";

export type Job = {
  id: string;
  accountId: string;
  datasetId: number;
  fetcherIndex: number;
  type: JobType;
  name: string;
  templateId: string;
  rewardLamports: string; // per task
  taskCount: number;
  reservedLamports: string;
  consumedLamports: string;
  refundedLamports: string;
  status: JobStatus;
  uniqueWorker: boolean;
  batchId: string | null;
  batchIndex: number;
  batchSize: number;
  createdAt: number;
};

const MAX_TASKS_PER_JOB = 10_000;
// Size of the current worker pool. A uniqueWorker job needs one distinct
// worker per task, so anything larger could never finish.
const MAX_UNIQUE_WORKERS = 25;
const MIN_REWARD_LAMPORTS = 1_000n; // 0.001 EFFECT
const MAX_REWARD_LAMPORTS = 100_000_000n; // 100 EFFECT (matches the legacy price cap)
const MAX_JOB_COST_LAMPORTS = 1_000_000_000_000n; // 1,000,000 EFFECT per job
const DEFAULT_BATCH_SIZE = 100;
const DEFAULT_FREQUENCY_SECONDS = 2;
const DEFAULT_TIME_LIMIT_SECONDS = 600;
// Time-limit bounds match the legacy team UI (`formValidations` in fetcher.ts).
const MIN_TIME_LIMIT_SECONDS = 60;
const MAX_TIME_LIMIT_SECONDS = 86_400;
const MAX_JOB_NAME_LENGTH = 200;
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

let lastDatasetId = 0;
const nextDatasetId = (): number => {
  const id = Math.max(Date.now(), lastDatasetId + 1);
  lastDatasetId = id;
  return id;
};

// ------------------------------------------------------------- job storage

export const writeJob = (job: Job): Promise<void> =>
  db.set<Job>(["job", job.accountId, job.id], job);

export const getJob = async (
  accountId: string,
  jobId: string,
): Promise<Job | null> => {
  const record = await db.get<Job>(["job", accountId, jobId]);
  return record?.data ?? null;
};

export const listJobs = async (accountId: string): Promise<Job[]> =>
  (await db.listAll<Job>(["job", accountId, {}])).map((record) => record.data);

// reverse lookup used by credit reconciliation (Phase 4)
export const getJobByDataset = async (
  datasetId: number,
): Promise<Job | null> => {
  const ref = await db.get<{ accountId: string; jobId: string }>([
    "job-by-dataset",
    datasetId,
  ]);
  return ref ? getJob(ref.data.accountId, ref.data.jobId) : null;
};

/**
 * Permanently removes an account and everything scoped to it. Used by the admin
 * delete action. Jobs' fetchers/datasets are archived first so the poster stops
 * posting their queued tasks to workers (deleting the account record alone would
 * orphan still-running fetchers). The off-chain credit balance is discarded with
 * the account, there's nowhere to refund it to.
 */
export const deleteAccountAndData = async (
  accountId: string,
): Promise<void> => {
  // 1. Stop + remove the account's jobs.
  for (const job of await listJobs(accountId)) {
    const fetcher = await getFetcher(job.datasetId, job.fetcherIndex);
    if (fetcher) {
      fetcher.status = "archived";
      await writeFetcher(fetcher);
    }
    const dataset = await getDataset(job.datasetId);
    if (dataset) {
      dataset.data.status = "archived";
      await writeDataset(job.datasetId, dataset.data);
    }
    await db.delete(["job-by-dataset", job.datasetId]);
    await db.delete(["job", accountId, job.id]);
  }

  // 2. API keys (so they immediately stop authenticating).
  for (const key of await listApiKeys(accountId)) {
    await db.delete(["apikey", key.hash]);
  }

  // 3. Ledger balance + audit entries.
  for (const entry of await db.listAll(["ledger-entry", accountId, {}])) {
    await db.delete(entry.key);
  }
  await db.delete(["ledger", accountId]);

  // 4. Per-account template visibility index.
  for (const ref of await db.listAll(["account-template", accountId, {}])) {
    await db.delete(ref.key);
  }

  // 5. The account record itself.
  await db.delete(["account", accountId]);
};

// ----------------------------------------------------------------- helpers

// A requestor may use a template if it's approved (incl. team defaults) or if
// they own it (their own unapproved templates run sandboxed with a warning).
const resolveUsableTemplate = async (
  accountId: string,
  templateId: string,
): Promise<TemplateRecord | null> => {
  const record = await getTemplate(templateId);
  if (!record) return null;
  if (record.data.status === "archived") return null;
  if (isTemplateApproved(record.data)) return record.data;
  const owned = (await getAccountTemplateIds(accountId)).includes(templateId);
  return owned ? record.data : null;
};

const missingTemplateFields = (html: string, headers: string[]): string[] => {
  const have = new Set(headers);
  return getTemplateFields(html).filter((field) => !have.has(field));
};

type JobAnalysis =
  | { ok: false; status: number; code: ApiErrorCode; message: string }
  | {
      ok: true;
      type: JobType;
      name: string;
      templateId: string;
      capability: string;
      timeLimitSeconds: number;
      uniqueWorker: boolean;
      rewardLamports: bigint;
      taskCount: number;
      cost: bigint;
      csv: string;
      constantData: string;
    };

const fail = (
  status: number,
  code: ApiErrorCode,
  message: string,
): JobAnalysis => ({ ok: false, status, code, message });

/** Validates + prices a job request without any side effects. */
const analyzeJob = async (
  accountId: string,
  body: Record<string, unknown>,
): Promise<JobAnalysis> => {
  const type = (String(body.type ?? "csv") as JobType) || "csv";
  const name = String(body.name ?? "").trim() || "Untitled job";
  const templateId = String(body.templateId ?? "");
  const capability = String(body.capability ?? "").trim();
  const uniqueWorker =
    body.uniqueWorker === true || body.uniqueWorker === "true";

  if (name.length > MAX_JOB_NAME_LENGTH)
    return fail(
      400,
      "invalid_request",
      `'name' must be ${MAX_JOB_NAME_LENGTH} characters or fewer.`,
    );
  // Closed vocabulary: a typo'd capability would silently produce a job no
  // worker can ever see, so reject anything outside the known list.
  if (capability && !isRequestableCapability(capability))
    return fail(
      400,
      "invalid_request",
      "Unknown 'capability'. Use an id from GET /v1/capabilities, or omit it to allow any worker.",
    );

  const timeLimitSeconds =
    body.timeLimitSeconds === undefined
      ? DEFAULT_TIME_LIMIT_SECONDS
      : Number(body.timeLimitSeconds);
  if (
    !Number.isInteger(timeLimitSeconds) ||
    timeLimitSeconds < MIN_TIME_LIMIT_SECONDS ||
    timeLimitSeconds > MAX_TIME_LIMIT_SECONDS
  )
    return fail(
      400,
      "invalid_request",
      `'timeLimitSeconds' must be an integer between ${MIN_TIME_LIMIT_SECONDS} and ${MAX_TIME_LIMIT_SECONDS}.`,
    );

  if (!templateId)
    return fail(400, "invalid_request", "'templateId' is required.");

  const template = await resolveUsableTemplate(accountId, templateId);
  // 404 (not 403) whether the template is missing or merely not accessible:
  // template ids are content hashes, so a 403 would confirm to a non-owner
  // that someone has registered that exact HTML.
  if (!template) return fail(404, "not_found", "Template not found.");

  let rewardLamports: bigint;
  try {
    rewardLamports = effectToLamports(String(body.reward ?? ""));
  } catch {
    return fail(
      400,
      "invalid_request",
      "'reward' must be an EFFECT amount (e.g. 0.5).",
    );
  }
  if (rewardLamports < MIN_REWARD_LAMPORTS)
    return fail(
      400,
      "invalid_request",
      `'reward' must be at least ${lamportsToEffect(MIN_REWARD_LAMPORTS)} EFFECT.`,
    );
  if (rewardLamports > MAX_REWARD_LAMPORTS)
    return fail(
      400,
      "invalid_request",
      `'reward' must be at most ${lamportsToEffect(MAX_REWARD_LAMPORTS)} EFFECT.`,
    );

  let taskCount: number;
  let csv = "";
  let constantData = "";

  if (type === "csv") {
    csv = String(body.csv ?? "");
    if (!csv.trim())
      return fail(400, "invalid_request", "'csv' is required for csv jobs.");

    let rows: Record<string, unknown>[];
    try {
      rows = await parseCsv(csv);
    } catch {
      return fail(400, "invalid_request", "Could not parse CSV.");
    }
    if (rows.length === 0)
      return fail(400, "invalid_request", "CSV has no data rows.");

    const headers = Object.keys(rows[0]);
    const missing = missingTemplateFields(template.data, headers);
    if (missing.length)
      return fail(
        400,
        "invalid_request",
        `CSV is missing columns for template fields: ${missing.join(", ")}`,
      );
    // Reserved columns: per-row reward overrides break uniform accounting, and
    // `__effect*` keys are injected by the poster (e.g. the template trust flag).
    const reserved = headers.filter(
      (header) => header === "dataffect/reward" || header.startsWith("__effect"),
    );
    if (reserved.length)
      return fail(
        400,
        "invalid_request",
        `Reserved column(s) not allowed in CSV: ${reserved.join(", ")}.`,
      );
    taskCount = rows.length;
  } else if (type === "constant") {
    const maxTasks = Number(body.maxTasks);
    if (!Number.isInteger(maxTasks) || maxTasks <= 0)
      return fail(
        400,
        "invalid_request",
        "'maxTasks' (positive integer) is required for constant jobs.",
      );

    let parsedData: unknown;
    if (typeof body.data === "string") {
      try {
        parsedData = JSON.parse(body.data);
      } catch {
        return fail(400, "invalid_request", "'data' must be a JSON object.");
      }
    } else {
      parsedData = body.data ?? {};
    }
    if (
      parsedData === null ||
      typeof parsedData !== "object" ||
      Array.isArray(parsedData)
    )
      return fail(400, "invalid_request", "'data' must be a JSON object.");

    // Same rule as CSV columns: every ${field} in the template must have a
    // value, otherwise workers get blank placeholders and the requestor is
    // charged for empty tasks.
    const missingFields = missingTemplateFields(
      template.data,
      Object.keys(parsedData),
    );
    if (missingFields.length)
      return fail(
        400,
        "invalid_request",
        `'data' is missing values for template fields: ${missingFields.join(", ")}`,
      );

    // Reserved keys: same rule as CSV headers. Per-task reward overrides break
    // uniform accounting (and feed BigInt() in getTasks), and `__effect*` keys
    // are injected by the poster.
    const reservedKeys = Object.keys(parsedData).filter(
      (key) => key === "dataffect/reward" || key.startsWith("__effect"),
    );
    if (reservedKeys.length)
      return fail(
        400,
        "invalid_request",
        `Reserved key(s) not allowed in data: ${reservedKeys.join(", ")}.`,
      );

    constantData = JSON.stringify(parsedData);
    taskCount = maxTasks;
  } else {
    return fail(400, "invalid_request", "'type' must be 'csv' or 'constant'.");
  }

  if (taskCount > MAX_TASKS_PER_JOB)
    return fail(
      400,
      "invalid_request",
      `Too many tasks (${taskCount}); max ${MAX_TASKS_PER_JOB} per job.`,
    );
  if (uniqueWorker && taskCount > MAX_UNIQUE_WORKERS)
    return fail(
      400,
      "invalid_request",
      `Too many tasks (${taskCount}) for uniqueWorker; max ${MAX_UNIQUE_WORKERS} unique workers per job.`,
    );

  const cost = rewardLamports * BigInt(taskCount);
  if (cost > MAX_JOB_COST_LAMPORTS)
    return fail(
      400,
      "invalid_request",
      `Job cost ${lamportsToEffect(cost)} EFFECT exceeds the per-job limit of ${lamportsToEffect(MAX_JOB_COST_LAMPORTS)} EFFECT.`,
    );

  return {
    ok: true,
    type,
    name,
    templateId,
    capability,
    timeLimitSeconds,
    uniqueWorker,
    rewardLamports,
    taskCount,
    cost,
    csv,
    constantData,
  };
};

type CachedJobResponse = { status: number; body: unknown };
type JobCreationResult = { status: number; body: unknown };

type BatchMembership = {
  id: string;
  index: number;
  size: number;
};

type JobCreationOptions = {
  idempotencyKey?: string;
  batch?: BatchMembership;
};

const creationError = (
  status: number,
  code: ApiErrorCode,
  message: string,
): JobCreationResult => ({ status, body: { error: { code, message } } });

type TaskCounts = {
  queued: number;
  active: number;
  completed: number;
  cancelled: number;
  failed: number;
};

const countsFor = async (job: Job): Promise<TaskCounts> => {
  const fetcher = await getFetcher(job.datasetId, job.fetcherIndex);
  return {
    queued: fetcher ? countTasks(fetcher, "queue") : 0,
    active: fetcher ? countTasks(fetcher, "active") : 0,
    completed: fetcher ? countTasks(fetcher, "done") : 0,
    cancelled: fetcher ? countTasks(fetcher, "cancelled") : 0,
    failed: fetcher ? countTasks(fetcher, "failed") : 0,
  };
};

export const computeJobCredits = (job: Job, completedCount: number) => {
  const reward = BigInt(job.rewardLamports);
  const reserved = BigInt(job.reservedLamports);
  const consumed = reward * BigInt(completedCount);
  const refunded = BigInt(job.refundedLamports);
  const remaining = reserved - consumed - refunded;
  return {
    reserved,
    consumed,
    refunded,
    remaining: remaining < 0n ? 0n : remaining,
  };
};

const jobView = (job: Job, counts: TaskCounts) => {
  const credits = computeJobCredits(job, counts.completed);
  return {
    id: job.id,
    name: job.name,
    type: job.type,
    status: job.status,
    templateId: job.templateId,
    reward: lamportsToEffect(BigInt(job.rewardLamports)),
    taskCount: job.taskCount,
    uniqueWorker: job.uniqueWorker,
    batch: job.batchId
      ? { id: job.batchId, index: job.batchIndex, size: job.batchSize }
      : null,
    createdAt: job.createdAt,
    tasks: counts,
    credits: {
      currency: "EFFECT",
      reserved: lamportsToEffect(credits.reserved),
      consumed: lamportsToEffect(credits.consumed),
      refunded: lamportsToEffect(credits.refunded),
      remaining: lamportsToEffect(credits.remaining),
    },
  };
};

// Refunds every task of a cancelled job that ended without a submission
const settleCancelledJob = async (job: Job): Promise<Job> => {
  const keyBase = ["fetcher", job.datasetId, job.fetcherIndex];

  let ended = 0n;
  let endedCount = 0;
  for (const bucket of ["cancelled", "failed"]) {
    for (const entry of await db.listAll<boolean>([...keyBase, bucket, {}])) {
      const task = await db.get<Task>(["task", entry.key[4] as string]);
      ended += task ? BigInt(task.data.reward) : BigInt(job.rewardLamports);
      endedCount++;
    }
  }

  const counts = await countsFor(job);
  const { remaining } = computeJobCredits(job, counts.completed);
  const owed = ended - BigInt(job.refundedLamports);
  const refundNow = owed > remaining ? remaining : owed;
  if (refundNow > 0n) {
    await refund(job.accountId, refundNow, {
      jobId: job.id,
      note: `job ${job.id} cancelled: ${endedCount} tasks without a submission`,
    });
    job.refundedLamports = (
      BigInt(job.refundedLamports) + refundNow
    ).toString();
  }

  // A job owns its dataset, so once its own tasks are done nothing else needs
  // that dataset and the loop can stop walking it every tick.
  if (counts.queued === 0 && counts.active === 0) {
    const dataset = await getDataset(job.datasetId);
    if (dataset && dataset.data.status === "active") {
      dataset.data.status = "archived";
      await writeDataset(job.datasetId, dataset.data);
    }
  }

  await writeJob(job);
  return job;
};

//  Cancels a job on a best-effort basis: drops the queued tasks, asks the
//  manager to withdraw the ones already posted, then settles the credits.

//  Tasks the manager reports as assigned or submitted stay `active`.
//  The poster loop keeps polling archived fetchers, so they come back either 
//  as a result (consumed) or, once the worker lets go of them, as cancelled 

export const cancelJob = (
  job: Job,
): Promise<{ job: Job; withdrawalFailed: boolean }> =>
  withLock(job.id, async () => {
    const fresh = (await getJob(job.accountId, job.id)) ?? job;
    const keyBase = ["fetcher", fresh.datasetId, fresh.fetcherIndex];
    const fetcher = await getFetcher(fresh.datasetId, fresh.fetcherIndex);

    if (fetcher && fetcher.status !== "archived") {
      fetcher.status = "archived";
      await writeFetcher(fetcher);
    }
    fresh.status = "cancelled";

    for (const entry of await db.listAll<boolean>([...keyBase, "queue", {}])) {
      db.beginTransaction();
      await db.delete(entry.key);
      await db.set<boolean>([...keyBase, "cancelled", entry.key[4]], true);
      await db.endTransaction();
    }

    let withdrawalFailed = false;
    const activeIds = (await db.listAll<boolean>([...keyBase, "active", {}]))
      .map((entry) => entry.key[4] as string);
    if (activeIds.length > 0) {
      try {
        for (const { taskId, status } of await cancelTasks(activeIds)) {
          // A worker has task, so it cannot be withdrawn. 
          // Mark it and let it finish or expire on its own
          if (status === "assigned" || status === "submitted") {
            await db.set<boolean>([...keyBase, "held", taskId], true);
            continue;
          }
          if (status !== "cancelled" && status !== "not_found") continue;
          db.beginTransaction();
          await db.delete([...keyBase, "active", taskId]);
          await db.delete([...keyBase, "held", taskId]);
          await db.set<boolean>([...keyBase, "cancelled", taskId], true);
          await db.endTransaction();
        }
      } catch (err) {
        withdrawalFailed = true;
        console.error(
          `job ${fresh.id}: manager cancel failed, tasks stay active until the next cancel:`,
          err,
        );
      }
    }

    return { job: await settleCancelledJob(fresh), withdrawalFailed };
  });

export const reconcileCancelledJob = async (
  datasetId: number,
): Promise<void> => {
  const job = await getJobByDataset(datasetId);
  if (job?.status !== "cancelled") return;

  await withLock(job.id, async () =>
    settleCancelledJob((await getJob(job.accountId, job.id)) ?? job),
  );
};

// Results come from untrusted workers, so neutralize CSV formula injection
const csvCell = (value: unknown): string => {
  let cell = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
  return `"${cell.replace(/"/g, '""')}"`;
};

// The requestor's own input for a task, as stored when it was queued
const taskInput = async (taskId: string): Promise<unknown> => {
  const taskRecord = await db.get<Task>(["task", taskId]);

  let input: unknown = {};
  try {
    if (taskRecord?.data?.templateData)
      input = JSON.parse(taskRecord.data.templateData);
  } catch {
    // leave input as {}
  }
  // hide the poster-injected trust flag from the requestor's results
  if (input && typeof input === "object")
    delete (input as Record<string, unknown>).__effectApproved;
  return input;
};

// One page of task ids from a fetcher bucket, newest first, plus its size
const pageOfBucket = async (
  job: Job,
  bucket: "done" | "cancelled",
  { limit, offset }: { limit: number; offset: number },
) => {
  const keyBase = ["fetcher", job.datasetId, job.fetcherIndex, bucket];
  const entries = (
    await db.listAll<boolean>([...keyBase, {}], offset + limit, true)
  ).slice(offset);
  return {
    total: db.count([...keyBase, {}]),
    taskIds: entries.map((entry) => entry.key[4] as string),
  };
};

export const listCompletedResults = async (
  job: Job,
  page: { limit: number; offset: number },
) => {
  const { total, taskIds } = await pageOfBucket(job, "done", page);
  const results = await Promise.all(
    taskIds.map(async (taskId) => {
      const resultRecord = await db.get<{
        timestamp: number;
        result: string;
        submissionByPeer: string;
      }>(["task-result", taskId]);
      return {
        taskId,
        submittedAt: resultRecord?.data?.timestamp,
        worker: resultRecord?.data?.submissionByPeer,
        input: await taskInput(taskId),
        result: resultRecord?.data?.result,
      };
    }),
  );
  return { total, results };
};

// Tasks that ended without a submission, so the requestor can tell which
// inputs never got an answer
export const listCancelledTasks = async (
  job: Job,
  page: { limit: number; offset: number },
) => {
  const { total, taskIds } = await pageOfBucket(job, "cancelled", page);
  const tasks = await Promise.all(
    taskIds.map(async (taskId) => ({ taskId, input: await taskInput(taskId) })),
  );
  return { total, tasks };
};

// ------------------------------------------------------------------ routes

export const addJobApiRoutes = (app: Router): void => {
  app.post(
    "/v1/jobs/estimate",
    requireApiKey,
    asyncHandler(async (req, res) => {
      const { account } = req as AuthedRequest;
      const analysis = await analyzeJob(account.id, req.body ?? {});
      if (!analysis.ok)
        return apiError(res, analysis.status, analysis.code, analysis.message);

      const balance = await getBalance(account.id);
      return apiJson(res, {
        type: analysis.type,
        taskCount: analysis.taskCount,
        rewardPerTask: lamportsToEffect(analysis.rewardLamports),
        cost: lamportsToEffect(analysis.cost),
        currency: "EFFECT",
        balance: lamportsToEffect(balance),
        sufficient: balance >= analysis.cost,
      });
    }),
  );

  const performJobCreation = async (
    account: Account,
    requestBody: Record<string, unknown>,
    { idempotencyKey, batch }: JobCreationOptions = {},
  ): Promise<JobCreationResult> => {
    const analysis = await analyzeJob(account.id, requestBody);
    if (!analysis.ok)
      return creationError(analysis.status, analysis.code, analysis.message);

    const jobId = ulid();

    try {
      await debit(account.id, analysis.cost, {
        jobId,
        note: `job ${jobId} (${analysis.taskCount} tasks)`,
      });
    } catch (err) {
      if (err instanceof InsufficientCreditsError)
        return creationError(402, "insufficient_credits", err.message);
      throw err;
    }

    try {
      const datasetId = nextDatasetId();
      const dataset: DatasetRecord = {
        id: datasetId,
        name: analysis.name,
        status: "active",
        hidden: true, // off public dashboards; the fetcher stays worker-visible
        ownerId: account.id,
      };
      await writeDataset(datasetId, dataset);

      const fetcher = await createFetcher(dataset, {
        name: analysis.name,
        type: analysis.type,
        capabilities: analysis.capability,
        engine: "effectai",
        price: analysis.rewardLamports.toString(),
        template: analysis.templateId,
        timeLimitSeconds: analysis.timeLimitSeconds,
        frequency: DEFAULT_FREQUENCY_SECONDS,
        batchSize: DEFAULT_BATCH_SIZE,
        hidden: false,
        // 1 = each worker may complete one task; 0 = no limit.
        repetitions: analysis.uniqueWorker ? 1 : 0,
      });

      if (analysis.uniqueWorker) {
        fetcher.batchId = jobId;
        await writeFetcher(fetcher);
      }

      if (analysis.type === "csv") {
        await importCsvIntoFetcher(fetcher, analysis.csv);
      } else {
        fetcher.constantData = analysis.constantData;
        fetcher.maxTasks = analysis.taskCount;
        fetcher.targetQueueSize = Math.min(
          analysis.taskCount,
          DEFAULT_BATCH_SIZE,
        );
        await writeFetcher(fetcher);
      }

      const job: Job = {
        id: jobId,
        accountId: account.id,
        datasetId,
        fetcherIndex: fetcher.index,
        type: analysis.type,
        name: analysis.name,
        templateId: analysis.templateId,
        rewardLamports: analysis.rewardLamports.toString(),
        taskCount: analysis.taskCount,
        reservedLamports: analysis.cost.toString(),
        consumedLamports: "0",
        refundedLamports: "0",
        status: "active",
        uniqueWorker: analysis.uniqueWorker,
        batchId: batch?.id ?? null,
        batchIndex: batch?.index ?? 0,
        batchSize: batch?.size ?? 1,
        createdAt: Date.now(),
      };
      await writeJob(job);
      await db.set(["job-by-dataset", datasetId], {
        accountId: account.id,
        jobId,
      });

      const view = jobView(job, {
        queued: analysis.taskCount,
        active: 0,
        completed: 0,
        cancelled: 0,
        failed: 0,
      });
      // Cache before responding so a replay can never observe a gap between
      // the job existing and its response being stored.
      if (idempotencyKey)
        await db.set<CachedJobResponse>(
          ["idempotency", account.id, idempotencyKey],
          { status: 201, body: view },
        );

      return { status: 201, body: view };
    } catch (err) {
      console.error("Job creation failed, refunding:", err);
      await refund(account.id, analysis.cost, {
        jobId,
        note: `job ${jobId} creation failed`,
      });
      return creationError(
        500,
        "internal",
        "Failed to create job; credits were refunded.",
      );
    }
  };

  const performJobCreationOnce = (
    account: Account,
    requestBody: Record<string, unknown>,
    idempotencyKey: string,
  ): Promise<JobCreationResult> =>
    withLock(`idem:${account.id}:${idempotencyKey}`, async () => {
      const cached = await db.get<CachedJobResponse>([
        "idempotency",
        account.id,
        idempotencyKey,
      ]);
      if (cached) return { status: cached.data.status, body: cached.data.body };
      return performJobCreation(account, requestBody, { idempotencyKey });
    });

  app.post(
    "/v1/jobs",
    requireApiKey,
    asyncHandler(async (req, res) => {
      const { account } = req as AuthedRequest;

      const idempotencyKey = req.get("Idempotency-Key")?.trim() || undefined;
      if (idempotencyKey && idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH)
        return apiError(
          res,
          400,
          "invalid_request",
          `'Idempotency-Key' must be ${MAX_IDEMPOTENCY_KEY_LENGTH} characters or fewer.`,
        );

      const result = idempotencyKey
        ? await performJobCreationOnce(account, req.body ?? {}, idempotencyKey)
        : await performJobCreation(account, req.body ?? {});
      return apiJson(res, result.body, result.status);
    }),
  );

  // Bulk survey: same body as a constant job, but `csv` instead of `data`.
  // Every row becomes its own constant job of `maxTasks` tasks, so with
  // `uniqueWorker` each row is answered once per worker, by `maxTasks` workers.
  app.post(
    "/v1/jobs/bulk",
    requireApiKey,
    asyncHandler(async (req, res) => {
      const { account } = req as AuthedRequest;
      const body = (req.body ?? {}) as Record<string, unknown>;

      let rows: Record<string, unknown>[];
      try {
        rows = await parseCsv(String(body.csv ?? ""));
      } catch {
        return apiError(res, 400, "invalid_request", "Could not parse CSV.");
      }
      if (rows.length === 0)
        return apiError(res, 400, "invalid_request", "CSV has no data rows.");

      const batchId = ulid();

      const jobs: unknown[] = [];
      for (const row of rows) {
        const result = await performJobCreation(
          account,
          { ...body, type: "constant", data: row },
          { batch: { id: batchId, index: jobs.length, size: rows.length } },
        );
        // Stop on the first failure and report what was already created, so a
        // half-finished run is visible rather than silently partial
        if (result.status !== 201)
          return apiJson(
            res,
            {
              batchId,
              created: jobs.length,
              jobs,
              failedRow: jobs.length,
              ...(result.body as Record<string, unknown>),
            },
            result.status,
          );
        jobs.push(result.body);
      }

      return apiJson(res, { batchId, created: jobs.length, jobs }, 201);
    }),
  );

  app.get(
    "/v1/jobs",
    requireApiKey,
    asyncHandler(async (req, res) => {
      const { account } = req as AuthedRequest;
      const { limit, offset } = parsePagination(req.query);
      // ?batchId= narrows to the jobs of one bulk survey run.
      const batchId = String(req.query.batchId ?? "").trim();
      const jobs = (await listJobs(account.id))
        .filter((job) => !batchId || job.batchId === batchId)
        .sort((first, second) => second.createdAt - first.createdAt);
      const views = await Promise.all(
        jobs
          .slice(offset, offset + limit)
          .map(async (job) => jobView(job, await countsFor(job))),
      );
      return apiJson(res, { jobs: views, total: jobs.length, limit, offset });
    }),
  );

  app.get(
    "/v1/jobs/:id",
    requireApiKey,
    asyncHandler(async (req, res) => {
      const { account } = req as AuthedRequest;
      const job = await getJob(account.id, req.params.id);
      if (!job) return apiError(res, 404, "not_found", "Job not found.");
      return apiJson(res, jobView(job, await countsFor(job)));
    }),
  );

  // Results, scoped to the owner. `?status=cancelled` lists the tasks that
  // ended without a submission instead, `?format=csv` for a CSV download.
  app.get(
    "/v1/jobs/:id/results",
    requireApiKey,
    asyncHandler(async (req, res) => {
      const { account } = req as AuthedRequest;
      const job = await getJob(account.id, req.params.id);
      if (!job) return apiError(res, 404, "not_found", "Job not found.");

      const status = req.query.status ?? "completed";
      if (status !== "completed" && status !== "cancelled")
        return apiError(
          res,
          400,
          "invalid_request",
          'status must be "completed" or "cancelled".',
        );

      const page = parsePagination(req.query);
      const asCsv = req.query.format === "csv";

      if (status === "cancelled") {
        const { total, tasks } = await listCancelledTasks(job, page);
        if (asCsv) {
          res.setHeader("Content-Type", "text/csv");
          res.setHeader(
            "Content-Disposition",
            `attachment; filename="job-${job.id}-cancelled.csv"`,
          );
          res.write("taskId,input\n");
          for (const row of tasks)
            res.write(
              [csvCell(row.taskId), csvCell(JSON.stringify(row.input))].join(",") + "\n",
            );
          return res.end();
        }
        return apiJson(res, {
          jobId: job.id,
          count: tasks.length, // rows in this page
          total, // all cancelled tasks
          ...page,
          results: tasks,
        });
      }

      const { total, results } = await listCompletedResults(job, page);

      if (asCsv) {
        res.setHeader("Content-Type", "text/csv");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="job-${job.id}-results.csv"`,
        );
        res.write("taskId,submittedAt (UTC),worker,input,result\n");
        for (const row of results) {
          res.write(
            [
              csvCell(row.taskId),
              csvCell(
                row.submittedAt
                  ? new Date(row.submittedAt * 1000).toISOString().replace(/\.\d{3}Z$/, "Z")
                  : "",
              ),
              csvCell(row.worker),
              csvCell(JSON.stringify(row.input)),
              csvCell(row.result),
            ].join(",") + "\n",
          );
        }
        return res.end();
      }

      return apiJson(res, {
        jobId: job.id,
        count: results.length, // rows in this page
        total, // all completed results
        ...page,
        results,
      });
    }),
  );

  // Cancel: best effort, idempotent. If the manager cannot be reached, the
  // requestor is told to call again rather than the poster retrying forever.
  //
  // Known gap, accepted for now because the manager is expected to be up: the
  // 503 is the only record that a withdrawal still has to happen, and nothing
  // is stored on the job. Callers work it out from `tasks.active` on a
  // cancelled job, which is also what the console gates its button on, but
  // that number cannot tell "a worker is holding it" (settles by itself) from
  // "the withdrawal never got through" (needs another cancel). Fixing that
  // means a flag on the Job record.
  app.post(
    "/v1/jobs/:id/cancel",
    requireApiKey,
    asyncHandler(async (req, res) => {
      const { account } = req as AuthedRequest;
      const job = await getJob(account.id, req.params.id);
      if (!job) return apiError(res, 404, "not_found", "Job not found.");

      const { job: cancelled, withdrawalFailed } = await cancelJob(job);
      if (withdrawalFailed)
        return apiError(
          res,
          503,
          "network_unavailable",
          "The job is cancelled and its queued tasks were refunded, but " +
            "tasks already sent to workers could not be withdrawn because " +
            "the network did not respond. Try cancelling the job again in a few " +
            "minutes to withdraw them.",
        );

      return apiJson(res, jobView(cancelled, await countsFor(cancelled)));
    }),
  );
};
