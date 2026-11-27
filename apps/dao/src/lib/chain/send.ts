import {
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  getTransactionEncoder,
  type IInstruction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  type Signature,
  signTransactionMessageWithSigners,
  type TransactionSigner,
} from "@solana/kit";

import type { DaoRpc } from "./rpc";

export type TransactionStage =
  | "preparing"
  | "awaitingWallet"
  | "sending"
  | "confirming"
  | "confirmed";

/** The user said no in their wallet. Nothing was sent. */
export class WalletRejectedError extends Error {
  constructor() {
    super("The request was rejected in the wallet.");
  }
}

/** The transaction ran and failed, in simulation or on-chain. */
export class TransactionFailedError extends Error {
  constructor(
    /** The most specific sentence found in the logs. */
    readonly reason: string,
    readonly logs: string[],
    /** Whether it reached the chain. A failed simulation costs nothing. */
    readonly wasSent: boolean,
  ) {
    super(reason);
  }
}

/** The network did not confirm it before its blockhash expired. */
export class TransactionExpiredError extends Error {
  constructor(readonly signature: Signature) {
    super("Solana did not confirm the transaction in time.");
  }
}

/** The largest transaction the network accepts, in bytes. */
export const MAX_TRANSACTION_SIZE = 1232;

const CONFIRMATION_POLL_INTERVAL_MILLISECONDS = 800;

const COMPUTE_BUDGET_PROGRAM_ADDRESS =
  "ComputeBudget111111111111111111111111111111" as IInstruction["programAddress"];
/** Index of `SetComputeUnitLimit` in the compute budget program. */
const SET_COMPUTE_UNIT_LIMIT_INSTRUCTION_INDEX = 2;

/** Raises the compute budget of a transaction. It adds no fee by itself. */
export const getComputeUnitLimitInstruction = (computeUnits: number): IInstruction => {
  const data = new Uint8Array(5);
  const view = new DataView(data.buffer);
  view.setUint8(0, SET_COMPUTE_UNIT_LIMIT_INSTRUCTION_INDEX);
  view.setUint32(1, computeUnits, true);
  return { programAddress: COMPUTE_BUDGET_PROGRAM_ADDRESS, accounts: [], data };
};

const buildMessage = (
  feePayer: TransactionSigner,
  instructions: IInstruction[],
  lifetime: { blockhash: Blockhash; lastValidBlockHeight: bigint },
) =>
  pipe(
    createTransactionMessage({ version: 0 }),
    (message) => setTransactionMessageFeePayerSigner(feePayer, message),
    (message) => setTransactionMessageLifetimeUsingBlockhash(lifetime, message),
    (message) => appendTransactionMessageInstructions(instructions, message),
  );

/** A placeholder with the right length, for measuring before a real one is known. */
const PLACEHOLDER_BLOCKHASH = "11111111111111111111111111111111" as Blockhash;

/** The size a transaction with these instructions has on the wire, in bytes. */
export const getTransactionSize = (
  feePayer: TransactionSigner,
  instructions: IInstruction[],
) =>
  getTransactionEncoder().encode(
    compileTransaction(
      buildMessage(feePayer, instructions, {
        blockhash: PLACEHOLDER_BLOCKHASH,
        lastValidBlockHeight: 0n,
      }),
    ),
  ).length;

const WALLET_REJECTION_PATTERN = /reject|denied|declin|cancel|user abort/i;
/** Code a wallet returns when its user declines, by convention. */
const WALLET_USER_REJECTED_CODE = 4001;

const isWalletRejection = (error: unknown) => {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return (
    code === WALLET_USER_REJECTED_CODE ||
    (typeof message === "string" && WALLET_REJECTION_PATTERN.test(message))
  );
};

const findLogs = (error: unknown): string[] => {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth++) {
    const logs = (current as { context?: { logs?: unknown } }).context?.logs;
    if (Array.isArray(logs)) return logs.map(String);
    current = (current as { cause?: unknown }).cause;
  }
  return [];
};

/**
 * The innermost message of an error chain. A failed preflight says only
 * "Transaction simulation failed"; the reason, such as a fee payer that
 * holds no SOL, is in its cause.
 */
const findInnermostMessage = (error: unknown): string => {
  let message = error instanceof Error ? error.message : String(error);
  let current: unknown = (error as { cause?: unknown } | null)?.cause;
  for (let depth = 0; depth < 4 && current; depth++) {
    if (current instanceof Error && current.message) message = current.message;
    current = (current as { cause?: unknown }).cause;
  }
  return message;
};

/** What the network says when the fee payer has never held SOL. */
const UNFUNDED_FEE_PAYER_PATTERN = /no record of a prior credit/i;

const describeSendError = (error: unknown, logs: string[]) => {
  const innermostMessage = findInnermostMessage(error);
  if (UNFUNDED_FEE_PAYER_PATTERN.test(innermostMessage)) {
    return "Your wallet has no SOL on this network to pay the network fee.";
  }
  return describeFailure(logs, innermostMessage);
};

const ANCHOR_ERROR_PATTERN = /Error Code: (\w+)\..*Error Message: (.+?)\.?$/;
const GOVERNANCE_ERROR_PATTERN = /GOVERNANCE-ERROR: (.+)$/;

/** The plainest sentence the logs give for why a transaction failed. */
export const describeFailure = (logs: string[], fallback: string) => {
  for (const logLine of [...logs].reverse()) {
    const anchorError = ANCHOR_ERROR_PATTERN.exec(logLine);
    if (anchorError) return `${anchorError[2]} (${anchorError[1]})`;
    const governanceError = GOVERNANCE_ERROR_PATTERN.exec(logLine);
    if (governanceError) return governanceError[1];
  }
  for (const logLine of [...logs].reverse()) {
    if (/insufficient (funds|lamports)/i.test(logLine)) {
      return "An account in this transaction does not hold enough to pay.";
    }
  }
  return fallback;
};

const wait = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

/**
 * Signs with the fee payer and any signer the instructions carry, sends, and
 * waits until the transaction is confirmed. Returns its signature.
 */
export const sendTransaction = async ({
  rpc,
  feePayer,
  instructions,
  onStage,
}: {
  rpc: DaoRpc;
  feePayer: TransactionSigner;
  instructions: IInstruction[];
  onStage?: (stage: TransactionStage) => void;
}): Promise<Signature> => {
  onStage?.("preparing");
  const { value: latestBlockhash } = await rpc
    .getLatestBlockhash({ commitment: "confirmed" })
    .send();
  const message = buildMessage(feePayer, instructions, latestBlockhash);

  onStage?.("awaitingWallet");
  let signedTransaction: Awaited<ReturnType<typeof signTransactionMessageWithSigners>>;
  try {
    signedTransaction = await signTransactionMessageWithSigners(message);
  } catch (error) {
    if (isWalletRejection(error)) throw new WalletRejectedError();
    throw error;
  }
  const signature = getSignatureFromTransaction(signedTransaction);

  onStage?.("sending");
  try {
    await rpc
      .sendTransaction(getBase64EncodedWireTransaction(signedTransaction), {
        encoding: "base64",
        preflightCommitment: "confirmed",
      })
      .send();
  } catch (error) {
    const logs = findLogs(error);
    throw new TransactionFailedError(describeSendError(error, logs), logs, false);
  }

  onStage?.("confirming");
  for (;;) {
    const {
      value: [status],
    } = await rpc.getSignatureStatuses([signature]).send();
    if (status?.err) {
      const transaction = await rpc
        .getTransaction(signature, {
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
          encoding: "base64",
        })
        .send()
        .catch(() => null);
      const logs = (transaction?.meta?.logMessages ?? []).map(String);
      throw new TransactionFailedError(
        describeFailure(logs, "The transaction failed on-chain."),
        logs,
        true,
      );
    }
    if (
      status?.confirmationStatus === "confirmed" ||
      status?.confirmationStatus === "finalized"
    ) {
      onStage?.("confirmed");
      return signature;
    }
    const blockHeight = await rpc.getBlockHeight({ commitment: "confirmed" }).send();
    if (blockHeight > latestBlockhash.lastValidBlockHeight) {
      throw new TransactionExpiredError(signature);
    }
    await wait(CONFIRMATION_POLL_INTERVAL_MILLISECONDS);
  }
};
