// Read only views of a proposal: where it is in its life, when each phase
// ends, and whether it passes. They mirror the rules in
// governance/program/src/state/proposal.rs at the pinned commit, so the app
// and the command line show what the program will decide.

import type { Option } from "@solana/kit";

import {
  type GovernanceConfig,
  type GovernanceV2,
  type MintMaxVoterWeightSource,
  ProposalState,
  type ProposalV2,
  type VoteThreshold,
} from "./@generated/governance/index.js";

/** The base of the SOL deposit. A constant of the governance program. */
export const PROPOSAL_DEPOSIT_BASE_LAMPORTS = 100_000_000n;

/**
 * The highest `depositExemptProposalCount` the governance program accepts. It
 * reserves 255 and rejects it. At this value the SOL deposit is off in practice.
 */
export const MAX_DEPOSIT_EXEMPT_PROPOSAL_COUNT = 254;

/** `MintMaxVoterWeightSource::SUPPLY_FRACTION_BASE` in the governance program. */
const SUPPLY_FRACTION_BASE = 10_000_000_000n;

const PERCENT = 100n;

const unwrapOption = <TValue>(option: Option<TValue>): TValue | null =>
  option.__option === "Some" ? option.value : null;

const getYesVotePercentage = (voteThreshold: VoteThreshold): number | null =>
  voteThreshold.__kind === "YesVotePercentage" ? voteThreshold.fields[0] : null;

/** Rounds up, as `get_min_vote_threshold_weight` does. */
const getPercentageOf = (percentage: number, total: bigint): bigint =>
  (BigInt(percentage) * total + PERCENT - 1n) / PERCENT;

/**
 * Where a proposal is in its life. The governance program stores fewer states
 * than this. Voting and "voting ended, not finalized" are both the on-chain
 * state Voting, told apart by the clock.
 */
export type ProposalStage =
  | "draft"
  | "voting"
  | "awaitingFinalize"
  /** Passed with no actions. It stays here until its author completes it. */
  | "succeeded"
  | "holdUp"
  | "readyToExecute"
  | "executing"
  | "executionError"
  | "completed"
  | "defeated"
  | "vetoed"
  | "cancelled";

export type ProposalTimes = {
  createdAt: bigint;
  votingStartedAt: bigint | null;
  /** Votes and vetoes are accepted until here. */
  votingEndsAt: bigint | null;
  /** When the result was recorded. Hold-up counts from here. */
  votingCompletedAt: bigint | null;
  closedAt: bigint | null;
};

export const getProposalTimes = ({
  proposal,
  governanceConfig,
}: {
  proposal: ProposalV2;
  governanceConfig: GovernanceConfig;
}): ProposalTimes => {
  const votingStartedAt = unwrapOption(proposal.votingAt);
  // The program measures an open vote against the governance's current
  // settings, so a config change moves these times for open proposals too.
  const votingEndsAt =
    votingStartedAt === null
      ? null
      : votingStartedAt + BigInt(governanceConfig.votingBaseTime);

  return {
    createdAt: proposal.draftAt,
    votingStartedAt,
    votingEndsAt,
    votingCompletedAt: unwrapOption(proposal.votingCompletedAt),
    closedAt: unwrapOption(proposal.closedAt),
  };
};

/** How many actions a proposal holds, and how many have run. */
export const getProposalActionCounts = (proposal: ProposalV2) => {
  const yesOption = proposal.options[0];
  return {
    total: yesOption?.transactionsCount ?? 0,
    executed: yesOption?.transactionsExecutedCount ?? 0,
  };
};

/**
 * `holdUpTimes` are the hold-up times of the actions that have not run yet,
 * in seconds. Without them the governance minimum is used, which is what the
 * app sets on every action it creates.
 */
export const getProposalStage = ({
  proposal,
  governanceConfig,
  currentUnixTimestamp,
  holdUpTimes,
}: {
  proposal: ProposalV2;
  governanceConfig: GovernanceConfig;
  currentUnixTimestamp: bigint;
  holdUpTimes?: number[];
}): ProposalStage => {
  switch (proposal.state) {
    case ProposalState.Draft:
    case ProposalState.SigningOff:
      return "draft";
    case ProposalState.Voting: {
      const { votingEndsAt } = getProposalTimes({ proposal, governanceConfig });
      if (votingEndsAt === null || currentUnixTimestamp <= votingEndsAt) {
        return "voting";
      }
      return "awaitingFinalize";
    }
    case ProposalState.Succeeded: {
      if (getProposalActionCounts(proposal).total === 0) return "succeeded";
      const executableAt = getEarliestExecutionTime({
        proposal,
        governanceConfig,
        holdUpTimes,
      });
      return executableAt !== null && currentUnixTimestamp > executableAt
        ? "readyToExecute"
        : "holdUp";
    }
    case ProposalState.Executing:
      return "executing";
    case ProposalState.ExecutingWithErrors:
      return "executionError";
    case ProposalState.Completed:
      return "completed";
    case ProposalState.Defeated:
      return "defeated";
    case ProposalState.Vetoed:
      return "vetoed";
    case ProposalState.Cancelled:
      return "cancelled";
  }
};

/**
 * The end of the hold-up. An action of a passed proposal can run once the
 * clock is past it. The program compares `voting_completed_at + hold_up_time`
 * with the clock, and `voting_completed_at` is the end of voting, not the
 * time of finalize.
 */
export const getEarliestExecutionTime = ({
  proposal,
  governanceConfig,
  holdUpTimes,
}: {
  proposal: ProposalV2;
  governanceConfig: GovernanceConfig;
  holdUpTimes?: number[];
}): bigint | null => {
  const votingCompletedAt = unwrapOption(proposal.votingCompletedAt);
  if (votingCompletedAt === null) return null;
  const shortestHoldUpTime =
    holdUpTimes && holdUpTimes.length > 0
      ? Math.min(...holdUpTimes)
      : governanceConfig.minTransactionHoldUpTime;
  return votingCompletedAt + BigInt(shortestHoldUpTime);
};

/** The max voter weight the realm is configured with, before any vote. */
export const getConfiguredMaxVoterWeight = ({
  maxVoterWeightSource,
  governingTokenMintSupply,
}: {
  maxVoterWeightSource: MintMaxVoterWeightSource;
  governingTokenMintSupply: bigint;
}): bigint =>
  maxVoterWeightSource.__kind === "Absolute"
    ? maxVoterWeightSource.fields[0]
    : (governingTokenMintSupply * maxVoterWeightSource.fields[0]) /
      SUPPLY_FRACTION_BASE;

export type VoteTally = {
  yesWeight: bigint;
  noWeight: bigint;
  /**
   * The base of the threshold. The configured max voter weight, raised to the
   * votes cast when they exceed it.
   */
  maxVoterWeight: bigint;
  /** Null when the governance has community voting disabled. */
  thresholdPercent: number | null;
  /** The Yes weight a proposal needs. Null with voting disabled. */
  thresholdWeight: bigint | null;
  isThresholdMet: boolean;
  /** Yes reaches the threshold and is larger than No. A tie is defeated. */
  isPassing: boolean;
};

/**
 * The community vote as the program would count it now. Once the result is
 * recorded, the proposal carries the max voter weight and the threshold it
 * was decided with, and those are used. A vetoed proposal carries the
 * council's numbers instead, so it is counted with the current settings.
 */
export const getVoteTally = ({
  proposal,
  governanceConfig,
  configuredMaxVoterWeight,
}: {
  proposal: ProposalV2;
  governanceConfig: GovernanceConfig;
  configuredMaxVoterWeight: bigint;
}): VoteTally => {
  const yesWeight = proposal.options[0]?.voteWeight ?? 0n;
  const noWeight = unwrapOption(proposal.denyVoteWeight) ?? 0n;
  const castWeight = yesWeight + noWeight;

  const hasRecordedCommunityResult = proposal.state !== ProposalState.Vetoed;
  const recordedMaxVoterWeight = hasRecordedCommunityResult
    ? unwrapOption(proposal.maxVoteWeight)
    : null;
  const recordedThreshold = hasRecordedCommunityResult
    ? unwrapOption(proposal.voteThreshold)
    : null;
  const maxVoterWeight =
    recordedMaxVoterWeight ??
    (configuredMaxVoterWeight > castWeight
      ? configuredMaxVoterWeight
      : castWeight);
  const thresholdPercent = getYesVotePercentage(
    recordedThreshold ?? governanceConfig.communityVoteThreshold,
  );
  const thresholdWeight =
    thresholdPercent === null
      ? null
      : getPercentageOf(thresholdPercent, maxVoterWeight);
  const isThresholdMet = thresholdWeight !== null && yesWeight >= thresholdWeight;

  return {
    yesWeight,
    noWeight,
    maxVoterWeight,
    thresholdPercent,
    thresholdWeight,
    isThresholdMet,
    isPassing: isThresholdMet && yesWeight > noWeight,
  };
};

export type VetoTally = {
  vetoWeight: bigint;
  /** Null when the council has no veto. */
  thresholdPercent: number | null;
  thresholdWeight: bigint | null;
};

/** The council veto. Its base is the supply of the council mint. */
export const getVetoTally = ({
  proposal,
  governanceConfig,
  councilMintSupply,
}: {
  proposal: ProposalV2;
  governanceConfig: GovernanceConfig;
  councilMintSupply: bigint;
}): VetoTally => {
  const vetoWeight = proposal.vetoVoteWeight;
  const thresholdPercent = getYesVotePercentage(
    governanceConfig.councilVetoVoteThreshold,
  );
  return {
    vetoWeight,
    thresholdPercent,
    thresholdWeight:
      thresholdPercent === null
        ? null
        : getPercentageOf(thresholdPercent, councilMintSupply),
  };
};

/**
 * The SOL deposit the next proposal in this governance pays: 0.1 SOL for
 * every open proposal above the exempt count, counting the new one. Zero
 * while the governance has fewer open proposals than its exempt count.
 */
export const getNextProposalDepositLamports = (governance: GovernanceV2): bigint => {
  const openProposalsWithTheNewOne = governance.activeProposalCount + 1n;
  const exemptProposals = BigInt(governance.config.depositExemptProposalCount);
  return openProposalsWithTheNewOne > exemptProposals
    ? (openProposalsWithTheNewOne - exemptProposals) *
        PROPOSAL_DEPOSIT_BASE_LAMPORTS
    : 0n;
};
