// Everything a screen shows about one proposal, worked out from the chain
// data and the chain's clock. Nothing here is fetched.

import type { Address } from "@solana/kit";
import {
  getEarliestExecutionTime,
  getProposalActionCounts,
  getProposalStage,
  getProposalTimes,
  getVetoTally,
  getVoteTally,
  type ProposalStage,
  type ProposalTimes,
  type VetoTally,
  type VoteChoice,
  type VoteTally,
} from "@effectai/stake-voter";

import { formatDuration, formatShortDateUtc } from "../format";
import type { ProposalRecord } from "./proposals";
import type { DaoState } from "./state";

export type ChipStyle =
  | "draft"
  | "voting"
  | "waiting"
  | "succeeded"
  | "defeated"
  | "holdup"
  | "ready"
  | "executing"
  | "completed"
  | "error"
  | "cancelled";

export type StageChip = { label: string; style: ChipStyle; icon: string };

export const STAGE_CHIPS: Record<ProposalStage, StageChip> = {
  draft: { label: "Draft", style: "draft", icon: "pencil" },
  voting: { label: "Voting", style: "voting", icon: "voting" },
  awaitingFinalize: { label: "Voting ended", style: "waiting", icon: "clock" },
  succeeded: { label: "Succeeded", style: "succeeded", icon: "checkCircle" },
  holdUp: { label: "Hold-up", style: "holdup", icon: "hourglass" },
  readyToExecute: { label: "Ready to execute", style: "ready", icon: "play" },
  executing: { label: "Executing", style: "executing", icon: "play" },
  executionError: { label: "Execution error", style: "error", icon: "warning" },
  completed: { label: "Completed", style: "completed", icon: "doubleCheck" },
  defeated: { label: "Defeated", style: "defeated", icon: "xCircle" },
  vetoed: { label: "Vetoed", style: "defeated", icon: "shieldOff" },
  cancelled: { label: "Cancelled", style: "cancelled", icon: "ban" },
};

/** The tabs of the proposals list, and which stages each one holds. */
export const STAGE_GROUPS = {
  active: ["voting", "awaitingFinalize"],
  drafts: ["draft"],
  succeeded: ["succeeded", "holdUp"],
  ready: ["readyToExecute", "executing"],
  completed: ["completed"],
  defeated: ["defeated", "vetoed"],
  cancelled: ["cancelled"],
  executionError: ["executionError"],
} satisfies Record<string, ProposalStage[]>;

export type StageGroup = keyof typeof STAGE_GROUPS;

/** Stages in which the community vote is still open in some form. */
export const OPEN_VOTE_STAGES: ProposalStage[] = ["voting"];
/** Stages in which the result is recorded and the proposal passed. */
export const PASSED_STAGES: ProposalStage[] = [
  "succeeded",
  "holdUp",
  "readyToExecute",
  "executing",
  "executionError",
  "completed",
];
/** Stages after which nothing about the proposal can change any more. */
export const SETTLED_STAGES: ProposalStage[] = [
  "completed",
  "defeated",
  "vetoed",
  "cancelled",
];

export type ProposalView = {
  record: ProposalRecord;
  stage: ProposalStage;
  chip: StageChip;
  tally: VoteTally;
  veto: VetoTally;
  times: ProposalTimes;
  /** The end of the hold-up, once the proposal has passed with actions. */
  executableAt: bigint | null;
  actionCounts: { total: number; executed: number };
  /** "Ends in" and "2d 12h", for lists. */
  timeLabel: string;
  timeValue: string;
  /** The connected wallet's vote, if any. */
  myVote: { choice: VoteChoice; weight: bigint } | null;
  /** The connected wallet created it. */
  isMine: boolean;
};

const getTimeText = (
  stage: ProposalStage,
  times: ProposalTimes,
  executableAt: bigint | null,
  now: bigint,
): [string, string] => {
  const until = (moment: bigint | null) =>
    moment === null ? "" : formatDuration(moment - now);
  const since = (moment: bigint | null) =>
    moment === null ? "" : `${formatDuration(now - moment)} ago`;
  switch (stage) {
    case "draft":
      return ["Not submitted", ""];
    case "voting":
      return ["Ends in", until(times.votingEndsAt)];
    case "awaitingFinalize":
      return ["Voting ended", since(times.votingEndsAt)];
    case "holdUp":
      return ["Hold-up ends in", until(executableAt)];
    case "readyToExecute":
      return ["Hold-up ended", since(executableAt)];
    case "cancelled":
      return ["Cancelled", times.closedAt === null ? "" : formatShortDateUtc(times.closedAt)];
    default:
      return [
        "Decided",
        times.votingCompletedAt === null ? "" : formatShortDateUtc(times.votingCompletedAt),
      ];
  }
};

export const describeProposal = (
  record: ProposalRecord,
  dao: DaoState,
  now: bigint,
  wallet: Address | null,
): ProposalView => {
  const governanceConfig = dao.governance.config;
  const holdUpTimes = record.actions
    .filter((action) => action.executedAt === null)
    .map((action) => action.holdUpTime);
  const stage = getProposalStage({
    proposal: record.account,
    governanceConfig,
    currentUnixTimestamp: now,
    holdUpTimes,
  });
  const times = getProposalTimes({ proposal: record.account, governanceConfig });
  // Once every action has run, the hold-up shown is the one they waited for.
  const executableAt = getEarliestExecutionTime({
    proposal: record.account,
    governanceConfig,
    holdUpTimes:
      holdUpTimes.length > 0
        ? holdUpTimes
        : record.actions.map((action) => action.holdUpTime),
  });
  const [timeLabel, timeValue] = getTimeText(stage, times, executableAt, now);
  const myVoteRecord = wallet
    ? record.votes.find((vote) => vote.voter === wallet && vote.choice !== "veto")
    : undefined;

  return {
    record,
    stage,
    chip: STAGE_CHIPS[stage],
    tally: getVoteTally({
      proposal: record.account,
      governanceConfig,
      configuredMaxVoterWeight: dao.configuredMaxVoterWeight,
    }),
    veto: getVetoTally({
      proposal: record.account,
      governanceConfig,
      councilMintSupply: dao.councilMintSupply,
    }),
    times,
    executableAt,
    actionCounts: getProposalActionCounts(record.account),
    timeLabel,
    timeValue,
    myVote: myVoteRecord
      ? { choice: myVoteRecord.choice, weight: myVoteRecord.weight }
      : null,
    isMine: wallet !== null && record.author === wallet,
  };
};

/**
 * The widths of the Yes and No parts of a results bar, in percent. The
 * threshold line sits at 75% of the track, so the scale follows from the
 * threshold. With no threshold the bar is scaled to the max voter weight.
 */
export const THRESHOLD_MARK_POSITION = 0.75;

export const getBarWidths = (tally: VoteTally) => {
  const scale =
    tally.thresholdWeight !== null && tally.thresholdWeight > 0n
      ? Number(tally.thresholdWeight) / THRESHOLD_MARK_POSITION
      : Number(tally.maxVoterWeight);
  if (scale === 0) return { yes: 0, no: 0 };
  let yes = (Number(tally.yesWeight) / scale) * 100;
  let no = (Number(tally.noWeight) / scale) * 100;
  if (yes + no > 100) {
    const shrink = 100 / (yes + no);
    yes *= shrink;
    no *= shrink;
  }
  return { yes, no };
};
