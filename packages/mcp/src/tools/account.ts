import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EffectApiClient } from "../client.js";
import type { McpConfig } from "../config.js";
import { runTool } from "../result.js";
import { lamportsToEffect } from "../units.js";

type AccountResponse = {
  id: string;
  name: string;
  email: string | null;
  status: string;
  createdAt: number;
  credits: { balance: string; currency: string; lamportsPerEffect: number };
};

type TransactionsResponse = {
  transactions: {
    id: string;
    type: string;
    amount: string;
    balanceAfter: string;
    jobId?: string;
    note?: string;
    timestamp: number;
  }[];
  total: number;
  limit: number;
  offset: number;
};

const paginationShape = {
  limit: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .optional()
    .describe("Page size (default 100, max 1000)"),
  offset: z.number().int().min(0).optional().describe("Rows to skip"),
};

export const registerAccountTools = (
  server: McpServer,
  client: EffectApiClient,
  config: McpConfig,
): void => {
  server.registerTool(
    "get_account",
    {
      description:
        "Get the authenticated Effect account: name, status, and credit " +
        "balance in EFFECT. Credits pay for jobs (debited upfront at job " +
        "creation, refunded for cancelled tasks). Top-ups are handled " +
        "manually by the Effect team. Returns 'consoleUrl', the browser UI " +
        "where the account owner can see the same balance, top up, and " +
        "follow jobs; pass that link on when the user asks to look for " +
        "themselves.",
      annotations: { readOnlyHint: true },
    },
    async () =>
      runTool(async () => {
        const account = await client.request<AccountResponse>("/account", {
          retryOnNetworkError: true,
        });
        return {
          id: account.id,
          name: account.name,
          email: account.email,
          status: account.status,
          createdAt: new Date(account.createdAt).toISOString(),
          balance: lamportsToEffect(account.credits.balance),
          currency: "EFFECT",
          consoleUrl: config.consoleUrl,
        };
      }),
  );

  server.registerTool(
    "list_credit_transactions",
    {
      description:
        "List the account's credit ledger: top-ups, job debits, and refunds, " +
        "newest first. Amounts are always positive and in EFFECT; the 'type' " +
        "field says whether an entry added or spent credits. Use this to " +
        "reconcile spend across jobs.",
      inputSchema: paginationShape,
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runTool(async () => {
        const page = await client.request<TransactionsResponse>(
          "/credits/transactions",
          {
            query: { limit: args.limit, offset: args.offset },
            retryOnNetworkError: true,
          },
        );
        return {
          transactions: page.transactions.map((entry) => ({
            id: entry.id,
            type: entry.type,
            amount: lamportsToEffect(entry.amount),
            balanceAfter: lamportsToEffect(entry.balanceAfter),
            jobId: entry.jobId,
            note: entry.note,
            timestamp: new Date(entry.timestamp).toISOString(),
          })),
          total: page.total,
          limit: page.limit,
          offset: page.offset,
          currency: "EFFECT",
        };
      }),
  );
};
