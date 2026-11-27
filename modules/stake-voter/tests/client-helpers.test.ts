import { getTransferSolInstruction } from "@solana-program/system";
import { describe, expect, it } from "vitest";

import {
  decodeAction,
  decodeStakeAccount,
  decodeTokenAccount,
  decodeVoteRecordSummary,
  deriveAssociatedTokenAccount,
  deriveStakeVault,
  deriveTokenOwnerRecord,
  deriveVoteRecord,
  fromProposalInstructionData,
  getCancelProposalInstructionForOwner,
  getChangeVoteInstructions,
  getCompleteProposalInstructionForOwner,
  getConfiguredMaxVoterWeight,
  getCountedStakeAmount,
  getCreateAssociatedTokenAccountIdempotentInstruction,
  getEarliestExecutionTime,
  getFlagActionErrorInstructionForOwner,
  getGovernanceConfigAction,
  getNextProposalDepositLamports,
  getProposalStage,
  getProposalTimes,
  getRealmMaxVoterWeightAction,
  getRegistrarConfigAction,
  getRegistrarDecoder,
  getTreasurySolTransferAction,
  getTreasuryTokenAccountCreationAction,
  getTreasuryTokenTransferAction,
  getVetoTally,
  getVoteTally,
  governance as governanceClient,
  PROPOSAL_DEPOSIT_BASE_LAMPORTS,
  type ProposalStage,
  VOTE_RECORD_SUMMARY_SLICE,
} from "../clients/js/index.js";
import { toGovernanceConfig, toRegistrarConfig } from "../scripts/lib/dao-setup.js";
import {
  castVote,
  CONSTITUTION_V2,
  createDao,
  createProposal,
  createVoter,
  type Dao,
  effect,
  getCouncilVeto,
  getExecute,
  getFinalize,
  getTreasuryTransfer,
  HOLD_UP_TIME,
  NO,
  passVotingWindow,
  type Proposal,
  readGovernance,
  readProposal,
  readVoteRecord,
  type Voter,
  VOTING_BASE_TIME,
  WITH_SOL_DEPOSIT,
  YES,
} from "./fixtures.js";
import { createHarness, SECONDS_PER_DAY } from "./harness.js";

const { ProposalState } = governanceClient;

const readRealm = (dao: Dao) =>
  governanceClient
    .getRealmV2Decoder()
    .decode(dao.harness.requireAccountData(dao.deployment.realm));

const readRealmConfig = (dao: Dao) =>
  governanceClient
    .getRealmConfigAccountDecoder()
    .decode(dao.harness.requireAccountData(dao.deployment.realmConfig));

const stageOf = (dao: Dao, proposal: Proposal): ProposalStage =>
  getProposalStage({
    proposal: readProposal(dao, proposal),
    governanceConfig: readGovernance(dao).config,
    currentUnixTimestamp: dao.harness.now(),
  });

const tallyOf = (dao: Dao, proposal: Proposal) =>
  getVoteTally({
    proposal: readProposal(dao, proposal),
    governanceConfig: readGovernance(dao).config,
    configuredMaxVoterWeight: getConfiguredMaxVoterWeight({
      maxVoterWeightSource: readRealm(dao).config.communityMintMaxVoterWeightSource,
      governingTokenMintSupply: 0n,
    }),
  });

/** Passes a proposal and waits out the hold-up. Test settings need 1,000,000 Yes. */
const passProposal = async (dao: Dao, voter: Voter, proposal: Proposal) => {
  await castVote(dao, voter, proposal, YES);
  passVotingWindow(dao);
  await dao.harness.send(voter.wallet, [await getFinalize(dao, proposal)]);
  dao.harness.advanceTime(HOLD_UP_TIME + 1);
};

describe("changing a vote", () => {
  it("withdraws the old vote and casts the new one in a single transaction", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const voter = await createVoter(dao, { stakeAmount: effect(400_000) });
    const proposal = await createProposal(dao, voter);

    await castVote(dao, voter, proposal, YES);
    expect(tallyOf(dao, proposal).yesWeight).toBe(effect(400_000));

    await harness.send(
      voter.wallet,
      await getChangeVoteInstructions({
        dao: dao.addresses,
        governance: dao.deployment.governance,
        proposal: proposal.proposal,
        proposalOwnerRecord: proposal.proposalOwnerRecord,
        voter: voter.wallet,
        stakeAccounts: voter.stakeAccounts,
        vote: NO,
        payer: voter.wallet,
      }),
    );

    const tally = tallyOf(dao, proposal);
    expect(tally.yesWeight).toBe(0n);
    expect(tally.noWeight).toBe(effect(400_000));
    expect((await readVoteRecord(dao, voter, proposal))?.vote).toEqual({
      __kind: "Deny",
    });
  });

  it("keeps the old vote when the new one is not accepted", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const voter = await createVoter(dao, { stakeAmount: effect(400_000) });
    const proposal = await createProposal(dao, voter);
    await castVote(dao, voter, proposal, NO);

    // After voting time a new vote is refused. The withdrawal in front of it
    // must not go through on its own.
    passVotingWindow(dao);
    expect(stageOf(dao, proposal)).toBe("awaitingFinalize");
    await harness.sendExpectingFailure(
      voter.wallet,
      await getChangeVoteInstructions({
        dao: dao.addresses,
        governance: dao.deployment.governance,
        proposal: proposal.proposal,
        proposalOwnerRecord: proposal.proposalOwnerRecord,
        voter: voter.wallet,
        stakeAccounts: voter.stakeAccounts,
        vote: YES,
        payer: voter.wallet,
      }),
    );

    expect(tallyOf(dao, proposal).noWeight).toBe(effect(400_000));
    expect((await readVoteRecord(dao, voter, proposal))?.vote).toEqual({
      __kind: "Deny",
    });
  });
});

describe("author controls", () => {
  it("lets the author cancel while voting runs, and nobody else", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const author = await createVoter(dao, { stakeAmount: effect(100_000) });
    const stranger = await createVoter(dao, { stakeAmount: effect(100_000) });
    const proposal = await createProposal(dao, author);
    const getCancel = (proposer: Voter) =>
      getCancelProposalInstructionForOwner({
        dao: dao.addresses,
        governance: dao.deployment.governance,
        proposal: proposal.proposal,
        proposer: proposer.wallet,
      });

    await harness.sendExpectingFailure(stranger.wallet, [
      await getCancel(stranger),
    ]);

    harness.advanceTime(VOTING_BASE_TIME - 60);
    expect(stageOf(dao, proposal)).toBe("voting");
    await harness.send(author.wallet, [await getCancel(author)]);

    expect(readProposal(dao, proposal).state).toBe(ProposalState.Cancelled);
    expect(stageOf(dao, proposal)).toBe("cancelled");
    expect(readGovernance(dao).activeProposalCount).toBe(0n);
  });

  it("does not let the author cancel once voting time is over", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const author = await createVoter(dao, { stakeAmount: effect(100_000) });
    const proposal = await createProposal(dao, author);

    passVotingWindow(dao);
    expect(stageOf(dao, proposal)).toBe("awaitingFinalize");
    expect(
      await harness.sendExpectingFailure(author.wallet, [
        await getCancelProposalInstructionForOwner({
          dao: dao.addresses,
          governance: dao.deployment.governance,
          proposal: proposal.proposal,
          proposer: author.wallet,
        }),
      ]),
    ).toContain("Proposal voting time expired");
  });

  it("keeps a passed proposal without actions Succeeded until its author completes it", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const author = await createVoter(dao, { stakeAmount: effect(1_500_000) });
    const stranger = await createVoter(dao);
    const proposal = await createProposal(dao, author, { name: "A signal" });

    await passProposal(dao, author, proposal);
    expect(readProposal(dao, proposal).state).toBe(ProposalState.Succeeded);
    expect(stageOf(dao, proposal)).toBe("succeeded");

    const getComplete = (proposer: Voter) =>
      getCompleteProposalInstructionForOwner({
        dao: dao.addresses,
        proposal: proposal.proposal,
        proposer: proposer.wallet,
      });
    await harness.sendExpectingFailure(stranger.wallet, [
      await getComplete(stranger),
    ]);
    await harness.send(author.wallet, [await getComplete(author)]);

    expect(readProposal(dao, proposal).state).toBe(ProposalState.Completed);
    expect(stageOf(dao, proposal)).toBe("completed");
  });

  it("lets only the author flag a failing action, which can still be retried", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const author = await createVoter(dao, { stakeAmount: effect(1_500_000) });
    const executor = await harness.createWallet();
    const recipient = await harness.createWallet();
    const recipientTokenAccount = await harness.mintTokens(
      dao.effectMint,
      dao.effectMintAuthority,
      recipient.address,
      0n,
    );
    const treasuryBalance = harness.getTokenBalance(
      dao.deployment.treasuryTokenAccount,
    );

    // The treasury holds less than this once the vote is over.
    const proposal = await createProposal(dao, author, {
      actionInstructions: [
        getTreasuryTransfer(
          dao,
          recipientTokenAccount,
          treasuryBalance + effect(10_000),
        ),
      ],
    });
    await passProposal(dao, author, proposal);
    expect(stageOf(dao, proposal)).toBe("readyToExecute");

    await harness.sendExpectingFailure(executor, [getExecute(dao, proposal)]);
    // A failed execution leaves no trace on-chain.
    expect(readProposal(dao, proposal).state).toBe(ProposalState.Succeeded);

    const getFlag = (proposer: Voter) =>
      getFlagActionErrorInstructionForOwner({
        dao: dao.addresses,
        proposal: proposal.proposal,
        proposalTransaction: proposal.proposalTransactions[0],
        proposer: proposer.wallet,
      });
    const stranger = await createVoter(dao);
    await harness.sendExpectingFailure(stranger.wallet, [await getFlag(stranger)]);
    await harness.send(author.wallet, [await getFlag(author)]);
    expect(readProposal(dao, proposal).state).toBe(
      ProposalState.ExecutingWithErrors,
    );
    expect(stageOf(dao, proposal)).toBe("executionError");

    // Once the treasury can pay, anyone can retry and the proposal completes.
    await harness.mintTokens(
      dao.effectMint,
      dao.effectMintAuthority,
      dao.deployment.nativeTreasury,
      effect(50_000),
    );
    await harness.send(executor, [getExecute(dao, proposal)]);
    expect(readProposal(dao, proposal).state).toBe(ProposalState.Completed);
    expect(harness.getTokenBalance(recipientTokenAccount)).toBe(
      treasuryBalance + effect(10_000),
    );
  });
});

describe("treasury transfer actions", () => {
  it("pays SOL and tokens, with the recipient's token account created by the executor", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const author = await createVoter(dao, { stakeAmount: effect(1_500_000) });
    const executor = await harness.createWallet();
    const funder = await harness.createWallet();
    const recipient = (await harness.createWallet(0n)).address;
    const { nativeTreasury, treasuryTokenAccount } = dao.deployment;

    await harness.mintTokens(
      dao.effectMint,
      dao.effectMintAuthority,
      nativeTreasury,
      effect(500_000),
    );
    await harness.send(funder, [
      getTransferSolInstruction({
        source: funder,
        destination: nativeTreasury,
        amount: 10_000_000_000n,
      }),
    ]);

    const recipientTokenAccount = await deriveAssociatedTokenAccount({
      owner: recipient,
      mint: dao.effectMint,
    });
    expect(recipientTokenAccount).toBe(
      await harness.getTokenAccountAddress(dao.effectMint, recipient),
    );

    const solTransfer = getTreasurySolTransferAction({
      nativeTreasury,
      recipient,
      lamports: 2_500_000_000n,
    });
    const tokenTransfer = getTreasuryTokenTransferAction({
      nativeTreasury,
      sourceTokenAccount: treasuryTokenAccount,
      mint: dao.effectMint,
      decimals: 6,
      destinationTokenAccount: recipientTokenAccount,
      amount: effect(40_000),
    });
    const proposal = await createProposal(dao, author, {
      actions: [[solTransfer], [tokenTransfer]],
    });

    // What is stored reads back as what was built.
    const storedActions = proposal.proposalTransactions.map(
      (proposalTransaction) =>
        governanceClient
          .getProposalTransactionV2Decoder()
          .decode(harness.requireAccountData(proposalTransaction)),
    );
    expect(decodeAction(storedActions[0].instructions[0], dao.addresses)).toEqual({
      kind: "solTransfer",
      source: nativeTreasury,
      recipient,
      lamports: 2_500_000_000n,
    });
    expect(decodeAction(storedActions[1].instructions[0], dao.addresses)).toEqual({
      kind: "tokenTransfer",
      sourceTokenAccount: treasuryTokenAccount,
      destinationTokenAccount: recipientTokenAccount,
      mint: dao.effectMint,
      decimals: 6,
      amount: effect(40_000),
    });
    expect(
      fromProposalInstructionData(storedActions[0].instructions[0]).data,
    ).toEqual(solTransfer.data);

    await passProposal(dao, author, proposal);

    // Actions run in any order. The second one first.
    const treasurySolBefore = harness.getLamports(nativeTreasury);
    expect(
      await harness.sendExpectingFailure(executor, [getExecute(dao, proposal, 1)]),
    ).toContain("invalid account data");
    await harness.send(executor, [
      getCreateAssociatedTokenAccountIdempotentInstruction({
        payer: executor,
        associatedTokenAccount: recipientTokenAccount,
        owner: recipient,
        mint: dao.effectMint,
      }),
      getExecute(dao, proposal, 1),
    ]);
    expect(harness.getTokenBalance(recipientTokenAccount)).toBe(effect(40_000));
    expect(readProposal(dao, proposal).state).toBe(ProposalState.Executing);
    expect(stageOf(dao, proposal)).toBe("executing");

    await harness.send(executor, [getExecute(dao, proposal, 0)]);
    expect(harness.getLamports(recipient)).toBe(2_500_000_000n);
    expect(harness.getLamports(nativeTreasury)).toBe(
      treasurySolBefore - 2_500_000_000n,
    );
    expect(readProposal(dao, proposal).state).toBe(ProposalState.Completed);
  });
});

describe("treasury transfer with its own token account creation", () => {
  it("lets the treasury pay the rent when the recipient has no token account", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const author = await createVoter(dao, { stakeAmount: effect(1_500_000) });
    const executor = await harness.createWallet();
    const funder = await harness.createWallet();
    const { nativeTreasury, treasuryTokenAccount } = dao.deployment;
    await harness.mintTokens(
      dao.effectMint,
      dao.effectMintAuthority,
      nativeTreasury,
      effect(100_000),
    );

    const newAction = async () => {
      const recipient = (await harness.createWallet(0n)).address;
      const recipientTokenAccount = await deriveAssociatedTokenAccount({
        owner: recipient,
        mint: dao.effectMint,
      });
      return {
        recipient,
        recipientTokenAccount,
        instructions: [
          getTreasuryTokenAccountCreationAction({
            nativeTreasury,
            associatedTokenAccount: recipientTokenAccount,
            owner: recipient,
            mint: dao.effectMint,
          }),
          getTreasuryTokenTransferAction({
            nativeTreasury,
            sourceTokenAccount: treasuryTokenAccount,
            mint: dao.effectMint,
            decimals: 6,
            destinationTokenAccount: recipientTokenAccount,
            amount: effect(5000),
          }),
        ],
      };
    };
    const paidByTreasury = await newAction();
    const paidByExecutor = await newAction();
    const proposal = await createProposal(dao, author, {
      actions: [paidByTreasury.instructions, paidByExecutor.instructions],
    });

    // The recipient's wallet can be read back from the stored action.
    const [creation] = governanceClient
      .getProposalTransactionV2Decoder()
      .decode(harness.requireAccountData(proposal.proposalTransactions[0]))
      .instructions;
    expect(decodeAction(creation, dao.addresses)).toEqual({
      kind: "tokenAccountCreation",
      payer: nativeTreasury,
      tokenAccount: paidByTreasury.recipientTokenAccount,
      owner: paidByTreasury.recipient,
      mint: dao.effectMint,
    });

    await passProposal(dao, author, proposal);

    // The treasury holds only its own rent, so the first action cannot pay
    // the rent of a new token account.
    const treasuryLamports = harness.getLamports(nativeTreasury);
    expect(treasuryLamports).toBeLessThan(2_000_000n);
    await harness.sendExpectingFailure(executor, [getExecute(dao, proposal, 0)]);

    // The executor can pay it instead. The treasury then pays nothing.
    await harness.send(executor, [
      getCreateAssociatedTokenAccountIdempotentInstruction({
        payer: executor,
        associatedTokenAccount: paidByExecutor.recipientTokenAccount,
        owner: paidByExecutor.recipient,
        mint: dao.effectMint,
      }),
      getExecute(dao, proposal, 1),
    ]);
    expect(harness.getTokenBalance(paidByExecutor.recipientTokenAccount)).toBe(
      effect(5000),
    );
    expect(harness.getLamports(nativeTreasury)).toBe(treasuryLamports);

    // Once the treasury holds SOL, the first action runs on its own.
    await harness.send(funder, [
      getTransferSolInstruction({
        source: funder,
        destination: nativeTreasury,
        amount: 1_000_000_000n,
      }),
    ]);
    await harness.send(executor, [getExecute(dao, proposal, 0)]);
    expect(harness.getTokenBalance(paidByTreasury.recipientTokenAccount)).toBe(
      effect(5000),
    );
    expect(harness.getLamports(nativeTreasury)).toBeLessThan(
      treasuryLamports + 1_000_000_000n,
    );
    expect(readProposal(dao, proposal).state).toBe(ProposalState.Completed);
  });
});

describe("config change actions", () => {
  it("changes the governance settings by proposal", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const author = await createVoter(dao, { stakeAmount: effect(1_500_000) });
    const newConfig = toGovernanceConfig({
      ...dao.config,
      votingBaseTimeSeconds: 4 * SECONDS_PER_DAY,
      councilVetoThresholdPercent: 34,
    });
    const action = getGovernanceConfigAction({
      dao: dao.addresses,
      governance: dao.deployment.governance,
      config: newConfig,
    });
    const proposal = await createProposal(dao, author, {
      actionInstructions: [action],
    });

    const [storedInstruction] = governanceClient
      .getProposalTransactionV2Decoder()
      .decode(harness.requireAccountData(proposal.proposalTransactions[0]))
      .instructions;
    const decoded = decodeAction(storedInstruction, dao.addresses);
    expect(decoded.kind).toBe("governanceConfig");
    if (decoded.kind !== "governanceConfig") return;
    expect(decoded.governance).toBe(dao.deployment.governance);
    expect(decoded.config.votingBaseTime).toBe(4 * SECONDS_PER_DAY);

    await passProposal(dao, author, proposal);
    await harness.send(author.wallet, [getExecute(dao, proposal)]);

    const { config } = readGovernance(dao);
    expect(config.votingBaseTime).toBe(4 * SECONDS_PER_DAY);
    expect(config.councilVetoVoteThreshold).toEqual({
      __kind: "YesVotePercentage",
      fields: [34],
    });
    // Everything else is as it was.
    expect(config.communityVoteTipping).toBe(governanceClient.VoteTipping.Disabled);
    expect(config.depositExemptProposalCount).toBe(
      dao.config.depositExemptProposalCount,
    );
  });

  it("changes the max voter weight by proposal and leaves the plugin and the council in place", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const author = await createVoter(dao, { stakeAmount: effect(1_500_000) });
    const realm = readRealm(dao);
    const realmConfigBefore = readRealmConfig(dao);

    const action = await getRealmMaxVoterWeightAction({
      dao: dao.addresses,
      realmAuthority: dao.deployment.governance,
      councilMint: dao.deployment.councilMint,
      minCommunityWeightToCreateGovernance:
        realm.config.minCommunityWeightToCreateGovernance,
      communityTokenConfig: realmConfigBefore.communityTokenConfig,
      councilTokenConfig: realmConfigBefore.councilTokenConfig,
      maxVoterWeight: effect(20_000_000),
    });
    const proposal = await createProposal(dao, author, {
      actionInstructions: [action],
    });

    const [storedInstruction] = governanceClient
      .getProposalTransactionV2Decoder()
      .decode(harness.requireAccountData(proposal.proposalTransactions[0]))
      .instructions;
    const decoded = decodeAction(storedInstruction, dao.addresses);
    expect(decoded.kind).toBe("realmConfig");
    if (decoded.kind !== "realmConfig") return;
    expect(decoded.maxVoterWeightSource).toEqual({
      __kind: "Absolute",
      fields: [effect(20_000_000)],
    });

    await passProposal(dao, author, proposal);
    await harness.send(author.wallet, [getExecute(dao, proposal)]);

    const realmAfter = readRealm(dao);
    expect(realmAfter.config.communityMintMaxVoterWeightSource).toEqual({
      __kind: "Absolute",
      fields: [effect(20_000_000)],
    });
    expect(realmAfter.config.councilMint).toEqual(realm.config.councilMint);
    expect(realmAfter.config.minCommunityWeightToCreateGovernance).toBe(
      realm.config.minCommunityWeightToCreateGovernance,
    );
    expect(realmAfter.authority).toEqual(realm.authority);
    const realmConfigAfter = readRealmConfig(dao);
    expect(realmConfigAfter.communityTokenConfig).toEqual(
      realmConfigBefore.communityTokenConfig,
    );
    expect(realmConfigAfter.councilTokenConfig).toEqual(
      realmConfigBefore.councilTokenConfig,
    );

    // The next proposal needs 10% of 20,000,000, so 1,500,000 Yes is not enough.
    const nextProposal = await createProposal(dao, author);
    await castVote(dao, author, nextProposal, YES);
    expect(tallyOf(dao, nextProposal).thresholdWeight).toBe(effect(2_000_000));
    expect(tallyOf(dao, nextProposal).isPassing).toBe(false);
    passVotingWindow(dao);
    await harness.send(author.wallet, [await getFinalize(dao, nextProposal)]);
    expect(readProposal(dao, nextProposal).state).toBe(ProposalState.Defeated);
  });

  it("changes the plugin settings by proposal", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const author = await createVoter(dao, { stakeAmount: effect(1_500_000) });
    const action = await getRegistrarConfigAction({
      dao: dao.addresses,
      realmAuthority: dao.deployment.governance,
      proposalFeeDestination: dao.deployment.treasuryTokenAccount,
      config: toRegistrarConfig({
        ...dao.config,
        proposalFeeAmount: effect(2500),
        constitutionHash: CONSTITUTION_V2,
        minStakeToVoteAmount: effect(5000),
      }),
    });
    const proposal = await createProposal(dao, author, {
      actionInstructions: [action],
    });

    const [storedInstruction] = governanceClient
      .getProposalTransactionV2Decoder()
      .decode(harness.requireAccountData(proposal.proposalTransactions[0]))
      .instructions;
    const decoded = decodeAction(storedInstruction, dao.addresses);
    expect(decoded.kind).toBe("registrarConfig");
    if (decoded.kind !== "registrarConfig") return;
    expect(decoded.registrar).toBe(dao.deployment.registrar);
    expect(decoded.config.proposalFeeAmount).toBe(effect(2500));

    await passProposal(dao, author, proposal);
    await harness.send(author.wallet, [getExecute(dao, proposal)]);

    const registrar = getRegistrarDecoder().decode(
      harness.requireAccountData(dao.deployment.registrar),
    );
    expect(registrar.config.proposalFeeAmount).toBe(effect(2500));
    expect(registrar.config.minStakeToVoteAmount).toBe(effect(5000));
    expect(Uint8Array.from(registrar.config.constitutionHash)).toEqual(
      CONSTITUTION_V2,
    );
  });

  it("reads an instruction it does not know as unknown", async () => {
    const dao = await createDao(createHarness());
    expect(
      decodeAction(
        {
          programId: dao.addresses.governanceProgram,
          accounts: [],
          data: Uint8Array.of(19),
        },
        dao.addresses,
      ),
    ).toEqual({ kind: "unknown" });
    expect(
      decodeAction(
        {
          programId: dao.deployment.councilMint,
          accounts: [],
          data: Uint8Array.of(1, 2, 3),
        },
        dao.addresses,
      ),
    ).toEqual({ kind: "unknown" });
  });
});

describe("proposal stage and tally", () => {
  it("follows a proposal from draft to completed", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const author = await createVoter(dao, { stakeAmount: effect(1_500_000) });
    const recipientTokenAccount = await harness.mintTokens(
      dao.effectMint,
      dao.effectMintAuthority,
      (await harness.createWallet()).address,
      0n,
    );
    await harness.mintTokens(
      dao.effectMint,
      dao.effectMintAuthority,
      dao.deployment.nativeTreasury,
      effect(100_000),
    );
    const transfer = () =>
      getTreasuryTransfer(dao, recipientTokenAccount, effect(1000));

    const draft = await createProposal(dao, author, {
      signOff: false,
      actions: [[transfer()], [transfer()]],
    });
    expect(stageOf(dao, draft)).toBe("draft");
    expect(tallyOf(dao, draft).isPassing).toBe(false);

    const proposal = await createProposal(dao, author, {
      actions: [[transfer()], [transfer()]],
    });
    const votingOpenedAt = harness.now();
    expect(stageOf(dao, proposal)).toBe("voting");
    expect(
      getProposalTimes({
        proposal: readProposal(dao, proposal),
        governanceConfig: readGovernance(dao).config,
      }),
    ).toMatchObject({
      votingStartedAt: votingOpenedAt,
      votingEndsAt: votingOpenedAt + BigInt(VOTING_BASE_TIME),
      votingCompletedAt: null,
    });

    await castVote(dao, author, proposal, YES);
    // 10% of the configured 10,000,000 is the threshold.
    expect(tallyOf(dao, proposal)).toEqual({
      yesWeight: effect(1_500_000),
      noWeight: 0n,
      maxVoterWeight: effect(10_000_000),
      thresholdPercent: 10,
      thresholdWeight: effect(1_000_000),
      isThresholdMet: true,
      isPassing: true,
    });

    harness.setTime(votingOpenedAt + BigInt(VOTING_BASE_TIME));
    expect(stageOf(dao, proposal)).toBe("voting");
    harness.setTime(votingOpenedAt + BigInt(VOTING_BASE_TIME) + 1n);
    expect(stageOf(dao, proposal)).toBe("awaitingFinalize");

    // A late finalize does not move the start of the hold-up.
    harness.advanceTime(3600);
    await harness.send(author.wallet, [await getFinalize(dao, proposal)]);
    const executableAt = getEarliestExecutionTime({
      proposal: readProposal(dao, proposal),
      governanceConfig: readGovernance(dao).config,
    });
    expect(executableAt).toBe(
      votingOpenedAt +
        BigInt(VOTING_BASE_TIME + HOLD_UP_TIME),
    );
    expect(stageOf(dao, proposal)).toBe("holdUp");

    // The program refuses execution up to and including that second.
    harness.setTime(executableAt as bigint);
    expect(stageOf(dao, proposal)).toBe("holdUp");
    await harness.sendExpectingFailure(author.wallet, [getExecute(dao, proposal)]);
    harness.setTime((executableAt as bigint) + 1n);
    expect(stageOf(dao, proposal)).toBe("readyToExecute");

    await harness.send(author.wallet, [getExecute(dao, proposal, 0)]);
    expect(stageOf(dao, proposal)).toBe("executing");
    await harness.send(author.wallet, [getExecute(dao, proposal, 1)]);
    expect(stageOf(dao, proposal)).toBe("completed");
    // The recorded result still reads the same after the vote.
    expect(tallyOf(dao, proposal).isPassing).toBe(true);
  });

  it("raises the max voter weight to the votes cast when they exceed it", async () => {
    const harness = createHarness();
    const dao = await createDao(harness, { maxVoterWeight: effect(1_000_000) });
    const yesVoter = await createVoter(dao, { stakeAmount: effect(1_200_000) });
    const noVoter = await createVoter(dao, { stakeAmount: effect(800_000) });
    const proposal = await createProposal(dao, yesVoter);
    await castVote(dao, yesVoter, proposal, YES);
    await castVote(dao, noVoter, proposal, NO);

    const tally = tallyOf(dao, proposal);
    expect(tally.maxVoterWeight).toBe(effect(2_000_000));
    expect(tally.thresholdWeight).toBe(effect(200_000));

    passVotingWindow(dao);
    await harness.send(yesVoter.wallet, [await getFinalize(dao, proposal)]);
    // The program recorded the same base.
    expect(readProposal(dao, proposal).maxVoteWeight).toEqual({
      __option: "Some",
      value: effect(2_000_000),
    });
    expect(tallyOf(dao, proposal)).toEqual(tally);
  });

  it("reads defeated and vetoed proposals", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const voter = await createVoter(dao, { stakeAmount: effect(1_500_000) });

    const defeated = await createProposal(dao, voter);
    await castVote(dao, voter, defeated, NO);
    const vetoed = await createProposal(dao, voter);
    await castVote(dao, voter, vetoed, YES);

    const [firstMember, secondMember] = dao.councilMembers;
    await harness.send(firstMember, [await getCouncilVeto(dao, firstMember, vetoed)]);
    const councilMintSupply = 3n;
    expect(
      getVetoTally({
        proposal: readProposal(dao, vetoed),
        governanceConfig: readGovernance(dao).config,
        councilMintSupply,
      }),
    ).toEqual({ vetoWeight: 1n, thresholdPercent: 60, thresholdWeight: 2n });
    expect(stageOf(dao, vetoed)).toBe("voting");
    await harness.send(secondMember, [
      await getCouncilVeto(dao, secondMember, vetoed),
    ]);
    expect(stageOf(dao, vetoed)).toBe("vetoed");
    // A vetoed proposal records the council's numbers. The community tally
    // must not read them as its own.
    expect(tallyOf(dao, vetoed)).toMatchObject({
      yesWeight: effect(1_500_000),
      maxVoterWeight: effect(10_000_000),
      thresholdWeight: effect(1_000_000),
      isPassing: true,
    });

    passVotingWindow(dao);
    await harness.send(voter.wallet, [await getFinalize(dao, defeated)]);
    expect(stageOf(dao, defeated)).toBe("defeated");
    expect(tallyOf(dao, defeated)).toMatchObject({
      isThresholdMet: false,
      isPassing: false,
    });
  });

  it("computes the SOL deposit of the next proposal", async () => {
    const withoutDeposit = await createDao(createHarness());
    expect(getNextProposalDepositLamports(readGovernance(withoutDeposit))).toBe(0n);

    const withDeposit = await createDao(createHarness(), WITH_SOL_DEPOSIT);
    const proposer = await createVoter(withDeposit);
    expect(getNextProposalDepositLamports(readGovernance(withDeposit))).toBe(
      PROPOSAL_DEPOSIT_BASE_LAMPORTS,
    );
    await createProposal(withDeposit, proposer, { signOff: false });
    expect(getNextProposalDepositLamports(readGovernance(withDeposit))).toBe(
      2n * PROPOSAL_DEPOSIT_BASE_LAMPORTS,
    );
  });
});

describe("reading vote records", () => {
  it("reads the choice and the weight from the start of a vote record", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const voter = await createVoter(dao, { stakeAmount: effect(250_000) });
    const proposal = await createProposal(dao, voter);
    const readSummary = async (
      governingTokenMint: Dao["effectMint"],
      governingTokenOwner: Voter["wallet"]["address"],
    ) => {
      const voteRecord = await deriveVoteRecord({
        ...dao.addresses,
        proposal: proposal.proposal,
        tokenOwnerRecord: await deriveTokenOwnerRecord({
          ...dao.addresses,
          governingTokenMint,
          governingTokenOwner,
        }),
      });
      const { offset, length } = VOTE_RECORD_SUMMARY_SLICE;
      return decodeVoteRecordSummary(
        harness.requireAccountData(voteRecord).subarray(offset, offset + length),
      );
    };

    await castVote(dao, voter, proposal, NO);
    expect(await readSummary(dao.effectMint, voter.wallet.address)).toEqual({
      proposal: proposal.proposal,
      voter: voter.wallet.address,
      isRelinquished: false,
      weight: effect(250_000),
      choice: "no",
    });

    const [councilMember] = dao.councilMembers;
    await harness.send(councilMember, [
      await getCouncilVeto(dao, councilMember, proposal),
    ]);
    expect(
      await readSummary(dao.deployment.councilMint, councilMember.address),
    ).toMatchObject({ voter: councilMember.address, weight: 1n, choice: "veto" });
  });
});

describe("reading stake accounts", () => {
  it("counts a stake of the governing token and nothing for a made up token", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const voter = await createVoter(dao, { stakeAmount: effect(100_000) });
    const readCountedStake = async (stakeAccount: (typeof voter.stakeAccounts)[0]) => {
      const stake = decodeStakeAccount(harness.requireAccountData(stakeAccount));
      if (!stake) throw new Error("Not a stake account");
      const vaultData = harness.getAccountData(
        await deriveStakeVault({
          stakingProgram: harness.programs.stakingProgram,
          stakeAccount,
        }),
      );
      return {
        stake,
        counted: getCountedStakeAmount({
          stake,
          vault: vaultData ? decodeTokenAccount(vaultData) : null,
          governingTokenMint: dao.effectMint,
        }),
      };
    };

    const real = await readCountedStake(voter.stakeAccounts[0]);
    expect(real.stake.authority).toBe(voter.wallet.address);
    expect(real.stake.stakeStartTime).toBe(harness.now());
    expect(real.counted).toBe(effect(100_000));

    const fakeMint = await harness.createMint(voter.wallet);
    await harness.mintTokens(
      fakeMint,
      voter.wallet,
      voter.wallet.address,
      effect(1_000_000),
    );
    const fake = await readCountedStake(
      await harness.stake(voter.wallet, fakeMint, effect(1_000_000)),
    );
    expect(fake.stake.amount).toBe(effect(1_000_000));
    expect(fake.counted).toBe(0n);

    expect(decodeStakeAccount(new Uint8Array(112))).toBeNull();
  });
});
