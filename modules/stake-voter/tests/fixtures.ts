import { createHash } from "node:crypto";

import {
  type Address,
  createNoopSigner,
  generateKeyPairSigner,
  type IInstruction,
  type KeyPairSigner,
} from "@solana/kit";
import { getTransferInstruction } from "@solana-program/token";

import {
  type DaoAddresses,
  deriveConstitutionSignature,
  deriveProposalDeposit,
  deriveTokenOwnerRecord,
  deriveVoteRecord,
  deriveVoterWeightRecord,
  getActivateVotingInstructions,
  getCastVoteInstructions,
  getCouncilVetoInstruction,
  getCreateProposalInstructions,
  getExecuteProposalTransactionInstruction,
  getFinalizeProposalInstruction,
  getInsertProposalTransactionInstruction,
  getSignConstitutionInstructionForVoter,
  getSignOffProposalInstructionForOwner,
  getUpdateVoterWeightInstruction,
  getVoterWeightRecordDecoder,
  governance as governanceClient,
  MAX_DEPOSIT_EXEMPT_PROPOSAL_COUNT,
  VoterWeightAction,
} from "../clients/js/index.js";
import type { DaoConfig } from "../scripts/lib/dao-config.js";
import {
  type DaoDeployment,
  getDaoSetupTransactions,
} from "../scripts/lib/dao-setup.js";
import {
  type Harness,
  SECONDS_PER_DAY,
  TEST_AGE_FLOOR,
} from "./harness.js";

const EFFECT_DECIMALS_FACTOR = 1_000_000n;

/** Whole EFFECT to base units. */
export const effect = (wholeTokens: number | bigint) =>
  BigInt(wholeTokens) * EFFECT_DECIMALS_FACTOR;

export const hashConstitution = (text: string) =>
  Uint8Array.from(createHash("sha256").update(text).digest());

export const CONSTITUTION_V1 = hashConstitution("Effect DAO constitution, test version 1");
export const CONSTITUTION_V2 = hashConstitution("Effect DAO constitution, test version 2");

export const VOTING_BASE_TIME = 5 * SECONDS_PER_DAY;
export const HOLD_UP_TIME = 2 * SECONDS_PER_DAY;
export const UNSTAKE_DELAY = 7 * SECONDS_PER_DAY;
export const PROPOSAL_FEE = effect(1000);
export const MIN_STAKE_TO_VOTE = effect(1000);
export const DEPOSIT_PER_OPEN_PROPOSAL_LAMPORTS = 100_000_000n;

/**
 * The DAO runs with the SOL deposit switched off. The governance program
 * still has it, and the DAO can switch it on by proposal, so some tests do.
 */
export const WITH_SOL_DEPOSIT: Partial<DaoConfig> = {
  depositExemptProposalCount: 0,
};

/**
 * Settings for the tests only. The pass threshold, max voter weight and
 * council numbers are still to choose for mainnet. These values are picked to
 * make the test stakes pass or fail a vote, nothing more.
 */
const testConfig = (
  councilMembers: Address[],
  deployer: Address,
): DaoConfig => ({
  realmName: "Effect DAO test",
  votingBaseTimeSeconds: VOTING_BASE_TIME,
  minTransactionHoldUpTimeSeconds: HOLD_UP_TIME,
  depositExemptProposalCount: MAX_DEPOSIT_EXEMPT_PROPOSAL_COUNT,
  yesVoteThresholdPercent: 10,
  maxVoterWeight: effect(10_000_000),
  councilMembers,
  councilVetoThresholdPercent: 60,
  councilMintAuthority: deployer,
  ageFloorTimestamp: TEST_AGE_FLOOR,
  ageBonusFullAfterDays: 1000,
  maxAgeBonusBasisPoints: 10_000,
  unstakeDelaySeconds: BigInt(UNSTAKE_DELAY),
  proposalFeeAmount: PROPOSAL_FEE,
  constitutionHash: CONSTITUTION_V1,
  minStakeToVoteAmount: MIN_STAKE_TO_VOTE,
});

export type Dao = {
  harness: Harness;
  config: DaoConfig;
  deployer: KeyPairSigner;
  effectMint: Address;
  effectMintAuthority: KeyPairSigner;
  councilMembers: KeyPairSigner[];
  deployment: DaoDeployment;
  addresses: DaoAddresses;
};

export const createDao = async (
  harness: Harness,
  configOverrides: Partial<DaoConfig> = {},
): Promise<Dao> => {
  const deployer = await harness.createWallet();
  const effectMintAuthority = await harness.createWallet();
  const effectMint = await harness.createMint(effectMintAuthority);
  const councilMembers = await Promise.all([
    harness.createWallet(),
    harness.createWallet(),
    harness.createWallet(),
  ]);

  const config = {
    ...testConfig(
      councilMembers.map((councilMember) => councilMember.address),
      deployer.address,
    ),
    ...configOverrides,
  };
  const { deployment, transactions } = await getDaoSetupTransactions({
    config,
    programs: harness.programs,
    governingTokenMint: effectMint,
    deployer,
    councilMint: await generateKeyPairSigner(),
    mintRentLamports: harness.mintRentLamports,
  });
  for (const instructions of transactions) {
    await harness.send(deployer, instructions);
  }

  return {
    harness,
    config,
    deployer,
    effectMint,
    effectMintAuthority,
    councilMembers,
    deployment,
    addresses: {
      governanceProgram: deployment.governanceProgram,
      stakeVoterProgram: deployment.stakeVoterProgram,
      stakingProgram: deployment.stakingProgram,
      realm: deployment.realm,
      governingTokenMint: deployment.governingTokenMint,
    },
  };
};

export type Voter = {
  wallet: KeyPairSigner;
  tokenAccount: Address;
  stakeAccounts: Address[];
};

/**
 * A wallet with liquid EFFECT, optionally a stake, set up to vote and with
 * the current constitution signed unless told otherwise.
 */
export const createVoter = async (
  dao: Dao,
  {
    stakeAmount = 0n,
    liquidAmount = effect(5000),
    activate = true,
    signConstitution = true,
  }: {
    stakeAmount?: bigint;
    liquidAmount?: bigint;
    activate?: boolean;
    signConstitution?: boolean;
  } = {},
): Promise<Voter> => {
  const { harness } = dao;
  const wallet = await harness.createWallet();
  const tokenAccount = await harness.mintTokens(
    dao.effectMint,
    dao.effectMintAuthority,
    wallet.address,
    stakeAmount + liquidAmount,
  );

  const stakeAccounts: Address[] = [];
  if (stakeAmount > 0n) {
    stakeAccounts.push(await harness.stake(wallet, dao.effectMint, stakeAmount));
  }
  const voter = { wallet, tokenAccount, stakeAccounts };
  if (activate) await activateVoting(dao, voter);
  if (signConstitution) await signCurrentConstitution(dao, voter);
  return voter;
};

export const activateVoting = async (dao: Dao, voter: Voter) =>
  dao.harness.send(
    voter.wallet,
    await getActivateVotingInstructions({
      dao: dao.addresses,
      voter: voter.wallet.address,
      payer: voter.wallet,
    }),
  );

export const getSignConstitution = async (
  dao: Dao,
  voter: Voter,
  constitutionHash: Uint8Array,
) =>
  getSignConstitutionInstructionForVoter({
    dao: dao.addresses,
    voter: voter.wallet,
    payer: voter.wallet,
    constitutionHash,
  });

export const signCurrentConstitution = async (dao: Dao, voter: Voter) =>
  dao.harness.send(voter.wallet, [
    await getSignConstitution(dao, voter, dao.config.constitutionHash),
  ]);

export type Proposal = {
  proposal: Address;
  proposalOwnerRecord: Address;
  proposer: Voter;
  /** Present when the proposal holds an action. The first one. */
  proposalTransaction?: Address;
  actionInstructions: IInstruction[];
  /** Every action of the proposal, in order. */
  proposalTransactions: Address[];
  actions: IInstruction[][];
};

/** The three instructions that create a proposal, for tests that rearrange them. */
export const getCreateProposal = async (
  dao: Dao,
  proposer: Voter,
  name = "Test proposal",
  proposalSeed?: Address,
) =>
  getCreateProposalInstructions({
    dao: dao.addresses,
    governance: dao.deployment.governance,
    proposer: proposer.wallet,
    stakeAccounts: proposer.stakeAccounts,
    feePayer: proposer.wallet,
    feePayerTokenAccount: proposer.tokenAccount,
    proposalFeeDestination: dao.deployment.treasuryTokenAccount,
    payer: proposer.wallet,
    proposalSeed: proposalSeed ?? (await generateKeyPairSigner()).address,
    name,
    descriptionLink: "https://example.com/proposal",
  });

/** An instruction that moves governing tokens out of the DAO treasury. */
export const getTreasuryTransfer = (
  dao: Dao,
  destinationTokenAccount: Address,
  amount: bigint,
): IInstruction =>
  getTransferInstruction({
    source: dao.deployment.treasuryTokenAccount,
    destination: destinationTokenAccount,
    // The governance program signs for the treasury when the action executes.
    authority: createNoopSigner(dao.deployment.nativeTreasury),
    amount,
  });

export const createProposal = async (
  dao: Dao,
  proposer: Voter,
  {
    name = "Test proposal",
    signOff = true,
    actionInstructions = [],
    actions = actionInstructions.length > 0 ? [actionInstructions] : [],
  }: {
    name?: string;
    signOff?: boolean;
    /** The instructions of one action. */
    actionInstructions?: IInstruction[];
    /** Several actions, each with its own instructions. */
    actions?: IInstruction[][];
  } = {},
): Promise<Proposal> => {
  const { harness } = dao;
  const { proposal, instructions } = await getCreateProposal(dao, proposer, name);
  await harness.send(proposer.wallet, instructions);

  const created: Proposal = {
    proposal,
    proposer,
    proposalOwnerRecord: await deriveTokenOwnerRecord({
      ...dao.addresses,
      governingTokenOwner: proposer.wallet.address,
    }),
    actionInstructions: actions[0] ?? [],
    proposalTransactions: [],
    actions,
  };

  for (const [transactionIndex, instructionsOfAction] of actions.entries()) {
    const { proposalTransaction, instruction } =
      await getInsertProposalTransactionInstruction({
        dao: dao.addresses,
        governance: dao.deployment.governance,
        proposal,
        proposer: proposer.wallet,
        payer: proposer.wallet,
        transactionIndex,
        holdUpTimeSeconds: dao.config.minTransactionHoldUpTimeSeconds,
        instructions: instructionsOfAction,
      });
    await harness.send(proposer.wallet, [instruction]);
    created.proposalTransactions.push(proposalTransaction);
  }
  created.proposalTransaction = created.proposalTransactions[0];

  if (signOff) {
    await harness.send(proposer.wallet, [
      await getSignOffProposalInstructionForOwner({
        dao: dao.addresses,
        governance: dao.deployment.governance,
        proposal,
        proposer: proposer.wallet,
      }),
    ]);
  }
  return created;
};

export const YES: governanceClient.VoteArgs = {
  __kind: "Approve",
  fields: [[{ rank: 0, weightPercentage: 100 }]],
};
export const NO: governanceClient.VoteArgs = { __kind: "Deny" };

export const getCastVote = async (
  dao: Dao,
  voter: Voter,
  proposal: Proposal,
  vote: governanceClient.VoteArgs,
  stakeAccounts: Address[] = voter.stakeAccounts,
) =>
  getCastVoteInstructions({
    dao: dao.addresses,
    governance: dao.deployment.governance,
    proposal: proposal.proposal,
    proposalOwnerRecord: proposal.proposalOwnerRecord,
    voter: voter.wallet,
    stakeAccounts,
    vote,
    payer: voter.wallet,
  });

export const castVote = async (
  dao: Dao,
  voter: Voter,
  proposal: Proposal,
  vote: governanceClient.VoteArgs,
) =>
  dao.harness.send(voter.wallet, await getCastVote(dao, voter, proposal, vote));

export const getCouncilVeto = async (
  dao: Dao,
  councilMember: KeyPairSigner,
  proposal: Proposal,
) =>
  getCouncilVetoInstruction({
    dao: dao.addresses,
    councilMint: dao.deployment.councilMint,
    governance: dao.deployment.governance,
    proposal: proposal.proposal,
    proposalOwnerRecord: proposal.proposalOwnerRecord,
    councilMember,
    payer: councilMember,
  });

export const getFinalize = async (dao: Dao, proposal: Proposal) =>
  getFinalizeProposalInstruction({
    dao: dao.addresses,
    governance: dao.deployment.governance,
    proposal: proposal.proposal,
    proposalOwnerRecord: proposal.proposalOwnerRecord,
  });

export const getExecute = (dao: Dao, proposal: Proposal, actionIndex = 0) => {
  const proposalTransaction = proposal.proposalTransactions[actionIndex];
  if (!proposalTransaction) throw new Error("Proposal has no such action");
  return getExecuteProposalTransactionInstruction({
    dao: dao.addresses,
    governance: dao.deployment.governance,
    proposal: proposal.proposal,
    proposalTransaction,
    instructions: proposal.actions[actionIndex],
  });
};

/**
 * The plugin update on its own, with the comment action. It needs no open
 * vote, so tests use it to read the weight the plugin computes.
 */
export const getWeightUpdate = async (
  dao: Dao,
  voter: Voter,
  proposal: Proposal,
  stakeAccounts: Address[] = voter.stakeAccounts,
  action:
    | VoterWeightAction.CastVote
    | VoterWeightAction.CommentProposal = VoterWeightAction.CommentProposal,
) =>
  getUpdateVoterWeightInstruction({
    dao: dao.addresses,
    voter: voter.wallet.address,
    stakeAccounts,
    action,
    proposal: proposal.proposal,
    governance: dao.deployment.governance,
  });

export const readVoterWeightRecord = async (dao: Dao, voter: Voter) =>
  getVoterWeightRecordDecoder().decode(
    dao.harness.requireAccountData(
      await deriveVoterWeightRecord({
        ...dao.addresses,
        voter: voter.wallet.address,
      }),
    ),
  );

/** Runs the plugin update and returns the weight it wrote. */
export const measureVotingWeight = async (
  dao: Dao,
  voter: Voter,
  proposal: Proposal,
) => {
  await dao.harness.send(voter.wallet, [
    await getWeightUpdate(dao, voter, proposal),
  ]);
  return (await readVoterWeightRecord(dao, voter)).voterWeight;
};

export const readProposal = (dao: Dao, proposal: Proposal) =>
  governanceClient
    .getProposalV2Decoder()
    .decode(dao.harness.requireAccountData(proposal.proposal));

export const readVoteRecord = async (
  dao: Dao,
  voter: Voter,
  proposal: Proposal,
) => {
  const data = dao.harness.getAccountData(
    await deriveVoteRecord({
      ...dao.addresses,
      proposal: proposal.proposal,
      tokenOwnerRecord: await deriveTokenOwnerRecord({
        ...dao.addresses,
        governingTokenOwner: voter.wallet.address,
      }),
    }),
  );
  return data ? governanceClient.getVoteRecordV2Decoder().decode(data) : null;
};

export const readGovernance = (dao: Dao) =>
  governanceClient
    .getGovernanceV2Decoder()
    .decode(dao.harness.requireAccountData(dao.deployment.governance));

export const getConstitutionSignatureAddress = async (dao: Dao, voter: Voter) =>
  deriveConstitutionSignature({
    ...dao.addresses,
    registrar: dao.deployment.registrar,
    voter: voter.wallet.address,
  });

export const getProposalDepositAddress = async (dao: Dao, proposal: Proposal) =>
  deriveProposalDeposit({
    ...dao.addresses,
    proposal: proposal.proposal,
    depositPayer: proposal.proposer.wallet.address,
  });

/** Moves the clock past voting time. */
export const passVotingWindow = (dao: Dao) =>
  dao.harness.advanceTime(dao.config.votingBaseTimeSeconds + 1);
