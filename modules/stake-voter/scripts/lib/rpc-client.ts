import { readFileSync } from "node:fs";

import {
  type Address,
  airdropFactory,
  appendTransactionMessageInstructions,
  assertTransactionIsFullySigned,
  type Base58EncodedBytes,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  getBase58Decoder,
  getBase64Encoder,
  getSignatureFromTransaction,
  type IInstruction,
  type KeyPairSigner,
  lamports,
  pipe,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type TransactionSigner,
} from "@solana/kit";

const MAINNET_GENESIS_HASH = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const LAMPORTS_PER_SOL = 1_000_000_000n;
const STAKE_ACCOUNT_DISCRIMINATOR = Uint8Array.from([
  80, 158, 67, 124, 50, 189, 192, 255,
]);
/** Offset of `authority` in a stake account: discriminator, then amount. */
const STAKE_AUTHORITY_OFFSET = 16n;

/** ws://host:port+1 for a local validator, wss://host otherwise. */
const toWebSocketUrl = (rpcUrl: string) => {
  const url = new URL(rpcUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  if (url.port) url.port = String(Number(url.port) + 1);
  return url.toString();
};

export const loadKeypair = async (keypairPath: string): Promise<KeyPairSigner> =>
  createKeyPairSignerFromBytes(
    Uint8Array.from(JSON.parse(readFileSync(keypairPath, "utf-8"))),
  );

export const createRpcClient = async (
  rpcUrl: string,
  { allowMainnet = false }: { allowMainnet?: boolean } = {},
) => {
  const rpc = createSolanaRpc(rpcUrl);
  const rpcSubscriptions = createSolanaRpcSubscriptions(toWebSocketUrl(rpcUrl));
  const sendAndConfirmTransaction = sendAndConfirmTransactionFactory({
    rpc,
    rpcSubscriptions,
  });

  // These scripts sign and send. They refuse mainnet unless told otherwise.
  const genesisHash = await rpc.getGenesisHash().send();
  if (genesisHash === MAINNET_GENESIS_HASH && !allowMainnet) {
    throw new Error(
      "This RPC is mainnet. Pass --allow-mainnet if that is really intended.",
    );
  }

  const send = async (
    feePayer: TransactionSigner,
    instructions: IInstruction[],
  ) => {
    const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
    const transactionMessage = pipe(
      createTransactionMessage({ version: 0 }),
      (message) => setTransactionMessageFeePayerSigner(feePayer, message),
      (message) =>
        setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, message),
      (message) => appendTransactionMessageInstructions(instructions, message),
    );
    const signedTransaction =
      await signTransactionMessageWithSigners(transactionMessage);
    assertTransactionIsFullySigned(signedTransaction);
    await sendAndConfirmTransaction(signedTransaction, {
      commitment: "confirmed",
    });
    return getSignatureFromTransaction(signedTransaction);
  };

  /** Sends a transaction that is expected to fail and returns the error text. */
  const sendExpectingFailure = async (
    feePayer: TransactionSigner,
    instructions: IInstruction[],
  ) => {
    try {
      await send(feePayer, instructions);
    } catch (error) {
      const context = (error as { context?: unknown }).context;
      const cause = (error as { cause?: unknown }).cause;
      const contextText = JSON.stringify(context ?? {}, (_key, value) =>
        typeof value === "bigint" ? value.toString() : value,
      );
      return [String(error), contextText, String(cause ?? "")].join(" ");
    }
    throw new Error("Expected the transaction to fail, but it succeeded.");
  };

  const airdrop = async (recipient: Address, solAmount: bigint) =>
    airdropFactory({ rpc, rpcSubscriptions })({
      recipientAddress: recipient,
      lamports: lamports(solAmount * LAMPORTS_PER_SOL),
      commitment: "confirmed",
    });

  const getAccountData = async (accountAddress: Address) => {
    const { value: account } = await rpc
      .getAccountInfo(accountAddress, {
        encoding: "base64",
        commitment: "confirmed",
      })
      .send();
    return account
      ? Uint8Array.from(getBase64Encoder().encode(account.data[0]))
      : null;
  };

  const requireAccountData = async (accountAddress: Address) => {
    const data = await getAccountData(accountAddress);
    if (!data) throw new Error(`Account ${accountAddress} does not exist`);
    return data;
  };

  const getTokenBalance = async (tokenAccount: Address) => {
    const { value: balance } = await rpc
      .getTokenAccountBalance(tokenAccount, { commitment: "confirmed" })
      .send();
    return BigInt(balance.amount);
  };

  /** The chain's own clock, which is what the programs compare against. */
  const getChainTime = async () => {
    const slot = await rpc.getSlot({ commitment: "confirmed" }).send();
    const blockTime = await rpc.getBlockTime(slot).send();
    return BigInt(blockTime);
  };

  const waitUntilChainTime = async (unixTimestamp: bigint) => {
    while ((await getChainTime()) <= unixTimestamp) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  };

  /** Every stake account of a wallet. A wallet can have several. */
  const getStakeAccounts = async (stakingProgram: Address, staker: Address) => {
    const stakeAccounts = await rpc
      .getProgramAccounts(stakingProgram, {
        encoding: "base64",
        commitment: "confirmed",
        dataSlice: { offset: 0, length: 0 },
        filters: [
          {
            memcmp: {
              offset: 0n,
              encoding: "base58",
              bytes: getBase58Decoder().decode(
                STAKE_ACCOUNT_DISCRIMINATOR,
              ) as Base58EncodedBytes,
            },
          },
          {
            memcmp: {
              offset: STAKE_AUTHORITY_OFFSET,
              encoding: "base58",
              bytes: staker as string as Base58EncodedBytes,
            },
          },
        ],
      })
      .send();
    return stakeAccounts.map((stakeAccount) => stakeAccount.pubkey);
  };

  return {
    rpc,
    send,
    sendExpectingFailure,
    airdrop,
    getAccountData,
    requireAccountData,
    getTokenBalance,
    getChainTime,
    waitUntilChainTime,
    getStakeAccounts,
  };
};

export type RpcClient = Awaited<ReturnType<typeof createRpcClient>>;
