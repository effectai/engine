// Proposals with their actions and votes, read in three requests for the
// whole DAO: every proposal, every action, and the start of every vote record.

import type { Address } from "@solana/kit";
import {
  decodeAction,
  type DecodedAction,
  decodeVoteRecordSummary,
  getProposalFilters,
  getProposalTransactionFilters,
  getVoteRecordFilters,
  governance as governanceClient,
  VOTE_RECORD_SUMMARY_SLICE,
  type VoteRecordSummary,
} from "@effectai/stake-voter";

import {
  type DaoRpc,
  getLatestSignature,
  getMultipleAccountData,
  getProgramAccounts,
} from "../chain/rpc";
import type { DaoState } from "./state";

export type ProposalAction = {
  address: Address;
  index: number;
  holdUpTime: number;
  executedAt: bigint | null;
  status: governanceClient.TransactionExecutionStatus;
  instructions: governanceClient.InstructionData[];
  /** One entry per instruction, in order. */
  decoded: DecodedAction[];
};

/**
 * What a proposal does, told from its actions. "other" holds anything the
 * app does not recognise, which can only come from outside the app.
 */
export type ProposalType = "text" | "transfer" | "config" | "other";

export type VoteCounts = { yes: number; no: number; veto: number };

export type ProposalRecord = {
  address: Address;
  /** 1 for the oldest proposal of the governance. */
  number: number;
  account: governanceClient.ProposalV2;
  /** The wallet that created it. Null if its record could not be read. */
  author: Address | null;
  actions: ProposalAction[];
  type: ProposalType;
  votes: VoteRecordSummary[];
  voteCounts: VoteCounts;
};

const CONFIG_ACTION_KINDS: DecodedAction["kind"][] = [
  "governanceConfig",
  "realmConfig",
  "registrarConfig",
];
const TRANSFER_ACTION_KINDS: DecodedAction["kind"][] = [
  "solTransfer",
  "tokenTransfer",
  "tokenAccountCreation",
];

export const getProposalType = (actions: ProposalAction[]): ProposalType => {
  const kinds = actions.flatMap((action) => action.decoded.map((decoded) => decoded.kind));
  if (kinds.length === 0) return "text";
  if (kinds.every((kind) => TRANSFER_ACTION_KINDS.includes(kind))) return "transfer";
  if (kinds.every((kind) => CONFIG_ACTION_KINDS.includes(kind))) return "config";
  return "other";
};

export const PROPOSAL_TYPE_LABELS: Record<ProposalType, string> = {
  text: "Text",
  transfer: "Treasury transfer",
  config: "Config change",
  other: "Other transactions",
};

const unwrap = <TValue>(option: { __option: "Some"; value: TValue } | { __option: "None" }) =>
  option.__option === "Some" ? option.value : null;

export const fetchProposals = async (
  rpc: DaoRpc,
  dao: DaoState,
): Promise<ProposalRecord[]> => {
  const { governanceProgram } = dao.addresses;
  const [proposalAccounts, actionAccounts, voteSlices] = await Promise.all([
    getProgramAccounts(rpc, governanceProgram, getProposalFilters(dao.governanceAddress)),
    getProgramAccounts(rpc, governanceProgram, getProposalTransactionFilters()),
    getProgramAccounts(
      rpc,
      governanceProgram,
      getVoteRecordFilters(),
      VOTE_RECORD_SUMMARY_SLICE,
    ),
  ]);

  const actionsByProposal = new Map<Address, ProposalAction[]>();
  for (const actionAccount of actionAccounts) {
    const stored = governanceClient
      .getProposalTransactionV2Decoder()
      .decode(actionAccount.data);
    const actions = actionsByProposal.get(stored.proposal) ?? [];
    actions.push({
      address: actionAccount.address,
      index: stored.transactionIndex,
      holdUpTime: stored.holdUpTime,
      executedAt: unwrap(stored.executedAt),
      status: stored.executionStatus,
      instructions: stored.instructions,
      decoded: stored.instructions.map((instruction) =>
        decodeAction(instruction, dao.addresses),
      ),
    });
    actionsByProposal.set(stored.proposal, actions);
  }

  const votesByProposal = new Map<Address, VoteRecordSummary[]>();
  for (const voteSlice of voteSlices) {
    const vote = decodeVoteRecordSummary(voteSlice.data);
    if (!vote) continue;
    const votes = votesByProposal.get(vote.proposal) ?? [];
    votes.push(vote);
    votesByProposal.set(vote.proposal, votes);
  }

  const decodedProposals = proposalAccounts
    .map((proposalAccount) => ({
      address: proposalAccount.address,
      account: governanceClient.getProposalV2Decoder().decode(proposalAccount.data),
    }))
    // Oldest first, to number them. The address breaks a tie the same way
    // for everyone.
    .sort((left, right) =>
      left.account.draftAt === right.account.draftAt
        ? left.address.localeCompare(right.address)
        : Number(left.account.draftAt - right.account.draftAt),
    );

  const ownerRecordAddresses = [
    ...new Set(decodedProposals.map((proposal) => proposal.account.tokenOwnerRecord)),
  ];
  const ownerRecordData = await getMultipleAccountData(rpc, ownerRecordAddresses);
  const authorByOwnerRecord = new Map<Address, Address>();
  ownerRecordAddresses.forEach((ownerRecordAddress, recordIndex) => {
    const data = ownerRecordData[recordIndex];
    if (!data) return;
    authorByOwnerRecord.set(
      ownerRecordAddress,
      governanceClient.getTokenOwnerRecordV2Decoder().decode(data).governingTokenOwner,
    );
  });

  return decodedProposals
    .map((proposal, proposalIndex): ProposalRecord => {
      const actions = (actionsByProposal.get(proposal.address) ?? []).sort(
        (left, right) => left.index - right.index,
      );
      const votes = votesByProposal.get(proposal.address) ?? [];
      return {
        address: proposal.address,
        number: proposalIndex + 1,
        account: proposal.account,
        author: authorByOwnerRecord.get(proposal.account.tokenOwnerRecord) ?? null,
        actions,
        type: getProposalType(actions),
        votes,
        voteCounts: {
          yes: votes.filter((vote) => vote.choice === "yes").length,
          no: votes.filter((vote) => vote.choice === "no").length,
          veto: votes.filter((vote) => vote.choice === "veto").length,
        },
      };
    })
    .reverse();
};

/** The transaction that executed an action, for a link to the explorer. */
export const fetchExecutionSignature = (rpc: DaoRpc, action: ProposalAction) =>
  action.executedAt === null ? Promise.resolve(null) : getLatestSignature(rpc, action.address);
