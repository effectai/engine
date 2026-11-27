import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  AccountRole,
  type Address,
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
  type IAccountMeta,
  type IAccountSignerMeta,
  type IInstruction,
  type TransactionSigner,
} from "@solana/kit";
import {
  findAssociatedTokenPda,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";

// Instructions for the local staking, vesting and reward programs, built from
// the IDLs in /idls. Those carry the local program addresses. The generated
// @effectai/staking client carries the mainnet address, so tests and local
// scripts cannot use it.

export const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);

const SYSTEM_PROGRAM_ADDRESS = address("11111111111111111111111111111111");
const RENT_SYSVAR_ADDRESS = address(
  "SysvarRent111111111111111111111111111111111",
);
const DEFAULT_LOCK_DURATION_SECONDS = 30n * 86_400n;

type AnchorIdl = {
  address: string;
  instructions: {
    name: string;
    discriminator: number[];
    accounts: { name: string; writable?: boolean; signer?: boolean }[];
  }[];
};

export const readLocalIdl = (name: string): AnchorIdl => {
  const idlPath = path.join(repositoryRoot, "idls", `${name}.json`);
  try {
    return JSON.parse(readFileSync(idlPath, "utf-8"));
  } catch {
    throw new Error(
      `Missing idls/${name}.json. Build it with: pnpm build:anchor (repository root)`,
    );
  }
};

const stakingIdl = readLocalIdl("effect_staking");
const vestingIdl = readLocalIdl("effect_vesting");
const rewardIdl = readLocalIdl("effect_reward");
const stakeVoterIdl = readLocalIdl("effect_stake_voter");

export const localProgramAddresses = {
  stakeVoterProgram: address(stakeVoterIdl.address),
  stakingProgram: address(stakingIdl.address),
  vestingProgram: address(vestingIdl.address),
  rewardProgram: address(rewardIdl.address),
};

const isSigner = (
  value: Address | TransactionSigner,
): value is TransactionSigner => typeof value !== "string";

/** Builds an instruction for an Anchor program straight from its IDL. */
const buildAnchorInstruction = (
  idl: AnchorIdl,
  instructionName: string,
  accounts: Record<string, Address | TransactionSigner>,
  argumentBytes: Uint8Array,
): IInstruction => {
  const instruction = idl.instructions.find(
    (candidate) => candidate.name === instructionName,
  );
  if (!instruction) throw new Error(`No instruction ${instructionName} in IDL`);

  const accountMetas: (IAccountMeta | IAccountSignerMeta)[] =
    instruction.accounts.map((idlAccount) => {
      const value = accounts[idlAccount.name];
      if (!value) throw new Error(`Missing account ${idlAccount.name}`);
      if (idlAccount.signer) {
        if (!isSigner(value)) {
          throw new Error(`Account ${idlAccount.name} must be a signer`);
        }
        return {
          address: value.address,
          role: idlAccount.writable
            ? AccountRole.WRITABLE_SIGNER
            : AccountRole.READONLY_SIGNER,
          signer: value,
        };
      }
      return {
        address: isSigner(value) ? value.address : value,
        role: idlAccount.writable ? AccountRole.WRITABLE : AccountRole.READONLY,
      };
    });

  return {
    programAddress: address(idl.address),
    accounts: accountMetas,
    data: Uint8Array.from([...instruction.discriminator, ...argumentBytes]),
  };
};

const encodeU64 = (value: bigint) => {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, value, true);
  return bytes;
};

const encodeU128 = (value: bigint) => {
  const bytes = new Uint8Array(16);
  const view = new DataView(bytes.buffer);
  view.setBigUint64(0, value & 0xffff_ffff_ffff_ffffn, true);
  view.setBigUint64(8, value >> 64n, true);
  return bytes;
};

const deriveFrom = async (programAddress: Address, seedAddress: Address) => {
  const [derivedAddress] = await getProgramDerivedAddress({
    programAddress,
    seeds: [getAddressEncoder().encode(seedAddress)],
  });
  return derivedAddress;
};

export const getTokenAccountAddress = async (mint: Address, owner: Address) => {
  const [tokenAccount] = await findAssociatedTokenPda({
    mint,
    owner,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  return tokenAccount;
};

export const getStakeInstruction = async ({
  staker,
  mint,
  stakeAccount,
  amount,
  lockDurationSeconds = DEFAULT_LOCK_DURATION_SECONDS,
}: {
  staker: TransactionSigner;
  mint: Address;
  /** A new keypair. Stake accounts are not derived addresses. */
  stakeAccount: TransactionSigner;
  amount: bigint;
  lockDurationSeconds?: bigint;
}) =>
  buildAnchorInstruction(
    stakingIdl,
    "stake",
    {
      mint,
      user_token_account: await getTokenAccountAddress(mint, staker.address),
      stake_account: stakeAccount,
      stake_vault_token_account: await deriveFrom(
        localProgramAddresses.stakingProgram,
        stakeAccount.address,
      ),
      authority: staker,
      system_program: SYSTEM_PROGRAM_ADDRESS,
      token_program: TOKEN_PROGRAM_ADDRESS,
      rent: RENT_SYSVAR_ADDRESS,
    },
    Uint8Array.from([...encodeU64(amount), ...encodeU128(lockDurationSeconds)]),
  );

export const getTopUpInstruction = async ({
  staker,
  mint,
  stakeAccount,
  amount,
}: {
  staker: TransactionSigner;
  mint: Address;
  stakeAccount: Address;
  amount: bigint;
}) =>
  buildAnchorInstruction(
    stakingIdl,
    "topup",
    {
      user_token_account: await getTokenAccountAddress(mint, staker.address),
      stake_account: stakeAccount,
      stake_vault_token_account: await deriveFrom(
        localProgramAddresses.stakingProgram,
        stakeAccount,
      ),
      authority: staker,
      token_program: TOKEN_PROGRAM_ADDRESS,
    },
    encodeU64(amount),
  );

export const getUnstakeInstruction = async ({
  staker,
  mint,
  stakeAccount,
  vestingAccount,
  amount,
}: {
  staker: TransactionSigner;
  mint: Address;
  stakeAccount: Address;
  /** A new keypair for the vesting account that holds the unstaked tokens. */
  vestingAccount: TransactionSigner;
  amount: bigint;
}) =>
  buildAnchorInstruction(
    stakingIdl,
    "unstake",
    {
      authority: staker,
      stake_account: stakeAccount,
      stake_vault_token_account: await deriveFrom(
        localProgramAddresses.stakingProgram,
        stakeAccount,
      ),
      reward_account: await deriveFrom(
        localProgramAddresses.rewardProgram,
        stakeAccount,
      ),
      vesting_account: vestingAccount,
      vesting_vault_token_account: await deriveFrom(
        localProgramAddresses.vestingProgram,
        vestingAccount.address,
      ),
      recipient_token_account: await getTokenAccountAddress(
        mint,
        staker.address,
      ),
      system_program: SYSTEM_PROGRAM_ADDRESS,
      token_program: TOKEN_PROGRAM_ADDRESS,
      reward_program: localProgramAddresses.rewardProgram,
      vesting_program: localProgramAddresses.vestingProgram,
      rent: RENT_SYSVAR_ADDRESS,
      mint,
    },
    encodeU64(amount),
  );

export const getClaimVestingInstruction = async ({
  staker,
  mint,
  vestingAccount,
}: {
  staker: TransactionSigner;
  mint: Address;
  vestingAccount: Address;
}) =>
  buildAnchorInstruction(
    vestingIdl,
    "claim",
    {
      vesting_account: vestingAccount,
      vesting_vault_token_account: await deriveFrom(
        localProgramAddresses.vestingProgram,
        vestingAccount,
      ),
      recipient_token_account: await getTokenAccountAddress(
        mint,
        staker.address,
      ),
      authority: staker,
      token_program: TOKEN_PROGRAM_ADDRESS,
    },
    new Uint8Array(),
  );
