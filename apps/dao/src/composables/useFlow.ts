// Runs a list of transactions one after another and keeps the state the
// progress modal shows. One modal serves every flow: vote, finalize, execute,
// reclaim, and each step of submitting a proposal.

import type { TransactionSigner } from "@solana/kit";
import { reactive } from "vue";

import type { DaoRpc } from "../lib/chain/rpc";
import {
  sendTransaction,
  TransactionExpiredError,
  TransactionFailedError,
  type TransactionStage,
  WalletRejectedError,
} from "../lib/chain/send";
import type { FlowStep } from "../lib/dao/flows";
import { dismissToast, showToast } from "./useToasts";

export type FlowStepStatus = "todo" | "now" | "done" | "failed";
export type FlowOutcome = "running" | "done" | "rejected" | "failed" | "expired";

export type FlowRequest = {
  rpc: DaoRpc;
  signer: TransactionSigner;
  title: string;
  /** What the flow is about, under the title. */
  subtitle: string;
  steps: FlowStep[];
  doneTitle: string;
  doneMessage: string;
  /** A proposal whose results are shown with the confirmation, after a vote. */
  doneProposal?: string;
  /** Runs after every confirmed step, to read the chain again. */
  onConfirmed?: () => Promise<unknown> | unknown;
};

export const flowState = reactive({
  isOpen: false,
  title: "",
  subtitle: "",
  steps: [] as { label: string; detail: string; status: FlowStepStatus }[],
  stage: null as TransactionStage | null,
  outcome: "running" as FlowOutcome,
  errorMessage: "",
  errorLogs: [] as string[],
  /** Whether a failed transaction reached the chain and cost a fee. */
  wasSent: false,
  /** The signature of the last confirmed step. */
  lastSignature: null as string | null,
  doneTitle: "",
  doneMessage: "",
  doneProposal: null as string | null,
});

let activeRequest: FlowRequest | null = null;
let currentStepIndex = 0;
let settle: ((isDone: boolean) => void) | null = null;
/** The "still confirming" toast shown when the modal is closed mid-flight. */
let progressToastId: number | null = null;

const clearProgressToast = () => {
  if (progressToastId !== null) dismissToast(progressToastId);
  progressToastId = null;
};

const runFrom = async (stepIndex: number) => {
  const request = activeRequest;
  if (!request) return;
  flowState.outcome = "running";
  flowState.errorMessage = "";
  flowState.errorLogs = [];

  for (let index = stepIndex; index < request.steps.length; index++) {
    currentStepIndex = index;
    flowState.steps.forEach((step, position) => {
      step.status = position < index ? "done" : position === index ? "now" : "todo";
    });
    flowState.stage = "preparing";
    try {
      flowState.lastSignature = await sendTransaction({
        rpc: request.rpc,
        feePayer: request.signer,
        instructions: await request.steps[index].build(),
        onStage: (stage) => {
          flowState.stage = stage;
        },
      });
      flowState.steps[index].status = "done";
      await request.onConfirmed?.();
    } catch (error) {
      flowState.steps[index].status = "failed";
      flowState.stage = null;
      if (error instanceof WalletRejectedError) {
        flowState.outcome = "rejected";
      } else if (error instanceof TransactionExpiredError) {
        flowState.outcome = "expired";
        flowState.errorMessage = error.message;
      } else {
        flowState.outcome = "failed";
        flowState.errorMessage = error instanceof Error ? error.message : String(error);
        flowState.errorLogs = error instanceof TransactionFailedError ? error.logs : [];
        flowState.wasSent = error instanceof TransactionFailedError && error.wasSent;
      }
      clearProgressToast();
      if (!flowState.isOpen) {
        showToast("error", `${request.title} did not finish`, flowState.errorMessage);
        settle?.(false);
        settle = null;
      }
      return;
    }
  }

  flowState.stage = "confirmed";
  flowState.outcome = "done";
  clearProgressToast();
  if (!flowState.isOpen) showToast("success", request.doneTitle, request.doneMessage);
  settle?.(true);
  settle = null;
};

/**
 * Opens the progress modal and runs the steps. Resolves true once every step
 * is confirmed, and false when the user gives up after a failed step.
 */
export const runFlow = (request: FlowRequest): Promise<boolean> => {
  activeRequest = request;
  flowState.isOpen = true;
  flowState.title = request.title;
  flowState.subtitle = request.subtitle;
  flowState.doneTitle = request.doneTitle;
  flowState.doneMessage = request.doneMessage;
  flowState.doneProposal = request.doneProposal ?? null;
  flowState.lastSignature = null;
  flowState.wasSent = false;
  flowState.steps = request.steps.map((step) => ({
    label: step.label,
    detail: step.detail ?? "",
    status: "todo",
  }));
  return new Promise((resolve) => {
    settle = resolve;
    void runFrom(0);
  });
};

/** Tries the step that stopped again. Confirmed steps are not repeated. */
export const retryFlow = () => runFrom(currentStepIndex);

/**
 * Closes the modal. A transaction that is already on its way keeps going,
 * and a toast reports how it ended.
 */
export const closeFlow = () => {
  flowState.isOpen = false;
  if (flowState.outcome === "running") {
    progressToastId = showToast(
      "progress",
      "Confirming on Solana",
      "This usually takes a few seconds.",
    );
    return;
  }
  if (flowState.outcome !== "done") settle?.(false);
  settle = null;
  activeRequest = null;
};
