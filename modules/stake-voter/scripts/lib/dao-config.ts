import { address, type Address } from "@solana/kit";

import { MAX_DEPOSIT_EXEMPT_PROPOSAL_COUNT } from "../../clients/js/proposal.js";

/**
 * Every setting of a DAO. Nothing here has a default. The settings still to
 * choose before mainnet (pass threshold, max voter weight, council, age floor)
 * are plain fields, and a config file must state each one.
 */
export type DaoConfig = {
  realmName: string;

  /** How long Yes and No votes and vetoes are accepted. */
  votingBaseTimeSeconds: number;
  /** Wait between the end of voting and execution. */
  minTransactionHoldUpTimeSeconds: number;
  /**
   * Open proposals that pay no SOL deposit. 0 means every proposal pays.
   * 254 is the most the governance program accepts and switches the deposit
   * off in practice: it would only return with 255 proposals open at once.
   */
  depositExemptProposalCount: number;

  /** Still to choose. Yes must reach this share of max voter weight. 1 to 100. */
  yesVoteThresholdPercent: number;
  /** Still to choose. In voting power base units, not EFFECT. */
  maxVoterWeight: bigint;

  /** Still to choose. Each member gets one council token. Wallets or vaults. */
  councilMembers: Address[];
  /** Still to choose. Share of council tokens needed to veto. 1 to 100. */
  councilVetoThresholdPercent: number;
  /** Still to choose. Who can add and remove council members after setup. */
  councilMintAuthority: Address;

  /** Still to choose. Stake age before this unix time does not count. */
  ageFloorTimestamp: bigint;
  ageBonusFullAfterDays: number;
  maxAgeBonusBasisPoints: number;
  /** Must equal the unstake delay of the deployed staking program. */
  unstakeDelaySeconds: bigint;
  /** In governing token base units. */
  proposalFeeAmount: bigint;
  /**
   * The least a wallet must have staked to vote, in governing token base
   * units, before the age bonus. 0 lets any stake vote.
   */
  minStakeToVoteAmount: bigint;
  /** 32 bytes. */
  constitutionHash: Uint8Array;
};

const MAX_REALM_NAME_BYTES = 32;


const requireField = (source: Record<string, unknown>, fieldName: string) => {
  const value = source[fieldName];
  if (value === undefined || value === null || value === "") {
    throw new Error(`DAO config is missing "${fieldName}". No default exists.`);
  }
  return value;
};

const requireInteger = (source: Record<string, unknown>, fieldName: string) => {
  const value = requireField(source, fieldName);
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`DAO config "${fieldName}" must be a whole number.`);
  }
  return value;
};

const requirePercent = (source: Record<string, unknown>, fieldName: string) => {
  const value = requireInteger(source, fieldName);
  if (value < 1 || value > 100) {
    throw new Error(`DAO config "${fieldName}" must be between 1 and 100.`);
  }
  return value;
};

// Amounts and timestamps are written as strings in JSON so they keep 64 bits.
const requireBigInt = (source: Record<string, unknown>, fieldName: string) => {
  const value = requireField(source, fieldName);
  if (typeof value !== "string" || !/^-?\d+$/.test(value)) {
    throw new Error(
      `DAO config "${fieldName}" must be a whole number written as a string.`,
    );
  }
  return BigInt(value);
};

const parseHash = (value: unknown, fieldName: string) => {
  if (typeof value !== "string" || !/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error(`DAO config "${fieldName}" must be 64 hex characters.`);
  }
  return Uint8Array.from(Buffer.from(value, "hex"));
};

export const parseDaoConfig = (source: Record<string, unknown>): DaoConfig => {
  const councilMembers = requireField(source, "councilMembers");
  if (!Array.isArray(councilMembers) || councilMembers.length === 0) {
    throw new Error('DAO config "councilMembers" must list at least one address.');
  }

  const config: DaoConfig = {
    realmName: String(requireField(source, "realmName")),
    votingBaseTimeSeconds: requireInteger(source, "votingBaseTimeSeconds"),
    minTransactionHoldUpTimeSeconds: requireInteger(
      source,
      "minTransactionHoldUpTimeSeconds",
    ),
    depositExemptProposalCount: requireInteger(
      source,
      "depositExemptProposalCount",
    ),
    yesVoteThresholdPercent: requirePercent(source, "yesVoteThresholdPercent"),
    maxVoterWeight: requireBigInt(source, "maxVoterWeight"),
    councilMembers: councilMembers.map((member) => address(String(member))),
    councilVetoThresholdPercent: requirePercent(
      source,
      "councilVetoThresholdPercent",
    ),
    councilMintAuthority: address(
      String(requireField(source, "councilMintAuthority")),
    ),
    ageFloorTimestamp: requireBigInt(source, "ageFloorTimestamp"),
    ageBonusFullAfterDays: requireInteger(source, "ageBonusFullAfterDays"),
    maxAgeBonusBasisPoints: requireInteger(source, "maxAgeBonusBasisPoints"),
    unstakeDelaySeconds: requireBigInt(source, "unstakeDelaySeconds"),
    proposalFeeAmount: requireBigInt(source, "proposalFeeAmount"),
    minStakeToVoteAmount: requireBigInt(source, "minStakeToVoteAmount"),
    constitutionHash: parseHash(
      requireField(source, "constitutionHash"),
      "constitutionHash",
    ),
  };

  // The realm name seeds the realm address, and a seed holds 32 bytes.
  if (Buffer.byteLength(config.realmName, "utf-8") > MAX_REALM_NAME_BYTES) {
    throw new Error(
      `DAO config "realmName" must be at most ${MAX_REALM_NAME_BYTES} bytes.`,
    );
  }
  if (config.depositExemptProposalCount > MAX_DEPOSIT_EXEMPT_PROPOSAL_COUNT) {
    throw new Error(
      `DAO config "depositExemptProposalCount" must be at most ${MAX_DEPOSIT_EXEMPT_PROPOSAL_COUNT}.`,
    );
  }
  assertVotingTimeBelowUnstakeDelay(config);
  return config;
};

/**
 * The hard rule of the DAO. Without a vote lock, the unstake delay is what
 * stops the same tokens voting twice on one proposal. The plugin enforces the
 * same rule on every vote.
 */
export const assertVotingTimeBelowUnstakeDelay = (config: DaoConfig) => {
  const maxVotingTime = BigInt(config.votingBaseTimeSeconds);
  if (maxVotingTime >= config.unstakeDelaySeconds) {
    throw new Error(
      `Voting time (${maxVotingTime}s) must stay below the unstake delay (${config.unstakeDelaySeconds}s).`,
    );
  }
};
