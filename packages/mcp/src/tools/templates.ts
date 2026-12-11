import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EffectApiClient } from "../client.js";
import { errorResult, runTool } from "../result.js";
import {
  TEMPLATE_GUIDE,
  describeValidationFailure,
  validateTemplateHtml,
} from "../template-guide.js";

type TemplateView = {
  templateId: string;
  name: string;
  fields: string[];
  approved: boolean;
  collection: string;
  owned: boolean;
};

type TemplateListResponse = {
  templates: TemplateView[];
  total: number;
  limit: number;
  offset: number;
};

type PreviewResponse = {
  templateId: string;
  name: string;
  fields: string[];
  approved: boolean;
  sampleData: Record<string, string | number | boolean>;
  html: string;
};

export const registerTemplateTools = (
  server: McpServer,
  client: EffectApiClient,
): void => {
  server.registerTool(
    "list_templates",
    {
      description:
        "List HTML task templates usable for jobs: the public approved " +
        "catalog plus templates owned by this account, newest first. Each " +
        "template lists its ${field} placeholders; a job's task data must " +
        "provide a value for every field, and its 'collection' groups the " +
        "catalog by purpose. Prefer approved templates: workers see a trust " +
        "warning on unapproved ones.",
      inputSchema: {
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
        client.request<TemplateListResponse>("/templates", {
          query: { limit: args.limit, offset: args.offset },
          retryOnNetworkError: true,
        }),
      ),
  );

  server.registerTool(
    "get_template",
    {
      description:
        "Get one template's metadata: name, ${field} placeholders, approval " +
        "and lifecycle status. Does not return the raw HTML; use " +
        "preview_template to see it rendered.",
      inputSchema: {
        templateId: z.string().describe("Template id (a content hash)"),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runTool(() =>
        client.request(`/templates/${encodeURIComponent(args.templateId)}`, {
          retryOnNetworkError: true,
        }),
      ),
  );

  server.registerTool(
    "preview_template",
    {
      description:
        "Render a template to HTML exactly as a worker would see it. By " +
        "default each ${field} is filled with its own name; pass sampleData " +
        "to see it with realistic values (e.g. a real image URL). Use this " +
        "to check a template before creating a job with it.",
      inputSchema: {
        templateId: z.string().describe("Template id (a content hash)"),
        sampleData: z
          .record(z.union([z.string(), z.number(), z.boolean()]))
          .optional()
          .describe(
            "Sample values per field; merged over the defaults, unknown fields ignored",
          ),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runTool(() =>
        client.request<PreviewResponse>(
          `/templates/${encodeURIComponent(args.templateId)}/preview`,
          args.sampleData
            ? { method: "POST", body: { data: args.sampleData } }
            : { retryOnNetworkError: true },
        ),
      ),
  );

  server.registerTool(
    "get_template_guide",
    {
      description:
        "The authoring contract for Effect task templates: iframe runtime " +
        "constraints, ${field} substitution rules, the required postMessage " +
        "submit handshake, the instructions panel, a complete worked " +
        "example, and a pre-flight checklist. Read this BEFORE writing " +
        "template HTML for create_template. Templates run in a sandboxed " +
        "iframe where a normal <form> submit silently returns nothing, so a " +
        "template written without this guide typically renders correctly and " +
        "then fails to record any answer.",
      annotations: { readOnlyHint: true },
    },
    async () => ({ content: [{ type: "text" as const, text: TEMPLATE_GUIDE }] }),
  );

  server.registerTool(
    "create_template",
    {
      description:
        "Register a new HTML task template (max 256 KB). Placeholders like " +
        "${product} are filled from each task's data. The template is usable " +
        "immediately but unapproved: workers see a trust warning until the " +
        "Effect team approves it (set requestApproval to queue a review). " +
        "The id is a content hash, so identical HTML yields the same id. " +
        "Check the existing catalog with list_templates first, and call " +
        "get_template_guide before writing the HTML: the template must " +
        "return the worker's answer via " +
        'parent.postMessage({ task: "submit", values: {...} }, "*"), which ' +
        "this tool verifies before posting.",
      inputSchema: {
        name: z.string().max(100).describe("Human-readable template name"),
        html: z
          .string()
          .describe("Full template HTML with ${field} placeholders"),
        requestApproval: z
          .boolean()
          .optional()
          .describe("Queue the template for Effect team review"),
        skipValidation: z
          .boolean()
          .optional()
          .describe(
            "Post the HTML even if the submit-handshake check fails. Only " +
              "for templates that build the submit message in a way the " +
              "check cannot see.",
          ),
      },
    },
    async (args) => {
      const { errors, warnings } = validateTemplateHtml(args.html);
      if (errors.length && !args.skipValidation)
        return errorResult(describeValidationFailure(errors));

      return runTool(async () => {
        const created = await client.request<Record<string, unknown>>(
          "/templates",
          {
            method: "POST",
            body: {
              name: args.name,
              html: args.html,
              requestApproval: args.requestApproval ?? false,
            },
          },
        );
        return warnings.length
          ? { ...created, validationWarnings: warnings }
          : created;
      });
    },
  );

  server.registerTool(
    "archive_template",
    {
      description:
        "Retire a template this account owns: it disappears from " +
        "list_templates and can no longer start new jobs. Jobs already " +
        "running on it keep going and their results stay available. Only " +
        "the template's owner may archive it; the shared approved catalog " +
        "cannot be. Reversible by registering the identical HTML again " +
        "(the id is a content hash), which is why this is safe to use for " +
        "tidying up templates a session created.",
      inputSchema: {
        templateId: z
          .string()
          .describe("Template id (a content hash) owned by this account"),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async (args) =>
      runTool(() =>
        client.request(`/templates/${encodeURIComponent(args.templateId)}`, {
          method: "DELETE",
          retryOnNetworkError: true,
        }),
      ),
  );
};
