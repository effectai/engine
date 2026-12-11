import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  type CannedTemplate,
  LABEL_TEMPLATE,
  SURVEY_TEMPLATE,
} from "../canned-templates.js";
import type { EffectApiClient } from "../client.js";
import type { McpConfig } from "../config.js";
import { rowsToCsv } from "../csv.js";
import { runTool } from "../result.js";
import { submitJob } from "./jobs.js";

export const RESULT_FORMAT_HINT =
  "Collect answers with wait_for_results. Each result's 'result' field is a " +
  "JSON string; the worker's answer is at parsed.values.answer.";

export const scriptSafeJson = (value: unknown): string =>
  JSON.stringify(value).replace(/</g, "\\u003c");

export const buildSurveyData = (input: {
  question: string;
  choices?: string[];
  context?: string;
}): Record<string, string> => ({
  payload: scriptSafeJson({
    question: input.question,
    choices: input.choices ?? [],
    context: input.context ?? "",
  }),
});

export const buildLabelRows = (input: {
  items: Record<string, string | number | boolean>[];
  instructions: string;
  choices?: string[];
}): Record<string, string>[] =>
  input.items.map((item) => ({
    payload: scriptSafeJson({
      instructions: input.instructions,
      choices: input.choices ?? [],
      item,
    }),
  }));

const choicesShape = z
  .array(z.string().min(1))
  .min(2)
  .max(12)
  .optional()
  .describe(
    "Answer options rendered as radio buttons. Omit for a free-text answer.",
  );

const rewardShape = z
  .union([z.string(), z.number()])
  .describe(
    'EFFECT paid per answer, e.g. "0.05" (0.001 to 100). Required: state ' +
      "what you are willing to pay; total cost = reward x number of answers.",
  );

export const registerCompositeTools = (
  server: McpServer,
  client: EffectApiClient,
  config: McpConfig,
): void => {
  const templateIdCache = new Map<string, string>();

  const ensureTemplate = async (canned: CannedTemplate): Promise<string> => {
    const cached = templateIdCache.get(canned.name);
    if (cached) return cached;
    const registered = await client.request<{ templateId: string }>(
      "/templates",
      {
        method: "POST",
        body: { name: canned.name, html: canned.html, requestApproval: true },
      },
    );
    templateIdCache.set(canned.name, registered.templateId);
    return registered.templateId;
  };

  server.registerTool(
    "ask_humans",
    {
      description: `Ask real human workers a question and get each answer from a DIFFERENT person. The simplest way to get human input: no template knowledge needed (a canonical survey template is used). SPENDS CREDITS: reward x numAnswers EFFECT debited upfront. Returns the created job; ${RESULT_FORMAT_HINT} Calling again with identical arguments in this session returns the existing job; set a different 'name' to run another copy.`,
      inputSchema: {
        question: z
          .string()
          .min(1)
          .describe("The question workers will answer"),
        choices: choicesShape,
        context: z
          .string()
          .optional()
          .describe("Optional background shown above the question"),
        numAnswers: z
          .number()
          .int()
          .min(1)
          .max(25)
          .describe(
            "How many people should answer (each answers once). At most 25, " +
              "the current worker pool",
          ),
        reward: rewardShape,
        name: z.string().max(200).optional().describe("Job name for listings"),
        timeLimitSeconds: z
          .number()
          .int()
          .min(60)
          .max(86_400)
          .optional()
          .describe("Seconds a worker gets to answer (default 600)"),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (args) =>
      runTool(async () => {
        const templateId = await ensureTemplate(SURVEY_TEMPLATE);
        const job = await submitJob(client, config, {
          type: "constant",
          templateId,
          reward: String(args.reward),
          name: args.name ?? `Ask: ${args.question.slice(0, 80)}`,
          maxTasks: args.numAnswers,
          uniqueWorker: true,
          data: buildSurveyData(args),
          ...(args.timeLimitSeconds !== undefined
            ? { timeLimitSeconds: args.timeLimitSeconds }
            : {}),
        });
        return { job, hint: RESULT_FORMAT_HINT };
      }),
  );

  server.registerTool(
    "label_data",
    {
      description: `Have human workers label a dataset: each item (a JSON object) is shown to one worker as a key/value table (image and link URLs render inline) with your instructions, and the worker answers via multiple choice or free text. No template knowledge needed (a canonical labeling template is used). SPENDS CREDITS: reward x item count EFFECT debited upfront. Returns the created job; ${RESULT_FORMAT_HINT} Match answers back to items via each result's input.payload (JSON with the original item). Calling again with identical arguments in this session returns the existing job; set a different 'name' to run another copy.`,
      inputSchema: {
        items: z
          .array(z.record(z.union([z.string(), z.number(), z.boolean()])))
          .min(1)
          .max(10_000)
          .describe(
            "The items to label, one task per item. Values that are image " +
              "URLs render as images; other URLs as links.",
          ),
        instructions: z
          .string()
          .min(1)
          .describe("What the worker should determine about each item"),
        choices: choicesShape,
        reward: rewardShape,
        name: z.string().max(200).optional().describe("Job name for listings"),
        uniqueWorker: z
          .boolean()
          .optional()
          .describe(
            "When true each worker labels at most one item (default false: " +
              "a good worker may label many items)",
          ),
        timeLimitSeconds: z
          .number()
          .int()
          .min(60)
          .max(86_400)
          .optional()
          .describe("Seconds a worker gets per item (default 600)"),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (args) =>
      runTool(async () => {
        const templateId = await ensureTemplate(LABEL_TEMPLATE);
        const job = await submitJob(client, config, {
          type: "csv",
          templateId,
          reward: String(args.reward),
          name: args.name ?? `Label: ${args.instructions.slice(0, 80)}`,
          csv: rowsToCsv(buildLabelRows(args)),
          ...(args.uniqueWorker !== undefined
            ? { uniqueWorker: args.uniqueWorker }
            : {}),
          ...(args.timeLimitSeconds !== undefined
            ? { timeLimitSeconds: args.timeLimitSeconds }
            : {}),
        });
        return { job, hint: RESULT_FORMAT_HINT };
      }),
  );
};
