// Every transaction the app sends, as lists of steps. One step is one
// transaction and one wallet approval. The instructions are built when the
// step starts, so they use what is on-chain at that moment.

import { type Address, generateKeyPairSigner, type IInstruction, type TransactionSigner } from "@solana/kit";
import {
  deriveProposal,
  deriveProposalDeposit,
  deriveProposalTransaction,
  fromProposalInstructionData,
  getActivateVotingInstructions,
  getCancelProposalInstructionForOwner,
  getCastVoteInstructions,
  getChangeVoteInstructions,
  getCompleteProposalInstructionForOwner,
  getCouncilVetoInstruction,
  getCreateAssociatedTokenAccountIdempotentInstruction,
  getCreateProposalInstructions,
  getExecuteProposalTransactionInstruction,
  getFinalizeProposalInstruction,
  getFlagActionErrorInstructionForOwner,
  getInsertProposalTransactionInstruction,
  getRefundDepositInstruction,
  getSignConstitutionInstructionForVoter,
  getSignOffProposalInstructionForOwner,
  governance as governanceClient,
} from "@effectai/stake-voter";

import { type DaoRpc, getAccountData, getMultipleAccountData } from "../chain/rpc";
import {
  getComputeUnitLimitInstruction,
  getTransactionSize,
  MAX_TRANSACTION_SIZE,
} from "../chain/send";
import type { BuiltAction } from "./actions";
import type { ProposalAction, ProposalRecord } from "./proposals";
import type { DaoState } from "./state";
import type { VoterState } from "./voter";

export type FlowStep = {
  label: string;
  /** A second line under the label. */
  detail?: string;
  build: () => Promise<IInstruction[]>;
};

export type VoteChoice = "yes" | "no";

const YES_VOTE: governanceClient.VoteArgs = {
  __kind: "Approve",
  fields: [[{ rank: 0, weightPercentage: 100 }]],
};
const NO_VOTE: governanceClient.VoteArgs = { __kind: "Deny" };

/**
 * Enough for the largest transaction the app builds: creating a proposal
 * with several actions and signing it off. A limit costs nothing by itself.
 */
const SUBMIT_COMPUTE_UNIT_LIMIT = 600_000;

/**
 * What a wallet needs before its first vote or proposal: its two records,
 * and its signature under the current constitution. Each is its own step, and
 * steps already done are left out.
 */
export const getSetupSteps = ({
  dao,
  voter,
  signer,
}: {
  dao: DaoState;
  voter: VoterState;
  signer: TransactionSigner;
}): FlowStep[] => {
  const steps: FlowStep[] = [];
  if (!voter.hasTokenOwnerRecord || !voter.hasVoterWeightRecord) {
    steps.push({
      label: "Activate voting",
      detail: "One time only. Creates the records your wallet votes with.",
      build: async () => {
        const [createTokenOwnerRecord, createVoterWeightRecord] =
          await getActivateVotingInstructions({
            dao: dao.addresses,
            voter: voter.wallet,
            payer: signer,
          });
        return [
          ...(voter.hasTokenOwnerRecord ? [] : [createTokenOwnerRecord]),
          ...(voter.hasVoterWeightRecord ? [] : [createVoterWeightRecord]),
        ];
      },
    });
  }
  if (voter.constitution !== "signed") {
    steps.push({
      label: "Sign the constitution",
      detail:
        voter.constitution === "outdated"
          ? "The constitution changed since you last signed it."
          : "Records that your wallet accepts the current constitution.",
      build: async () => [
        await getSignConstitutionInstructionForVoter({
          dao: dao.addresses,
          voter: signer,
          payer: signer,
          constitutionHash: Uint8Array.from(dao.registrar.config.constitutionHash),
        }),
      ],
    });
  }
  return steps;
};

/** A first vote, or a change of vote in one transaction. */
export const getVoteSteps = ({
  dao,
  voter,
  signer,
  proposal,
  choice,
  isChange,
}: {
  dao: DaoState;
  voter: VoterState;
  signer: TransactionSigner;
  proposal: ProposalRecord;
  choice: VoteChoice;
  isChange: boolean;
}): FlowStep[] => {
  const choiceWord = choice === "yes" ? "Yes" : "No";
  const input = {
    dao: dao.addresses,
    governance: dao.governanceAddress,
    proposal: proposal.address,
    proposalOwnerRecord: proposal.account.tokenOwnerRecord,
    voter: signer,
    stakeAccounts: voter.stakes.map((stake) => stake.address),
    vote: choice === "yes" ? YES_VOTE : NO_VOTE,
    payer: signer,
  };
  return [
    ...getSetupSteps({ dao, voter, signer }),
    isChange
      ? {
          label: `Change your vote to ${choiceWord}`,
          detail: "Withdraws your current vote and casts the new one together.",
          build: () => getChangeVoteInstructions(input),
        }
      : {
          label: `Cast your ${choiceWord} vote`,
          build: () => getCastVoteInstructions(input),
        },
  ];
};

export const getVetoSteps = ({
  dao,
  signer,
  proposal,
}: {
  dao: DaoState;
  signer: TransactionSigner;
  proposal: ProposalRecord;
}): FlowStep[] => [
  {
    label: "Cast your veto",
    build: async () => {
      if (!dao.councilMint) throw new Error("This DAO has no council.");
      return [
        await getCouncilVetoInstruction({
          dao: dao.addresses,
          councilMint: dao.councilMint,
          governance: dao.governanceAddress,
          proposal: proposal.address,
          proposalOwnerRecord: proposal.account.tokenOwnerRecord,
          councilMember: signer,
          payer: signer,
        }),
      ];
    },
  },
];

export const getFinalizeSteps = (dao: DaoState, proposal: ProposalRecord): FlowStep[] => [
  {
    label: "Record the result",
    build: async () => [
      await getFinalizeProposalInstruction({
        dao: dao.addresses,
        governance: dao.governanceAddress,
        proposal: proposal.address,
        proposalOwnerRecord: proposal.account.tokenOwnerRecord,
      }),
    ],
  },
];

/**
 * Executes one action. If the action pays tokens to a wallet that has no
 * token account yet, the executor creates it in the same transaction and
 * pays its rent, so the treasury does not have to.
 */
export const getExecuteSteps = ({
  rpc,
  dao,
  signer,
  proposal,
  action,
}: {
  rpc: DaoRpc;
  dao: DaoState;
  signer: TransactionSigner;
  proposal: ProposalRecord;
  action: ProposalAction;
}): FlowStep[] => [
  {
    label: `Execute transaction ${action.index + 1}`,
    build: async () => {
      const instructions: IInstruction[] = [];
      for (const decoded of action.decoded) {
        if (decoded.kind !== "tokenAccountCreation") continue;
        if (await getAccountData(rpc, decoded.tokenAccount)) continue;
        instructions.push(
          getCreateAssociatedTokenAccountIdempotentInstruction({
            payer: signer,
            associatedTokenAccount: decoded.tokenAccount,
            owner: decoded.owner,
            mint: decoded.mint,
          }),
        );
      }
      instructions.push(
        getExecuteProposalTransactionInstruction({
          dao: dao.addresses,
          governance: dao.governanceAddress,
          proposal: proposal.address,
          proposalTransaction: action.address,
          instructions: action.instructions.map(fromProposalInstructionData),
        }),
      );
      return instructions;
    },
  },
];

export const getRefundDepositSteps = (
  dao: DaoState,
  proposal: ProposalRecord,
  depositPayer: Address,
): FlowStep[] => [
  {
    label: "Reclaim the deposit",
    build: async () => [
      await getRefundDepositInstruction({
        dao: dao.addresses,
        proposal: proposal.address,
        depositPayer,
      }),
    ],
  },
];

export const getCancelSteps = (
  dao: DaoState,
  signer: TransactionSigner,
  proposal: Address,
): FlowStep[] => [
  {
    label: "Cancel the proposal",
    build: async () => [
      await getCancelProposalInstructionForOwner({
        dao: dao.addresses,
        governance: dao.governanceAddress,
        proposal,
        proposer: signer,
      }),
    ],
  },
];

export const getCompleteSteps = (
  dao: DaoState,
  signer: TransactionSigner,
  proposal: ProposalRecord,
): FlowStep[] => [
  {
    label: "Mark as completed",
    build: async () => [
      await getCompleteProposalInstructionForOwner({
        dao: dao.addresses,
        proposal: proposal.address,
        proposer: signer,
      }),
    ],
  },
];

export const getFlagErrorSteps = (
  dao: DaoState,
  signer: TransactionSigner,
  proposal: ProposalRecord,
  action: ProposalAction,
): FlowStep[] => [
  {
    label: `Flag transaction ${action.index + 1} as failed`,
    build: async () => [
      await getFlagActionErrorInstructionForOwner({
        dao: dao.addresses,
        proposal: proposal.address,
        proposalTransaction: action.address,
        proposer: signer,
      }),
    ],
  },
];

/** The address of the SOL deposit a wallet paid for a proposal, if it exists. */
export const findProposalDeposit = async (
  rpc: DaoRpc,
  dao: DaoState,
  proposal: Address,
  depositPayer: Address,
) => {
  const deposit = await deriveProposalDeposit({
    ...dao.addresses,
    proposal,
    depositPayer,
  });
  const { value: account } = await rpc
    .getAccountInfo(deposit, { encoding: "base64", commitment: "confirmed" })
    .send();
  return account ? { address: deposit, lamports: BigInt(account.lamports) } : null;
};

/*
 * Submitting a proposal
 */

/** A new seed for a proposal address. Kept with the draft so a retry finds it. */
export const newProposalSeed = async () => (await generateKeyPairSigner()).address;

export const getProposalAddress = (dao: DaoState, proposalSeed: Address) =>
  deriveProposal({
    ...dao.addresses,
    governance: dao.governanceAddress,
    proposalSeed,
  });

/** What of a submission is already on-chain. */
export type SubmissionProgress = {
  isCreated: boolean;
  /** Indexes of the actions that are stored. */
  storedActionIndexes: number[];
  /** True once it is signed off, or is no longer a draft for another reason. */
  isSignedOff: boolean;
};

export const getSubmissionProgress = async (
  rpc: DaoRpc,
  dao: DaoState,
  proposal: Address,
  actionCount: number,
): Promise<SubmissionProgress> => {
  const actionAddresses = await Promise.all(
    Array.from({ length: actionCount }, (_unused, transactionIndex) =>
      deriveProposalTransaction({
        ...dao.addresses,
        proposal,
        optionIndex: 0,
        transactionIndex,
      }),
    ),
  );
  const [proposalData, ...actionData] = await getMultipleAccountData(rpc, [
    proposal,
    ...actionAddresses,
  ]);
  if (!proposalData) {
    return { isCreated: false, storedActionIndexes: [], isSignedOff: false };
  }
  const { state } = governanceClient.getProposalV2Decoder().decode(proposalData);
  return {
    isCreated: true,
    storedActionIndexes: actionData.flatMap((data, actionIndex) =>
      data ? [actionIndex] : [],
    ),
    isSignedOff: state !== governanceClient.ProposalState.Draft,
  };
};

type InstructionGroup = { label: string; instructions: IInstruction[] };

/** "Create the proposal, then add transaction 1, then sign off to open voting". */
const joinLabels = (labels: string[]) =>
  labels
    .map((label, labelIndex) =>
      labelIndex === 0
        ? label
        : label.replace(/^[A-Z]/, (firstLetter) => firstLetter.toLowerCase()),
    )
    .join(", then ");

/**
 * Puts groups of instructions into as few transactions as fit. A group is
 * never split, and the order is kept.
 */
const packGroups = (feePayer: TransactionSigner, groups: InstructionGroup[]) => {
  const computeLimit = getComputeUnitLimitInstruction(SUBMIT_COMPUTE_UNIT_LIMIT);
  const transactions: InstructionGroup[][] = [];
  for (const group of groups) {
    const current = transactions[transactions.length - 1];
    const fitsInCurrent =
      current !== undefined &&
      getTransactionSize(feePayer, [
        computeLimit,
        ...current.flatMap((packed) => packed.instructions),
        ...group.instructions,
      ]) <= MAX_TRANSACTION_SIZE;
    if (fitsInCurrent) current.push(group);
    else transactions.push([group]);
  }
  return transactions.map((packedGroups) => ({
    label: joinLabels(packedGroups.map((packed) => packed.label)),
    instructions: [
      computeLimit,
      ...packedGroups.flatMap((packed) => packed.instructions),
    ],
  }));
};

/**
 * The steps that put a draft on-chain and open voting: create the proposal
 * (which charges the fee), add each action, sign off. Steps that are already
 * on-chain are left out, so the same call resumes a submission that stopped.
 */
export const getSubmitSteps = async ({
  dao,
  voter,
  signer,
  proposalSeed,
  title,
  descriptionLink,
  actions,
  progress,
}: {
  dao: DaoState;
  voter: VoterState;
  signer: TransactionSigner;
  proposalSeed: Address;
  title: string;
  descriptionLink: string;
  actions: BuiltAction[];
  progress: SubmissionProgress;
}): Promise<FlowStep[]> => {
  const proposal = await getProposalAddress(dao, proposalSeed);
  const groups: InstructionGroup[] = [];

  if (!progress.isCreated) {
    const { instructions } = await getCreateProposalInstructions({
      dao: dao.addresses,
      governance: dao.governanceAddress,
      proposer: signer,
      stakeAccounts: voter.stakes.map((stake) => stake.address),
      feePayer: signer,
      feePayerTokenAccount: voter.tokenAccount,
      proposalFeeDestination: dao.registrar.proposalFeeDestination,
      payer: signer,
      proposalSeed,
      name: title,
      descriptionLink,
    });
    groups.push({ label: "Create the proposal", instructions });
  }

  for (const [actionIndex, action] of actions.entries()) {
    if (progress.storedActionIndexes.includes(actionIndex)) continue;
    const { instruction } = await getInsertProposalTransactionInstruction({
      dao: dao.addresses,
      governance: dao.governanceAddress,
      proposal,
      proposer: signer,
      payer: signer,
      transactionIndex: actionIndex,
      holdUpTimeSeconds: dao.governance.config.minTransactionHoldUpTime,
      instructions: action.instructions,
    });
    groups.push({ label: `Add transaction ${actionIndex + 1}`, instructions: [instruction] });
  }

  if (!progress.isSignedOff) {
    groups.push({
      label: "Sign off to open voting",
      instructions: [
        await getSignOffProposalInstructionForOwner({
          dao: dao.addresses,
          governance: dao.governanceAddress,
          proposal,
          proposer: signer,
        }),
      ],
    });
  }

  return [
    ...getSetupSteps({ dao, voter, signer }),
    ...packGroups(signer, groups).map((transaction) => ({
      label: transaction.label,
      build: async () => transaction.instructions,
    })),
  ];
};
