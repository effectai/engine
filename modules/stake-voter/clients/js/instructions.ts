import {
  AccountRole,
  type Address,
  type IAccountMeta,
  type IInstruction,
  type TransactionSigner,
} from "@solana/kit";

import {
  getCancelProposalInstruction,
  getCastVoteInstruction,
  getCompleteProposalInstruction,
  getCreateProposalInstruction,
  getCreateTokenOwnerRecordInstruction,
  getExecuteTransactionInstruction,
  getFinalizeVoteInstruction,
  getFlagTransactionErrorInstruction,
  getInsertTransactionInstruction,
  getRefundProposalDepositInstruction,
  getRelinquishVoteInstruction,
  getSignOffProposalInstruction,
  type InstructionData,
  type InstructionDataArgs,
  type VoteArgs,
} from "./@generated/governance/index.js";
import {
  getBeginCreateProposalInstruction,
  getCreateVoterWeightRecordInstruction,
  getEndCreateProposalInstruction,
  getSignConstitutionInstruction,
  getUpdateVoterWeightRecordInstruction,
  VoterWeightAction,
} from "./@generated/stake-voter/index.js";
import {
  deriveConstitutionSignature,
  deriveProposal,
  deriveProposalDeposit,
  deriveProposalTransaction,
  deriveRealmConfig,
  deriveRegistrar,
  deriveStakeVault,
  deriveTokenOwnerRecord,
  deriveVoteRecord,
  deriveVoterWeightRecord,
} from "./derive.js";

const RENT_SYSVAR_ADDRESS =
  "SysvarRent111111111111111111111111111111111" as Address;

/** The addresses that identify one DAO on one cluster. */
export type DaoAddresses = {
  governanceProgram: Address;
  stakeVoterProgram: Address;
  stakingProgram: Address;
  realm: Address;
  /** The community mint, which is the staked token. */
  governingTokenMint: Address;
};

const withRemainingAccounts = <TInstruction extends IInstruction>(
  instruction: TInstruction,
  remainingAccounts: IAccountMeta[],
): TInstruction => ({
  ...instruction,
  accounts: [...(instruction.accounts ?? []), ...remainingAccounts],
});

/**
 * The remaining accounts the plugin expects: each stake account followed by
 * its vault.
 */
export const getStakeAccountPairs = async ({
  stakingProgram,
  stakeAccounts,
}: {
  stakingProgram: Address;
  stakeAccounts: Address[];
}): Promise<IAccountMeta[]> => {
  const stakeAccountPairs: IAccountMeta[] = [];
  for (const stakeAccount of stakeAccounts) {
    const stakeVault = await deriveStakeVault({ stakingProgram, stakeAccount });
    stakeAccountPairs.push(
      { address: stakeAccount, role: AccountRole.READONLY },
      { address: stakeVault, role: AccountRole.READONLY },
    );
  }
  return stakeAccountPairs;
};

const deriveVoterAccounts = async (dao: DaoAddresses, voter: Address) => {
  const registrar = await deriveRegistrar(dao);
  const [voterWeightRecord, constitutionSignature, tokenOwnerRecord] =
    await Promise.all([
      deriveVoterWeightRecord({ ...dao, voter }),
      deriveConstitutionSignature({ ...dao, registrar, voter }),
      deriveTokenOwnerRecord({ ...dao, governingTokenOwner: voter }),
    ]);
  return { registrar, voterWeightRecord, constitutionSignature, tokenOwnerRecord };
};

/**
 * The plugin update for a vote or a comment. It must sit directly in front of
 * the governance instruction, in the same transaction.
 */
export const getUpdateVoterWeightInstruction = async ({
  dao,
  voter,
  stakeAccounts,
  action,
  proposal,
  governance,
}: {
  dao: DaoAddresses;
  voter: Address;
  stakeAccounts: Address[];
  action: VoterWeightAction.CastVote | VoterWeightAction.CommentProposal;
  proposal: Address;
  governance: Address;
}) => {
  const { registrar, voterWeightRecord, constitutionSignature } =
    await deriveVoterAccounts(dao, voter);

  return withRemainingAccounts(
    getUpdateVoterWeightRecordInstruction(
      {
        registrar,
        voterWeightRecord,
        constitutionSignature,
        proposal,
        governance,
        action,
        actionTarget: proposal,
      },
      { programAddress: dao.stakeVoterProgram },
    ),
    await getStakeAccountPairs({ ...dao, stakeAccounts }),
  );
};

/** A community vote: the plugin update followed by CastVote. */
export const getCastVoteInstructions = async ({
  dao,
  governance,
  proposal,
  proposalOwnerRecord,
  voter,
  stakeAccounts,
  vote,
  payer,
}: {
  dao: DaoAddresses;
  governance: Address;
  proposal: Address;
  /** The TokenOwnerRecord of the proposal's author. */
  proposalOwnerRecord: Address;
  voter: TransactionSigner;
  stakeAccounts: Address[];
  vote: VoteArgs;
  payer: TransactionSigner;
}) => {
  const { voterWeightRecord, tokenOwnerRecord } = await deriveVoterAccounts(
    dao,
    voter.address,
  );

  return [
    await getUpdateVoterWeightInstruction({
      dao,
      voter: voter.address,
      stakeAccounts,
      action: VoterWeightAction.CastVote,
      proposal,
      governance,
    }),
    getCastVoteInstruction(
      {
        realmAccount: dao.realm,
        governanceAccount: governance,
        proposalAccount: proposal,
        proposalTokenOwnerRecord: proposalOwnerRecord,
        voterTokenOwnerRecord: tokenOwnerRecord,
        governanceAuthority: voter,
        proposalVoteRecord: await deriveVoteRecord({
          ...dao,
          proposal,
          tokenOwnerRecord,
        }),
        governingTokenMint: dao.governingTokenMint,
        payer,
        realmConfigAccount: await deriveRealmConfig(dao),
        voterWeightRecord,
        vote,
      },
      { programAddress: dao.governanceProgram },
    ),
  ];
};

/**
 * Withdraws a vote while voting is still open. The vote stops counting and
 * the rent of the vote record goes back to the beneficiary.
 */
export const getWithdrawVoteInstruction = async ({
  dao,
  governance,
  proposal,
  voter,
  beneficiary,
}: {
  dao: DaoAddresses;
  governance: Address;
  proposal: Address;
  voter: TransactionSigner;
  /** Receives the rent of the vote record. Usually the voter. */
  beneficiary: Address;
}) => {
  const { tokenOwnerRecord } = await deriveVoterAccounts(dao, voter.address);

  return getRelinquishVoteInstruction(
    {
      realmAccount: dao.realm,
      governanceAccount: governance,
      proposalAccount: proposal,
      tokenOwnerRecord,
      proposalVoteRecord: await deriveVoteRecord({
        ...dao,
        proposal,
        tokenOwnerRecord,
      }),
      governingTokenMint: dao.governingTokenMint,
      governanceAuthority: voter,
      beneficiaryAccount: beneficiary,
    },
    { programAddress: dao.governanceProgram },
  );
};

/**
 * Changes a vote in one transaction: withdraw the old vote, measure the
 * weight again, cast the new vote. Either all of it happens or none of it, so
 * the voter is never left without a vote.
 */
export const getChangeVoteInstructions = async (
  input: Parameters<typeof getCastVoteInstructions>[0],
) => [
  await getWithdrawVoteInstruction({
    dao: input.dao,
    governance: input.governance,
    proposal: input.proposal,
    voter: input.voter,
    beneficiary: input.payer.address,
  }),
  ...(await getCastVoteInstructions(input)),
];

/**
 * A council veto of a community proposal. The council has no plugin, so there
 * is no update and no voter weight record.
 */
export const getCouncilVetoInstruction = async ({
  dao,
  councilMint,
  governance,
  proposal,
  proposalOwnerRecord,
  councilMember,
  payer,
}: {
  dao: DaoAddresses;
  councilMint: Address;
  governance: Address;
  proposal: Address;
  proposalOwnerRecord: Address;
  councilMember: TransactionSigner;
  payer: TransactionSigner;
}) => {
  const councilTokenOwnerRecord = await deriveTokenOwnerRecord({
    ...dao,
    governingTokenMint: councilMint,
    governingTokenOwner: councilMember.address,
  });

  return getCastVoteInstruction(
    {
      realmAccount: dao.realm,
      governanceAccount: governance,
      proposalAccount: proposal,
      proposalTokenOwnerRecord: proposalOwnerRecord,
      voterTokenOwnerRecord: councilTokenOwnerRecord,
      governanceAuthority: councilMember,
      proposalVoteRecord: await deriveVoteRecord({
        ...dao,
        proposal,
        tokenOwnerRecord: councilTokenOwnerRecord,
      }),
      governingTokenMint: councilMint,
      payer,
      realmConfigAccount: await deriveRealmConfig(dao),
      vote: { __kind: "Veto" },
    },
    { programAddress: dao.governanceProgram },
  );
};

/**
 * Creating a proposal: begin_create_proposal charges the fee, CreateProposal
 * uses the record, end_create_proposal expires it. The plugin rejects any
 * other order, so keep these three together.
 */
export const getCreateProposalInstructions = async ({
  dao,
  governance,
  proposer,
  stakeAccounts,
  feePayer,
  feePayerTokenAccount,
  proposalFeeDestination,
  payer,
  proposalSeed,
  name,
  descriptionLink,
}: {
  dao: DaoAddresses;
  governance: Address;
  proposer: TransactionSigner;
  stakeAccounts: Address[];
  /** Pays the EFFECT fee. Usually the proposer. */
  feePayer: TransactionSigner;
  feePayerTokenAccount: Address;
  proposalFeeDestination: Address;
  /** Pays rent and the SOL deposit. The deposit is refunded to this wallet. */
  payer: TransactionSigner;
  /** Any unique address. It only seeds the proposal address. */
  proposalSeed: Address;
  name: string;
  descriptionLink: string;
}) => {
  const { registrar, voterWeightRecord, constitutionSignature, tokenOwnerRecord } =
    await deriveVoterAccounts(dao, proposer.address);
  const proposal = await deriveProposal({
    ...dao,
    governance,
    proposalSeed,
  });

  const instructions = [
    withRemainingAccounts(
      getBeginCreateProposalInstruction(
        {
          registrar,
          voterWeightRecord,
          constitutionSignature,
          governance,
          feePayer,
          feePayerTokenAccount,
          proposalFeeDestination,
        },
        { programAddress: dao.stakeVoterProgram },
      ),
      await getStakeAccountPairs({ ...dao, stakeAccounts }),
    ),
    getCreateProposalInstruction(
      {
        realmAccount: dao.realm,
        proposalAccount: proposal,
        governanceAccount: governance,
        tokenOwnerRecord,
        governingTokenMint: dao.governingTokenMint,
        governanceAuthority: proposer,
        payer,
        realmConfig: await deriveRealmConfig(dao),
        voterWeightRecord,
        proposalDepositAccount: await deriveProposalDeposit({
          ...dao,
          proposal,
          depositPayer: payer.address,
        }),
        name,
        descriptionLink,
        // One Yes option and a No option. Only proposals with a No option can
        // hold executable actions.
        voteType: { __kind: "SingleChoice" },
        options: ["Yes"],
        useDenyOption: true,
        proposalSeed,
      },
      { programAddress: dao.governanceProgram },
    ),
    getEndCreateProposalInstruction(
      { voterWeightRecord },
      { programAddress: dao.stakeVoterProgram },
    ),
  ];

  return { proposal, instructions };
};

/**
 * One-time setup of a wallet: its TokenOwnerRecord in the realm and its
 * VoterWeightRecord in the plugin. Anyone can pay for it.
 */
export const getActivateVotingInstructions = async ({
  dao,
  voter,
  payer,
}: {
  dao: DaoAddresses;
  voter: Address;
  payer: TransactionSigner;
}) => {
  const { registrar, voterWeightRecord, tokenOwnerRecord } =
    await deriveVoterAccounts(dao, voter);

  return [
    getCreateTokenOwnerRecordInstruction(
      {
        realmAccount: dao.realm,
        governingTokenOwnerAccount: voter,
        tokenOwnerRecord,
        governingTokenMint: dao.governingTokenMint,
        payer,
      },
      { programAddress: dao.governanceProgram },
    ),
    getCreateVoterWeightRecordInstruction(
      {
        registrar,
        voterWeightRecord,
        payer,
        governingTokenOwner: voter,
      },
      { programAddress: dao.stakeVoterProgram },
    ),
  ];
};

/** Signs the constitution with the given hash. Fails if it is not the current one. */
export const getSignConstitutionInstructionForVoter = async ({
  dao,
  voter,
  payer,
  constitutionHash,
}: {
  dao: DaoAddresses;
  voter: TransactionSigner;
  payer: TransactionSigner;
  constitutionHash: Uint8Array;
}) => {
  const { registrar, constitutionSignature } = await deriveVoterAccounts(
    dao,
    voter.address,
  );

  return getSignConstitutionInstruction(
    {
      registrar,
      constitutionSignature,
      voter,
      payer,
      constitutionHash,
    },
    { programAddress: dao.stakeVoterProgram },
  );
};

/** Converts an instruction into the form a proposal stores. */
export const toProposalInstructionData = (
  instruction: IInstruction,
): InstructionDataArgs => ({
  programId: instruction.programAddress,
  accounts: (instruction.accounts ?? []).map((accountMeta) => ({
    pubkey: accountMeta.address,
    isSigner:
      accountMeta.role === AccountRole.READONLY_SIGNER ||
      accountMeta.role === AccountRole.WRITABLE_SIGNER,
    isWritable:
      accountMeta.role === AccountRole.WRITABLE ||
      accountMeta.role === AccountRole.WRITABLE_SIGNER,
  })),
  data: instruction.data ?? new Uint8Array(),
});

/** Converts a stored proposal instruction back into one that can be sent. */
export const fromProposalInstructionData = (
  storedInstruction: InstructionData,
): IInstruction => ({
  programAddress: storedInstruction.programId,
  accounts: storedInstruction.accounts.map((accountMeta) => ({
    address: accountMeta.pubkey,
    role: accountMeta.isWritable ? AccountRole.WRITABLE : AccountRole.READONLY,
  })),
  data: Uint8Array.from(storedInstruction.data),
});

/** Adds one action to a draft proposal. Each action executes on its own. */
export const getInsertProposalTransactionInstruction = async ({
  dao,
  governance,
  proposal,
  proposer,
  payer,
  transactionIndex,
  holdUpTimeSeconds,
  instructions,
}: {
  dao: DaoAddresses;
  governance: Address;
  proposal: Address;
  proposer: TransactionSigner;
  payer: TransactionSigner;
  transactionIndex: number;
  /** At least the governance's minimum hold-up time. */
  holdUpTimeSeconds: number;
  instructions: IInstruction[];
}) => {
  const proposalTransaction = await deriveProposalTransaction({
    ...dao,
    proposal,
    optionIndex: 0,
    transactionIndex,
  });

  return {
    proposalTransaction,
    instruction: getInsertTransactionInstruction(
      {
        governanceAccount: governance,
        proposalAccount: proposal,
        tokenOwnerRecord: await deriveTokenOwnerRecord({
          ...dao,
          governingTokenOwner: proposer.address,
        }),
        governanceAuthority: proposer,
        proposalTransactionAccount: proposalTransaction,
        payer,
        rent: RENT_SYSVAR_ADDRESS,
        optionIndex: 0,
        index: transactionIndex,
        holdUpTime: holdUpTimeSeconds,
        instructions: instructions.map(toProposalInstructionData),
      },
      { programAddress: dao.governanceProgram },
    ),
  };
};

/** Signs off a draft. Voting opens at once. */
export const getSignOffProposalInstructionForOwner = async ({
  dao,
  governance,
  proposal,
  proposer,
}: {
  dao: DaoAddresses;
  governance: Address;
  proposal: Address;
  proposer: TransactionSigner;
}) =>
  getSignOffProposalInstruction(
    {
      realmAccount: dao.realm,
      governanceAccount: governance,
      proposalAccount: proposal,
      signatoryAccount: proposer,
      tokenOwnerRecord: await deriveTokenOwnerRecord({
        ...dao,
        governingTokenOwner: proposer.address,
      }),
    },
    { programAddress: dao.governanceProgram },
  );

/**
 * Cancels a proposal. Its author can do it as a draft and while voting time
 * runs. The proposal fee is not returned.
 */
export const getCancelProposalInstructionForOwner = async ({
  dao,
  governance,
  proposal,
  proposer,
}: {
  dao: DaoAddresses;
  governance: Address;
  proposal: Address;
  proposer: TransactionSigner;
}) =>
  getCancelProposalInstruction(
    {
      realmAccount: dao.realm,
      governanceAccount: governance,
      proposalAccount: proposal,
      tokenOwnerRecord: await deriveTokenOwnerRecord({
        ...dao,
        governingTokenOwner: proposer.address,
      }),
      governanceAuthority: proposer,
    },
    { programAddress: dao.governanceProgram },
  );

/**
 * Marks a passed proposal without actions as completed. Only its author can.
 * Until then it stays Succeeded.
 */
export const getCompleteProposalInstructionForOwner = async ({
  dao,
  proposal,
  proposer,
}: {
  dao: DaoAddresses;
  proposal: Address;
  proposer: TransactionSigner;
}) =>
  getCompleteProposalInstruction(
    {
      proposalAccount: proposal,
      tokenOwnerRecord: await deriveTokenOwnerRecord({
        ...dao,
        governingTokenOwner: proposer.address,
      }),
      completeProposalAuthority: proposer,
    },
    { programAddress: dao.governanceProgram },
  );

/**
 * Flags an action that keeps failing. Only the proposal's author can. It puts
 * the proposal in the state "executing with errors". The action can still be
 * tried again.
 */
export const getFlagActionErrorInstructionForOwner = async ({
  dao,
  proposal,
  proposalTransaction,
  proposer,
}: {
  dao: DaoAddresses;
  proposal: Address;
  proposalTransaction: Address;
  proposer: TransactionSigner;
}) =>
  getFlagTransactionErrorInstruction(
    {
      proposalAccount: proposal,
      tokenOwnerRecord: await deriveTokenOwnerRecord({
        ...dao,
        governingTokenOwner: proposer.address,
      }),
      governanceAuthority: proposer,
      proposalTransactionAccount: proposalTransaction,
    },
    { programAddress: dao.governanceProgram },
  );

/** Records the result once voting time has passed. Anyone can send it. */
export const getFinalizeProposalInstruction = async ({
  dao,
  governance,
  proposal,
  proposalOwnerRecord,
}: {
  dao: DaoAddresses;
  governance: Address;
  proposal: Address;
  proposalOwnerRecord: Address;
}) =>
  getFinalizeVoteInstruction(
    {
      realmAccount: dao.realm,
      governanceAccount: governance,
      proposalAccount: proposal,
      tokenOwnerRecord: proposalOwnerRecord,
      governingTokenMint: dao.governingTokenMint,
      realmConfig: await deriveRealmConfig(dao),
    },
    { programAddress: dao.governanceProgram },
  );

/**
 * Executes one action of a passed proposal. Anyone can send it. The governance
 * program signs for the governance and its treasury, so those accounts are
 * passed without their signer flag.
 */
export const getExecuteProposalTransactionInstruction = ({
  dao,
  governance,
  proposal,
  proposalTransaction,
  instructions,
}: {
  dao: DaoAddresses;
  governance: Address;
  proposal: Address;
  proposalTransaction: Address;
  /** The instructions stored in the proposal transaction, in order. */
  instructions: IInstruction[];
}) => {
  const remainingAccounts: IAccountMeta[] = [];
  for (const instruction of instructions) {
    remainingAccounts.push({
      address: instruction.programAddress,
      role: AccountRole.READONLY,
    });
    for (const accountMeta of instruction.accounts ?? []) {
      const isWritable =
        accountMeta.role === AccountRole.WRITABLE ||
        accountMeta.role === AccountRole.WRITABLE_SIGNER;
      remainingAccounts.push({
        address: accountMeta.address,
        role: isWritable ? AccountRole.WRITABLE : AccountRole.READONLY,
      });
    }
  }

  return withRemainingAccounts(
    getExecuteTransactionInstruction(
      {
        governanceAccount: governance,
        proposalAccount: proposal,
        proposalTransactionAccount: proposalTransaction,
      },
      { programAddress: dao.governanceProgram },
    ),
    remainingAccounts,
  );
};

/** Returns the SOL deposit to whoever paid it. Anyone can send it once voting is decided. */
export const getRefundDepositInstruction = async ({
  dao,
  proposal,
  depositPayer,
}: {
  dao: DaoAddresses;
  proposal: Address;
  depositPayer: Address;
}) =>
  getRefundProposalDepositInstruction(
    {
      proposalAccount: proposal,
      proposalDepositAccount: await deriveProposalDeposit({
        ...dao,
        proposal,
        depositPayer,
      }),
      proposalDepositPayer: depositPayer,
    },
    { programAddress: dao.governanceProgram },
  );
