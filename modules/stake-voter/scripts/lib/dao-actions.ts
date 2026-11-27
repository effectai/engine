import {
  type Address,
  type IInstruction,
  type KeyPairSigner,
} from "@solana/kit";

import {
  type DaoAddresses,
  deriveConstitutionSignature,
  deriveProposalTransaction,
  deriveVoterWeightRecord,
  fromProposalInstructionData,
  getActivateVotingInstructions,
  getCastVoteInstructions,
  getConstitutionSignatureDecoder,
  getCouncilVetoInstruction,
  getExecuteProposalTransactionInstruction,
  getFinalizeProposalInstruction,
  getRegistrarDecoder,
  getSignConstitutionInstructionForVoter,
  governance as governanceClient,
} from "../../clients/js/index.js";
import type { DaoDeployment } from "./dao-setup.js";
import type { RpcClient } from "./rpc-client.js";

// DAO actions shared by the command line and the app's local seed. Each one
// reads what it needs from the chain, so a caller only names the proposal and
// signs.

const toDaoAddresses = (deployment: DaoDeployment): DaoAddresses => ({
  governanceProgram: deployment.governanceProgram,
  stakeVoterProgram: deployment.stakeVoterProgram,
  stakingProgram: deployment.stakingProgram,
  realm: deployment.realm,
  governingTokenMint: deployment.governingTokenMint,
});

const sameBytes = (left: ArrayLike<number>, right: ArrayLike<number>) =>
  left.length === right.length &&
  Array.from(left).every((byte, byteIndex) => byte === right[byteIndex]);

export const readRegistrar = async (
  client: RpcClient,
  deployment: DaoDeployment,
) =>
  getRegistrarDecoder().decode(
    await client.requireAccountData(deployment.registrar),
  );

export const readProposal = async (client: RpcClient, proposal: Address) =>
  governanceClient
    .getProposalV2Decoder()
    .decode(await client.requireAccountData(proposal));

export const readGovernance = async (
  client: RpcClient,
  deployment: DaoDeployment,
) =>
  governanceClient
    .getGovernanceV2Decoder()
    .decode(await client.requireAccountData(deployment.governance));

/**
 * Sets a wallet up to vote and propose: its records, and its signature on the
 * current constitution. Skips whatever is already in place.
 */
export const activateVoter = async (
  client: RpcClient,
  deployment: DaoDeployment,
  voter: KeyPairSigner,
) => {
  const dao = toDaoAddresses(deployment);
  const instructions: IInstruction[] = [];

  const voterWeightRecord = await deriveVoterWeightRecord({
    ...dao,
    voter: voter.address,
  });
  if (!(await client.getAccountData(voterWeightRecord))) {
    instructions.push(
      ...(await getActivateVotingInstructions({
        dao,
        voter: voter.address,
        payer: voter,
      })),
    );
  }

  const registrar = await readRegistrar(client, deployment);
  const constitutionHash = Uint8Array.from(registrar.config.constitutionHash);
  const signatureData = await client.getAccountData(
    await deriveConstitutionSignature({
      ...dao,
      registrar: deployment.registrar,
      voter: voter.address,
    }),
  );
  const hasSignedCurrentConstitution =
    signatureData !== null &&
    sameBytes(
      getConstitutionSignatureDecoder().decode(signatureData).constitutionHash,
      constitutionHash,
    );
  if (!hasSignedCurrentConstitution) {
    instructions.push(
      await getSignConstitutionInstructionForVoter({
        dao,
        voter,
        payer: voter,
        constitutionHash,
      }),
    );
  }

  if (instructions.length > 0) await client.send(voter, instructions);
  return { constitutionHash };
};

export const castVote = async (
  client: RpcClient,
  deployment: DaoDeployment,
  voter: KeyPairSigner,
  proposal: Address,
  choice: "yes" | "no",
) => {
  const { tokenOwnerRecord: proposalOwnerRecord } = await readProposal(
    client,
    proposal,
  );
  return client.send(
    voter,
    await getCastVoteInstructions({
      dao: toDaoAddresses(deployment),
      governance: deployment.governance,
      proposal,
      proposalOwnerRecord,
      voter,
      stakeAccounts: await client.getStakeAccounts(
        deployment.stakingProgram,
        voter.address,
      ),
      vote:
        choice === "yes"
          ? { __kind: "Approve", fields: [[{ rank: 0, weightPercentage: 100 }]] }
          : { __kind: "Deny" },
      payer: voter,
    }),
  );
};

export const getVetoInstruction = async (
  client: RpcClient,
  deployment: DaoDeployment,
  councilMember: KeyPairSigner,
  proposal: Address,
) => {
  const { tokenOwnerRecord: proposalOwnerRecord } = await readProposal(
    client,
    proposal,
  );
  return getCouncilVetoInstruction({
    dao: toDaoAddresses(deployment),
    councilMint: deployment.councilMint,
    governance: deployment.governance,
    proposal,
    proposalOwnerRecord,
    councilMember,
    payer: councilMember,
  });
};

export const vetoProposal = async (
  client: RpcClient,
  deployment: DaoDeployment,
  councilMember: KeyPairSigner,
  proposal: Address,
) =>
  client.send(councilMember, [
    await getVetoInstruction(client, deployment, councilMember, proposal),
  ]);

export const finalizeProposal = async (
  client: RpcClient,
  deployment: DaoDeployment,
  sender: KeyPairSigner,
  proposal: Address,
) => {
  const { tokenOwnerRecord: proposalOwnerRecord } = await readProposal(
    client,
    proposal,
  );
  return client.send(sender, [
    await getFinalizeProposalInstruction({
      dao: toDaoAddresses(deployment),
      governance: deployment.governance,
      proposal,
      proposalOwnerRecord,
    }),
  ]);
};

/** The execute instruction for each action of a proposal that has not run yet. */
export const getExecuteInstructions = async (
  client: RpcClient,
  deployment: DaoDeployment,
  proposal: Address,
) => {
  const dao = toDaoAddresses(deployment);
  const { options } = await readProposal(client, proposal);
  const executeInstructions: IInstruction[] = [];

  for (
    let transactionIndex = 0;
    transactionIndex < options[0].transactionsNextIndex;
    transactionIndex++
  ) {
    const proposalTransaction = await deriveProposalTransaction({
      ...dao,
      proposal,
      optionIndex: 0,
      transactionIndex,
    });
    const transactionData = await client.getAccountData(proposalTransaction);
    if (!transactionData) continue;
    const stored = governanceClient
      .getProposalTransactionV2Decoder()
      .decode(transactionData);
    if (stored.executedAt.__option === "Some") continue;

    executeInstructions.push(
      getExecuteProposalTransactionInstruction({
        dao,
        governance: deployment.governance,
        proposal,
        proposalTransaction,
        instructions: stored.instructions.map(fromProposalInstructionData),
      }),
    );
  }
  return executeInstructions;
};

export const describeProposal = async (client: RpcClient, proposal: Address) => {
  const data = await readProposal(client, proposal);
  return {
    proposal,
    name: data.name,
    descriptionLink: data.descriptionLink,
    state: governanceClient.ProposalState[data.state],
    yesVoteWeight: data.options[0]?.voteWeight ?? 0n,
    noVoteWeight:
      data.denyVoteWeight.__option === "Some" ? data.denyVoteWeight.value : 0n,
    vetoVoteWeight: data.vetoVoteWeight,
    votingAt: data.votingAt.__option === "Some" ? data.votingAt.value : null,
    votingCompletedAt:
      data.votingCompletedAt.__option === "Some"
        ? data.votingCompletedAt.value
        : null,
  };
};
