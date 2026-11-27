// How to find the accounts of a DAO with getProgramAccounts, and how to read
// the two accounts that have no generated decoder: a stake account of the
// staking program and an SPL token account.

import {
  type Address,
  type Base58EncodedBytes,
  getAddressDecoder,
  getBase58Decoder,
} from "@solana/kit";

import { GovernanceAccountType } from "./@generated/governance/index.js";

export type AccountFilter =
  | { dataSize: bigint }
  | {
      memcmp: {
        offset: bigint;
        bytes: Base58EncodedBytes;
        encoding: "base58";
      };
    };

const matchBytes = (offset: number, bytes: Uint8Array): AccountFilter => ({
  memcmp: {
    offset: BigInt(offset),
    bytes: getBase58Decoder().decode(bytes) as Base58EncodedBytes,
    encoding: "base58",
  },
});

const matchAddress = (offset: number, address: Address): AccountFilter => ({
  memcmp: {
    offset: BigInt(offset),
    bytes: address as string as Base58EncodedBytes,
    encoding: "base58",
  },
});

/** Every governance account starts with its type in one byte. */
const matchAccountType = (accountType: GovernanceAccountType) =>
  matchBytes(0, Uint8Array.of(accountType));

/** Offset of the first address after the account type byte. */
const FIRST_ADDRESS_OFFSET = 1;
/** Offset of the second address, after the type byte and one address. */
const SECOND_ADDRESS_OFFSET = 33;

/** Every proposal of a governance, drafts included. */
export const getProposalFilters = (governance: Address): AccountFilter[] => [
  matchAccountType(GovernanceAccountType.ProposalV2),
  matchAddress(FIRST_ADDRESS_OFFSET, governance),
];

/** The actions of one proposal, or of every proposal of the program. */
export const getProposalTransactionFilters = (
  proposal?: Address,
): AccountFilter[] => [
  matchAccountType(GovernanceAccountType.ProposalTransactionV2),
  ...(proposal ? [matchAddress(FIRST_ADDRESS_OFFSET, proposal)] : []),
];

/** Every vote on every proposal of the program, community and council. */
export const getVoteRecordFilters = (): AccountFilter[] => [
  matchAccountType(GovernanceAccountType.VoteRecordV2),
];

/**
 * The start of a vote record, enough to list votes without their padding:
 * proposal, voter, the relinquished flag, the weight and the kind of vote.
 */
export const VOTE_RECORD_SUMMARY_SLICE = { offset: 1, length: 74 };

export type VoteChoice = "yes" | "no" | "abstain" | "veto";

export type VoteRecordSummary = {
  proposal: Address;
  voter: Address;
  /** Set when the record was relinquished after the vote was decided. */
  isRelinquished: boolean;
  weight: bigint;
  choice: VoteChoice;
};

/** Order of the variants of `Vote` in the governance program. */
const VOTE_CHOICES: VoteChoice[] = ["yes", "no", "abstain", "veto"];

/** Reads the bytes fetched with `VOTE_RECORD_SUMMARY_SLICE`. */
export const decodeVoteRecordSummary = (
  slice: Uint8Array,
): VoteRecordSummary | null => {
  if (slice.length < VOTE_RECORD_SUMMARY_SLICE.length) return null;
  const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
  const decodeAddress = getAddressDecoder();
  const choice = VOTE_CHOICES[view.getUint8(73)];
  if (!choice) return null;
  return {
    proposal: decodeAddress.decode(slice.subarray(0, 32)),
    voter: decodeAddress.decode(slice.subarray(32, 64)),
    isRelinquished: view.getUint8(64) !== 0,
    weight: view.getBigUint64(65, true),
    choice,
  };
};

/** Every vote on a proposal, community and council. */
export const getVoteRecordFiltersForProposal = (
  proposal: Address,
): AccountFilter[] => [
  matchAccountType(GovernanceAccountType.VoteRecordV2),
  matchAddress(FIRST_ADDRESS_OFFSET, proposal),
];

/** Every vote of a wallet, on any proposal of the governance program. */
export const getVoteRecordFiltersForVoter = (voter: Address): AccountFilter[] => [
  matchAccountType(GovernanceAccountType.VoteRecordV2),
  matchAddress(SECOND_ADDRESS_OFFSET, voter),
];

/*
 * Stake accounts. The layout mirrors program/src/stake.rs.
 */

/** Anchor discriminator of `StakeAccount` in the staking program. */
const STAKE_ACCOUNT_DISCRIMINATOR = Uint8Array.of(
  80, 158, 67, 124, 50, 189, 192, 255,
);
export const STAKE_ACCOUNT_SIZE = 112;
const STAKE_AMOUNT_OFFSET = 8;
const STAKE_AUTHORITY_OFFSET = 16;
const STAKE_START_TIME_OFFSET = 56;

/** Every stake account of the staking program, of any token. */
export const getStakeAccountFilters = (): AccountFilter[] => [
  { dataSize: BigInt(STAKE_ACCOUNT_SIZE) },
  matchBytes(0, STAKE_ACCOUNT_DISCRIMINATOR),
];

/** Every stake account of one wallet, of any token. */
export const getStakeAccountFiltersForAuthority = (
  authority: Address,
): AccountFilter[] => [
  ...getStakeAccountFilters(),
  matchAddress(STAKE_AUTHORITY_OFFSET, authority),
];

export type StakeAccountData = {
  amount: bigint;
  authority: Address;
  stakeStartTime: bigint;
};

/**
 * Reads a stake account. `StakeAccount.mint` is left out on purpose: the
 * staking program never sets it. Which token is staked is decided by the
 * mint of the vault, see `decodeTokenAccount`.
 */
export const decodeStakeAccount = (data: Uint8Array): StakeAccountData | null => {
  const hasDiscriminator = STAKE_ACCOUNT_DISCRIMINATOR.every(
    (discriminatorByte, byteIndex) => data[byteIndex] === discriminatorByte,
  );
  if (data.length !== STAKE_ACCOUNT_SIZE || !hasDiscriminator) return null;

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return {
    amount: view.getBigUint64(STAKE_AMOUNT_OFFSET, true),
    authority: getAddressDecoder().decode(
      data.subarray(STAKE_AUTHORITY_OFFSET, STAKE_AUTHORITY_OFFSET + 32),
    ),
    stakeStartTime: view.getBigInt64(STAKE_START_TIME_OFFSET, true),
  };
};

/*
 * SPL token accounts
 */

const TOKEN_ACCOUNT_SIZE = 165;
const TOKEN_ACCOUNT_OWNER_OFFSET = 32;
const TOKEN_ACCOUNT_AMOUNT_OFFSET = 64;

export type TokenAccountData = { mint: Address; owner: Address; amount: bigint };

export const decodeTokenAccount = (data: Uint8Array): TokenAccountData | null => {
  if (data.length < TOKEN_ACCOUNT_SIZE) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const decodeAddress = getAddressDecoder();
  return {
    mint: decodeAddress.decode(data.subarray(0, 32)),
    owner: decodeAddress.decode(
      data.subarray(TOKEN_ACCOUNT_OWNER_OFFSET, TOKEN_ACCOUNT_OWNER_OFFSET + 32),
    ),
    amount: view.getBigUint64(TOKEN_ACCOUNT_AMOUNT_OFFSET, true),
  };
};

/**
 * The stake of one stake account that counts for voting: the smaller of the
 * amount it claims and what its vault holds, and nothing at all unless the
 * vault holds the governing token. This is the plugin's rule.
 */
export const getCountedStakeAmount = ({
  stake,
  vault,
  governingTokenMint,
}: {
  stake: StakeAccountData;
  vault: TokenAccountData | null;
  governingTokenMint: Address;
}): bigint => {
  if (!vault || vault.mint !== governingTokenMint) return 0n;
  return stake.amount < vault.amount ? stake.amount : vault.amount;
};
