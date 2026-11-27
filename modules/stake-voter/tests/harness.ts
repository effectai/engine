import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  type Blockhash,
  createTransactionMessage,
  generateKeyPairSigner,
  getAddressDecoder,
  getTransactionEncoder,
  type IInstruction,
  type KeyPairSigner,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type TransactionSigner,
} from "@solana/kit";
import { getCreateAccountInstruction } from "@solana-program/system";
import {
  getCreateAssociatedTokenIdempotentInstruction,
  getInitializeMint2Instruction,
  getMintSize,
  getMintToInstruction,
  getTokenDecoder,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { Clock, FailedTransactionMetadata, LiteSVM } from "litesvm";

import {
  getClaimVestingInstruction as buildClaimVestingInstruction,
  getStakeInstruction,
  getTokenAccountAddress,
  getTopUpInstruction,
  getUnstakeInstruction,
  localProgramAddresses,
  repositoryRoot,
} from "../scripts/lib/staking-instructions.js";

const LAMPORTS_PER_SOL = 1_000_000_000n;
const SLOTS_PER_SECOND_NUMERATOR = 5n;
const SLOTS_PER_SECOND_DENOMINATOR = 2n;

export const SECONDS_PER_DAY = 86_400;
/** 2025-01-05 12:00:00 UTC, the age floor used by the tests. */
export const TEST_AGE_FLOOR = 1_736_074_800n;
/** 2026-11-09 12:00:00 UTC, 673 days after the age floor. */
export const TEST_START_TIME = TEST_AGE_FLOOR + 673n * BigInt(SECONDS_PER_DAY);

const artifact = (relativePath: string, howToBuild: string) => {
  const artifactPath = path.join(repositoryRoot, relativePath);
  if (!existsSync(artifactPath)) {
    throw new Error(
      `Missing ${relativePath}. Build it with: ${howToBuild}`,
    );
  }
  return artifactPath;
};

const readKeypairAddress = (keypairPath: string): Address => {
  const secretKeyBytes: number[] = JSON.parse(readFileSync(keypairPath, "utf-8"));
  return getAddressDecoder().decode(Uint8Array.from(secretKeyBytes.slice(32)));
};

export const programs = {
  governanceProgram: readKeypairAddress(
    artifact(
      "target/deploy-governance/spl_governance-keypair.json",
      "pnpm --filter @effectai/stake-voter build:governance",
    ),
  ),
  ...localProgramAddresses,
};

const programFiles: [Address, string, string][] = [
  [
    programs.governanceProgram,
    "target/deploy-governance/spl_governance.so",
    "pnpm --filter @effectai/stake-voter build:governance",
  ],
  [
    programs.stakeVoterProgram,
    "target/deploy/effect_stake_voter.so",
    "anchor build -p effect_stake_voter",
  ],
  [programs.vestingProgram, "target/deploy/effect_vesting.so", "anchor build"],
  [programs.rewardProgram, "target/deploy/effect_reward.so", "anchor build"],
];

/** The staking build with the real 7 day unstake delay. */
const STAKING_WITH_MAINNET_CONSTANTS: [string, string] = [
  "target/deploy-mainnet-constants/effect_staking.so",
  "pnpm --filter @effectai/stake-voter build:staking-mainnet-constants",
];
/** The default staking build. It has no unstake delay at all. */
const STAKING_DEFAULT_BUILD: [string, string] = [
  "target/deploy-default-constants/effect_staking.so",
  "pnpm --filter @effectai/stake-voter build:staking-default-constants",
];

const toPublicKey = (accountAddress: Address) => new PublicKey(accountAddress);

export class TransactionFailed extends Error {
  constructor(readonly logs: string[]) {
    super(`Transaction failed:\n${logs.join("\n")}`);
  }
}

export const createHarness = (
  startTime: bigint = TEST_START_TIME,
  {
    stakingWithoutUnstakeDelay = false,
  }: { stakingWithoutUnstakeDelay?: boolean } = {},
) => {
  const svm = new LiteSVM();
  const [stakingPath, stakingHowToBuild] = stakingWithoutUnstakeDelay
    ? STAKING_DEFAULT_BUILD
    : STAKING_WITH_MAINNET_CONSTANTS;
  for (const [programAddress, relativePath, howToBuild] of [
    ...programFiles,
    [programs.stakingProgram, stakingPath, stakingHowToBuild] as const,
  ]) {
    svm.addProgramFromFile(
      toPublicKey(programAddress),
      artifact(relativePath, howToBuild),
    );
  }

  const setTime = (unixTimestamp: bigint) => {
    const clock = svm.getClock();
    const elapsedSeconds = unixTimestamp - clock.unixTimestamp;
    const elapsedSlots =
      elapsedSeconds > 0n
        ? (elapsedSeconds * SLOTS_PER_SECOND_NUMERATOR) /
            SLOTS_PER_SECOND_DENOMINATOR +
          1n
        : 1n;
    svm.setClock(
      new Clock(
        clock.slot + elapsedSlots,
        clock.epochStartTimestamp,
        clock.epoch,
        clock.leaderScheduleEpoch,
        unixTimestamp,
      ),
    );
    svm.expireBlockhash();
  };
  setTime(startTime);

  const now = () => svm.getClock().unixTimestamp;
  const advanceTime = (seconds: number | bigint) => setTime(now() + BigInt(seconds));
  /** Moves to the next slot without moving the wall clock. */
  const nextSlot = () => setTime(now());

  const run = async (
    feePayer: TransactionSigner,
    instructions: IInstruction[],
  ) => {
    const transactionMessage = pipe(
      createTransactionMessage({ version: 0 }),
      (message) => setTransactionMessageFeePayerSigner(feePayer, message),
      (message) =>
        setTransactionMessageLifetimeUsingBlockhash(
          {
            blockhash: svm.latestBlockhash() as Blockhash,
            lastValidBlockHeight: 2n ** 62n,
          },
          message,
        ),
      (message) => appendTransactionMessageInstructions(instructions, message),
    );
    const signedTransaction =
      await signTransactionMessageWithSigners(transactionMessage);
    const result = svm.sendTransaction(
      VersionedTransaction.deserialize(
        Uint8Array.from(getTransactionEncoder().encode(signedTransaction)),
      ),
    );
    // Identical transactions later in a test must not be seen as replays.
    svm.expireBlockhash();
    return result;
  };

  /** Sends a transaction that must succeed. Returns its logs. */
  const send = async (
    feePayer: TransactionSigner,
    instructions: IInstruction[],
  ) => {
    const result = await run(feePayer, instructions);
    if (result instanceof FailedTransactionMetadata) {
      throw new TransactionFailed(result.meta().logs());
    }
    return result.logs();
  };

  /** Sends a transaction that must fail. Returns its logs as one string. */
  const sendExpectingFailure = async (
    feePayer: TransactionSigner,
    instructions: IInstruction[],
  ) => {
    const result = await run(feePayer, instructions);
    if (!(result instanceof FailedTransactionMetadata)) {
      throw new Error(
        `Expected the transaction to fail, but it succeeded:\n${result.logs().join("\n")}`,
      );
    }
    return `${result.toString()}\n${result.meta().logs().join("\n")}`;
  };

  const createWallet = async (solAmount = 100n): Promise<KeyPairSigner> => {
    const wallet = await generateKeyPairSigner();
    svm.airdrop(toPublicKey(wallet.address), solAmount * LAMPORTS_PER_SOL);
    return wallet;
  };

  const getAccountData = (accountAddress: Address) => {
    const account = svm.getAccount(toPublicKey(accountAddress));
    if (!account || account.lamports === 0) return null;
    return Uint8Array.from(account.data);
  };

  const requireAccountData = (accountAddress: Address) => {
    const data = getAccountData(accountAddress);
    if (!data) throw new Error(`Account ${accountAddress} does not exist`);
    return data;
  };

  const getAccountOwner = (accountAddress: Address) => {
    const account = svm.getAccount(toPublicKey(accountAddress));
    return account ? address(account.owner.toBase58()) : null;
  };

  const getLamports = (accountAddress: Address) =>
    svm.getBalance(toPublicKey(accountAddress)) ?? 0n;

  /** Writes an account directly, to build states no program would create. */
  const setAccount = (
    accountAddress: Address,
    owner: Address,
    data: Uint8Array,
  ) => {
    svm.setAccount(toPublicKey(accountAddress), {
      lamports: Number(svm.minimumBalanceForRentExemption(BigInt(data.length))),
      data,
      owner: toPublicKey(owner),
      executable: false,
      rentEpoch: 0,
    });
  };

  /*
   * Tokens
   */

  const createMint = async (mintAuthority: KeyPairSigner, decimals = 6) => {
    const mint = await generateKeyPairSigner();
    await send(mintAuthority, [
      getCreateAccountInstruction({
        payer: mintAuthority,
        newAccount: mint,
        lamports: svm.minimumBalanceForRentExemption(BigInt(getMintSize())),
        space: getMintSize(),
        programAddress: TOKEN_PROGRAM_ADDRESS,
      }),
      getInitializeMint2Instruction({
        mint: mint.address,
        decimals,
        mintAuthority: mintAuthority.address,
      }),
    ]);
    return mint.address;
  };

  const mintTokens = async (
    mint: Address,
    mintAuthority: KeyPairSigner,
    owner: Address,
    amount: bigint,
  ) => {
    const tokenAccount = await getTokenAccountAddress(mint, owner);
    await send(mintAuthority, [
      getCreateAssociatedTokenIdempotentInstruction({
        payer: mintAuthority,
        ata: tokenAccount,
        owner,
        mint,
      }),
      getMintToInstruction({
        mint,
        token: tokenAccount,
        mintAuthority,
        amount,
      }),
    ]);
    return tokenAccount;
  };

  const getTokenBalance = (tokenAccount: Address) => {
    const data = getAccountData(tokenAccount);
    return data ? getTokenDecoder().decode(data).amount : 0n;
  };

  /*
   * Staking, through the real staking, vesting and reward programs
   */

  const stake = async (
    staker: KeyPairSigner,
    mint: Address,
    amount: bigint,
  ) => {
    const stakeAccount = await generateKeyPairSigner();
    await send(staker, [
      await getStakeInstruction({ staker, mint, stakeAccount, amount }),
    ]);
    return stakeAccount.address;
  };

  const topUp = async (
    staker: KeyPairSigner,
    mint: Address,
    stakeAccount: Address,
    amount: bigint,
  ) =>
    send(staker, [
      await getTopUpInstruction({ staker, mint, stakeAccount, amount }),
    ]);

  const unstake = async (
    staker: KeyPairSigner,
    mint: Address,
    stakeAccount: Address,
    amount: bigint,
  ) => {
    const vestingAccount = await generateKeyPairSigner();
    await send(staker, [
      await getUnstakeInstruction({
        staker,
        mint,
        stakeAccount,
        vestingAccount,
        amount,
      }),
    ]);
    return vestingAccount.address;
  };

  const getClaimVestingInstruction = (
    staker: KeyPairSigner,
    mint: Address,
    vestingAccount: Address,
  ) => buildClaimVestingInstruction({ staker, mint, vestingAccount });

  return {
    svm,
    programs,
    now,
    setTime,
    advanceTime,
    nextSlot,
    send,
    sendExpectingFailure,
    createWallet,
    getAccountData,
    requireAccountData,
    getAccountOwner,
    getLamports,
    setAccount,
    createMint,
    getTokenAccountAddress,
    mintTokens,
    getTokenBalance,
    stake,
    topUp,
    unstake,
    getClaimVestingInstruction,
    mintRentLamports: svm.minimumBalanceForRentExemption(BigInt(getMintSize())),
  };
};

export type Harness = ReturnType<typeof createHarness>;
