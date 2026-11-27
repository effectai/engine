import {
  type Address,
  type Base64EncodedBytes,
  createSolanaRpc,
  getBase64Encoder,
} from "@solana/kit";
import {
  type AccountFilter,
  decodeTokenAccount,
  TOKEN_PROGRAM_ADDRESS,
} from "@effectai/stake-voter";

export type DaoRpc = ReturnType<typeof createSolanaRpc>;

export const createRpc = (rpcUrl: string): DaoRpc => createSolanaRpc(rpcUrl);

const COMMITMENT = "confirmed" as const;
/** The most accounts getMultipleAccounts returns in one request. */
const MULTIPLE_ACCOUNTS_BATCH_SIZE = 100;

const CLOCK_SYSVAR_ADDRESS =
  "SysvarC1ock11111111111111111111111111111111" as Address;
/** `unix_timestamp` follows the slot, the epoch start and two epoch numbers. */
const CLOCK_UNIX_TIMESTAMP_OFFSET = 32;

const MINT_SUPPLY_OFFSET = 36;
const MINT_DECIMALS_OFFSET = 44;

const decodeBase64 = (encodedData: Base64EncodedBytes | string) =>
  Uint8Array.from(getBase64Encoder().encode(encodedData));

export const getAccountData = async (rpc: DaoRpc, accountAddress: Address) => {
  const { value: account } = await rpc
    .getAccountInfo(accountAddress, { encoding: "base64", commitment: COMMITMENT })
    .send();
  return account ? decodeBase64(account.data[0]) : null;
};

/** The data of each address, in order. Null where no account exists. */
export const getMultipleAccountData = async (
  rpc: DaoRpc,
  accountAddresses: Address[],
) => {
  const accountData: (Uint8Array | null)[] = [];
  for (
    let batchStart = 0;
    batchStart < accountAddresses.length;
    batchStart += MULTIPLE_ACCOUNTS_BATCH_SIZE
  ) {
    const { value: accounts } = await rpc
      .getMultipleAccounts(
        accountAddresses.slice(batchStart, batchStart + MULTIPLE_ACCOUNTS_BATCH_SIZE),
        { encoding: "base64", commitment: COMMITMENT },
      )
      .send();
    for (const account of accounts) {
      accountData.push(account ? decodeBase64(account.data[0]) : null);
    }
  }
  return accountData;
};

export type ProgramAccount = { address: Address; data: Uint8Array };

export const getProgramAccounts = async (
  rpc: DaoRpc,
  programAddress: Address,
  filters: AccountFilter[],
  dataSlice?: { offset: number; length: number },
): Promise<ProgramAccount[]> => {
  const accounts = await rpc
    .getProgramAccounts(programAddress, {
      encoding: "base64",
      commitment: COMMITMENT,
      filters,
      ...(dataSlice ? { dataSlice } : {}),
    })
    .send();
  return accounts.map((programAccount) => ({
    address: programAccount.pubkey,
    data: decodeBase64(programAccount.account.data[0]),
  }));
};

/** The chain's own clock. The programs compare against this, not wall time. */
export const getChainTime = async (rpc: DaoRpc): Promise<bigint> => {
  const clockData = await getAccountData(rpc, CLOCK_SYSVAR_ADDRESS);
  if (!clockData) throw new Error("The clock sysvar is missing.");
  return new DataView(
    clockData.buffer,
    clockData.byteOffset,
    clockData.byteLength,
  ).getBigInt64(CLOCK_UNIX_TIMESTAMP_OFFSET, true);
};

export const getLamports = async (rpc: DaoRpc, accountAddress: Address) => {
  const { value: lamports } = await rpc
    .getBalance(accountAddress, { commitment: COMMITMENT })
    .send();
  return BigInt(lamports);
};

export type MintInfo = { supply: bigint; decimals: number };

export const decodeMint = (data: Uint8Array): MintInfo => {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return {
    supply: view.getBigUint64(MINT_SUPPLY_OFFSET, true),
    decimals: view.getUint8(MINT_DECIMALS_OFFSET),
  };
};

export type OwnedTokenAccount = { address: Address; mint: Address; amount: bigint };

/** Every SPL token account a wallet or a program address owns. */
export const getTokenAccountsByOwner = async (
  rpc: DaoRpc,
  owner: Address,
): Promise<OwnedTokenAccount[]> => {
  const { value: tokenAccounts } = await rpc
    .getTokenAccountsByOwner(
      owner,
      { programId: TOKEN_PROGRAM_ADDRESS },
      { encoding: "base64", commitment: COMMITMENT },
    )
    .send();
  return tokenAccounts.flatMap((tokenAccount) => {
    const decoded = decodeTokenAccount(decodeBase64(tokenAccount.account.data[0]));
    return decoded
      ? [{ address: tokenAccount.pubkey, mint: decoded.mint, amount: decoded.amount }]
      : [];
  });
};

/** The newest transaction that touched an account, if any. */
export const getLatestSignature = async (rpc: DaoRpc, accountAddress: Address) => {
  const signatures = await rpc
    .getSignaturesForAddress(accountAddress, { limit: 1, commitment: COMMITMENT })
    .send();
  return signatures[0]?.signature ?? null;
};

export const isRpcHealthy = async (rpc: DaoRpc) => {
  try {
    return (await rpc.getHealth().send()) === "ok";
  } catch {
    return false;
  }
};
