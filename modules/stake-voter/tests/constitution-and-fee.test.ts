import { createNoopSigner, generateKeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";

import {
  deriveTokenOwnerRecord,
  getConfigureRegistrarInstruction,
  getCreateProposalInstructions,
  getRefundDepositInstruction,
  getRegistrarDecoder,
  getUpdateVoterWeightRecordInstruction,
  governance as governanceClient,
  VoterWeightAction,
} from "../clients/js/index.js";
import { toRegistrarConfig } from "../scripts/lib/dao-setup.js";
import {
  castVote,
  CONSTITUTION_V1,
  CONSTITUTION_V2,
  createDao,
  createProposal,
  createVoter,
  DEPOSIT_PER_OPEN_PROPOSAL_LAMPORTS,
  effect,
  getCastVote,
  getConstitutionSignatureAddress,
  getCreateProposal,
  getExecute,
  getFinalize,
  getProposalDepositAddress,
  getSignConstitution,
  getWeightUpdate,
  HOLD_UP_TIME,
  passVotingWindow,
  PROPOSAL_FEE,
  readGovernance,
  readProposal,
  readVoterWeightRecord,
  signCurrentConstitution,
  WITH_SOL_DEPOSIT,
  YES,
} from "./fixtures.js";
import { createHarness } from "./harness.js";

describe("constitution", () => {
  it("stops a wallet that has not signed from voting", async () => {
    const dao = await createDao(createHarness());
    const proposer = await createVoter(dao);
    const proposal = await createProposal(dao, proposer);
    const unsignedVoter = await createVoter(dao, {
      stakeAmount: effect(100_000),
      signConstitution: false,
    });

    const logs = await dao.harness.sendExpectingFailure(
      unsignedVoter.wallet,
      await getCastVote(dao, unsignedVoter, proposal, YES),
    );
    expect(logs).toContain("Error Code: ConstitutionNotSigned");

    // After signing, the same vote goes through.
    await signCurrentConstitution(dao, unsignedVoter);
    await castVote(dao, unsignedVoter, proposal, YES);
    expect(readProposal(dao, proposal).options[0].voteWeight).toBe(
      effect(100_000),
    );
  });

  it("stops a wallet that has not signed from creating a proposal, and charges no fee", async () => {
    const dao = await createDao(createHarness());
    const unsignedProposer = await createVoter(dao, { signConstitution: false });
    const balanceBefore = dao.harness.getTokenBalance(unsignedProposer.tokenAccount);

    const { instructions } = await getCreateProposal(dao, unsignedProposer);
    const logs = await dao.harness.sendExpectingFailure(
      unsignedProposer.wallet,
      instructions,
    );

    expect(logs).toContain("Error Code: ConstitutionNotSigned");
    expect(dao.harness.getTokenBalance(unsignedProposer.tokenAccount)).toBe(
      balanceBefore,
    );
  });

  it("only accepts a signature for the current hash", async () => {
    const dao = await createDao(createHarness());
    const voter = await createVoter(dao, { signConstitution: false });

    const logs = await dao.harness.sendExpectingFailure(voter.wallet, [
      await getSignConstitution(dao, voter, CONSTITUTION_V2),
    ]);
    expect(logs).toContain("Error Code: ConstitutionHashMismatch");
  });

  it("does not accept another wallet's signature", async () => {
    const dao = await createDao(createHarness());
    const proposer = await createVoter(dao);
    const proposal = await createProposal(dao, proposer);
    const signedVoter = await createVoter(dao);
    const unsignedVoter = await createVoter(dao, {
      stakeAmount: effect(100_000),
      signConstitution: false,
    });

    const update = await getWeightUpdate(dao, unsignedVoter, proposal);
    const borrowedSignature = await getConstitutionSignatureAddress(
      dao,
      signedVoter,
    );
    const ownSignature = await getConstitutionSignatureAddress(dao, unsignedVoter);
    const logs = await dao.harness.sendExpectingFailure(unsignedVoter.wallet, [
      {
        ...update,
        accounts: update.accounts.map((accountMeta) =>
          accountMeta.address === ownSignature
            ? { ...accountMeta, address: borrowedSignature }
            : accountMeta,
        ),
      },
    ]);
    expect(logs).toContain("Error Code: ConstitutionNotSigned");
  });

  it("makes every wallet sign again after the DAO changes the constitution by proposal", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const voter = await createVoter(dao, { stakeAmount: effect(2_000_000) });

    // After the hand-over the deployer can no longer change the registrar.
    const newConfig = toRegistrarConfig({
      ...dao.config,
      constitutionHash: CONSTITUTION_V2,
    });
    const deployerLogs = await harness.sendExpectingFailure(dao.deployer, [
      getConfigureRegistrarInstruction(
        {
          registrar: dao.deployment.registrar,
          realm: dao.deployment.realm,
          proposalFeeDestination: dao.deployment.treasuryTokenAccount,
          realmAuthority: dao.deployer,
          config: newConfig,
        },
        { programAddress: harness.programs.stakeVoterProgram },
      ),
    ]);
    expect(deployerLogs).toContain("Error Code: InvalidRealmAuthority");

    // The DAO can, with a proposal that the governance signs.
    const proposal = await createProposal(dao, voter, {
      name: "Adopt constitution version 2",
      actionInstructions: [
        getConfigureRegistrarInstruction(
          {
            registrar: dao.deployment.registrar,
            realm: dao.deployment.realm,
            proposalFeeDestination: dao.deployment.treasuryTokenAccount,
            // The governance program signs for the governance when the action executes.
            realmAuthority: createNoopSigner(dao.deployment.governance),
            config: newConfig,
          },
          { programAddress: harness.programs.stakeVoterProgram },
        ),
      ],
    });
    await castVote(dao, voter, proposal, YES);
    passVotingWindow(dao);
    await harness.send(voter.wallet, [await getFinalize(dao, proposal)]);
    harness.advanceTime(HOLD_UP_TIME + 1);
    await harness.send(voter.wallet, [getExecute(dao, proposal)]);

    const registrar = getRegistrarDecoder().decode(
      harness.requireAccountData(dao.deployment.registrar),
    );
    expect(Uint8Array.from(registrar.config.constitutionHash)).toEqual(
      CONSTITUTION_V2,
    );

    // The old signature no longer counts, for votes or for proposals.
    const nextProposer = await createVoter(dao, { signConstitution: false });
    await harness.send(nextProposer.wallet, [
      await getSignConstitution(dao, nextProposer, CONSTITUTION_V2),
    ]);
    const nextProposal = await createProposal(dao, nextProposer);
    const outdatedLogs = await harness.sendExpectingFailure(
      voter.wallet,
      await getCastVote(dao, voter, nextProposal, YES),
    );
    expect(outdatedLogs).toContain("Error Code: ConstitutionOutdated");

    // The old hash cannot be signed any more, and signing the new one works.
    const oldHashLogs = await harness.sendExpectingFailure(voter.wallet, [
      await getSignConstitution(dao, voter, CONSTITUTION_V1),
    ]);
    expect(oldHashLogs).toContain("Error Code: ConstitutionHashMismatch");
    await harness.send(voter.wallet, [
      await getSignConstitution(dao, voter, CONSTITUTION_V2),
    ]);
    await castVote(dao, voter, nextProposal, YES);
  });
});

describe("proposal fee", () => {
  it("lets a wallet with no stake create a proposal for the fee alone", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const proposer = await createVoter(dao, { liquidAmount: effect(1500) });
    const treasuryBefore = harness.getTokenBalance(
      dao.deployment.treasuryTokenAccount,
    );

    const proposal = await createProposal(dao, proposer, { signOff: false });

    // The fee went from the proposer to the treasury.
    expect(harness.getTokenBalance(proposer.tokenAccount)).toBe(
      effect(1500) - PROPOSAL_FEE,
    );
    expect(harness.getTokenBalance(dao.deployment.treasuryTokenAccount)).toBe(
      treasuryBefore + PROPOSAL_FEE,
    );

    const created = readProposal(dao, proposal);
    expect(created.state).toBe(governanceClient.ProposalState.Draft);
    expect(created.tokenOwnerRecord).toBe(proposal.proposalOwnerRecord);

    // The record was used once and is expired again.
    const record = await readVoterWeightRecord(dao, proposer);
    expect(record.voterWeight).toBe(0n);
    expect(record.voterWeightExpiry).toEqual({ __option: "Some", value: 0n });

    // The SOL deposit is switched off, so no deposit was taken.
    expect(
      harness.getAccountData(await getProposalDepositAddress(dao, proposal)),
    ).toBeNull();
  });

  it("takes no SOL deposit however many proposals are open", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const proposer = await createVoter(dao, { liquidAmount: effect(5000) });

    for (let proposalCount = 0; proposalCount < 3; proposalCount++) {
      const proposal = await createProposal(dao, proposer, { signOff: false });
      expect(
        harness.getAccountData(await getProposalDepositAddress(dao, proposal)),
      ).toBeNull();
    }
    expect(readGovernance(dao).activeProposalCount).toBe(3n);
  });

  describe("SOL deposit, when the DAO switches it on", () => {
    it("holds 0.1 SOL for the first open proposal", async () => {
      const harness = createHarness();
      const dao = await createDao(harness, WITH_SOL_DEPOSIT);
      const proposer = await createVoter(dao);

      const proposal = await createProposal(dao, proposer, { signOff: false });

      const depositLamports = harness.getLamports(
        await getProposalDepositAddress(dao, proposal),
      );
      expect(depositLamports).toBeGreaterThanOrEqual(
        DEPOSIT_PER_OPEN_PROPOSAL_LAMPORTS,
      );
      expect(depositLamports).toBeLessThan(
        DEPOSIT_PER_OPEN_PROPOSAL_LAMPORTS + 2_000_000n,
      );
    });

    it("raises the deposit by 0.1 SOL for every proposal that is already open", async () => {
      const harness = createHarness();
      const dao = await createDao(harness, WITH_SOL_DEPOSIT);
      const proposer = await createVoter(dao);

      const firstProposal = await createProposal(dao, proposer, { signOff: false });
      const secondProposal = await createProposal(dao, proposer, { signOff: false });
      const thirdProposal = await createProposal(dao, proposer, { signOff: false });

      const depositOf = async (proposal: typeof firstProposal) =>
        harness.getLamports(await getProposalDepositAddress(dao, proposal));
      const firstDeposit = await depositOf(firstProposal);
      expect((await depositOf(secondProposal)) - firstDeposit).toBe(
        DEPOSIT_PER_OPEN_PROPOSAL_LAMPORTS,
      );
      expect((await depositOf(thirdProposal)) - firstDeposit).toBe(
        2n * DEPOSIT_PER_OPEN_PROPOSAL_LAMPORTS,
      );
    });

    it("returns the deposit to the proposer once the vote is decided", async () => {
      const harness = createHarness();
      const dao = await createDao(harness, WITH_SOL_DEPOSIT);
      const proposer = await createVoter(dao);
      const proposal = await createProposal(dao, proposer);
      const bystander = await harness.createWallet();
      const getRefund = () =>
        getRefundDepositInstruction({
          dao: dao.addresses,
          proposal: proposal.proposal,
          depositPayer: proposer.wallet.address,
        });

      // Not while the vote is open.
      expect(
        await harness.sendExpectingFailure(bystander, [await getRefund()]),
      ).toContain("Cannot refund ProposalDeposit");

      passVotingWindow(dao);
      await harness.send(bystander, [await getFinalize(dao, proposal)]);
      expect(readProposal(dao, proposal).state).toBe(
        governanceClient.ProposalState.Defeated,
      );

      // Anyone can send it back, and it goes to the wallet that paid.
      const proposerSolBefore = harness.getLamports(proposer.wallet.address);
      const depositLamports = harness.getLamports(
        await getProposalDepositAddress(dao, proposal),
      );
      await harness.send(bystander, [await getRefund()]);
      expect(harness.getLamports(proposer.wallet.address)).toBe(
        proposerSolBefore + depositLamports,
      );
    });
  });

  it("returns the fee when the proposal is not created", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const proposer = await createVoter(dao);

    // Reusing the seed of an existing proposal makes CreateProposal fail.
    const proposalSeed = (await generateKeyPairSigner()).address;
    const first = await getCreateProposal(dao, proposer, "First", proposalSeed);
    await harness.send(proposer.wallet, first.instructions);
    const balanceAfterFirst = harness.getTokenBalance(proposer.tokenAccount);
    const treasuryAfterFirst = harness.getTokenBalance(
      dao.deployment.treasuryTokenAccount,
    );

    const second = await getCreateProposal(dao, proposer, "Second", proposalSeed);
    const logs = await harness.sendExpectingFailure(
      proposer.wallet,
      second.instructions,
    );

    expect(logs).toContain("already exists");
    expect(harness.getTokenBalance(proposer.tokenAccount)).toBe(balanceAfterFirst);
    expect(harness.getTokenBalance(dao.deployment.treasuryTokenAccount)).toBe(
      treasuryAfterFirst,
    );
  });

  it("does not let two proposals share one fee", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const proposer = await createVoter(dao);

    const first = await getCreateProposal(dao, proposer, "First");
    const second = await getCreateProposal(dao, proposer, "Second");
    const [begin, createFirst, end] = first.instructions;
    const createSecond = second.instructions[1];

    // Two CreateProposal instructions between begin and end.
    const wrappedTwice = await harness.sendExpectingFailure(proposer.wallet, [
      begin,
      createFirst,
      createSecond,
      end,
    ]);
    expect(wrappedTwice).toContain(
      "Error Code: MissingEndCreateProposalInstruction",
    );

    // A second CreateProposal after end, in the same transaction.
    const afterEnd = await harness.sendExpectingFailure(proposer.wallet, [
      begin,
      createFirst,
      end,
      createSecond,
    ]);
    expect(afterEnd).toContain("VoterWeightRecord expired");

    // A second CreateProposal in its own transaction, in the same slot.
    const slotBefore = harness.svm.getClock().slot;
    await harness.send(proposer.wallet, [begin, createFirst, end]);
    const sameSlot = await harness.sendExpectingFailure(proposer.wallet, [
      createSecond,
    ]);
    expect(harness.svm.getClock().slot).toBe(slotBefore);
    expect(sameSlot).toContain("VoterWeightRecord expired");

    expect(harness.getTokenBalance(proposer.tokenAccount)).toBe(
      effect(5000) - PROPOSAL_FEE,
    );
    expect(harness.getAccountData(second.proposal)).toBeNull();
  });

  it("only charges when the three instructions come in order", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const proposer = await createVoter(dao);
    const otherVoter = await createVoter(dao);
    const { instructions } = await getCreateProposal(dao, proposer);
    const [begin, createProposalInstruction, end] = instructions;
    const balanceBefore = harness.getTokenBalance(proposer.tokenAccount);

    // begin with nothing after it.
    expect(
      await harness.sendExpectingFailure(proposer.wallet, [begin]),
    ).toContain("Error Code: MissingCreateProposalInstruction");

    // begin and end without CreateProposal between them.
    expect(
      await harness.sendExpectingFailure(proposer.wallet, [begin, end]),
    ).toContain("Error Code: MissingCreateProposalInstruction");

    // No end after CreateProposal.
    expect(
      await harness.sendExpectingFailure(proposer.wallet, [
        begin,
        createProposalInstruction,
      ]),
    ).toContain("Error Code: MissingEndCreateProposalInstruction");

    // CreateProposal for another wallet's record.
    const other = await getCreateProposal(dao, otherVoter);
    expect(
      await harness.sendExpectingFailure(proposer.wallet, [
        begin,
        other.instructions[1],
        end,
      ]),
    ).toContain("Error Code: MissingCreateProposalInstruction");

    // end that expires another wallet's record.
    expect(
      await harness.sendExpectingFailure(proposer.wallet, [
        begin,
        createProposalInstruction,
        other.instructions[2],
      ]),
    ).toContain("Error Code: MissingEndCreateProposalInstruction");

    expect(harness.getTokenBalance(proposer.tokenAccount)).toBe(balanceBefore);
  });

  it("does not make a record for proposal creation through the vote update", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const proposer = await createVoter(dao);
    const proposal = await createProposal(dao, proposer, { signOff: false });
    const update = await getWeightUpdate(dao, proposer, proposal);

    for (const action of [
      VoterWeightAction.CreateProposal,
      VoterWeightAction.CreateGovernance,
      VoterWeightAction.SignOffProposal,
    ]) {
      const logs = await harness.sendExpectingFailure(proposer.wallet, [
        getUpdateVoterWeightRecordInstruction(
          {
            registrar: update.accounts[0].address,
            voterWeightRecord: update.accounts[1].address,
            constitutionSignature: update.accounts[2].address,
            proposal: update.accounts[3].address,
            governance: update.accounts[4].address,
            action,
            actionTarget: dao.deployment.governance,
          },
          { programAddress: harness.programs.stakeVoterProgram },
        ),
      ]);
      expect(logs).toContain("Error Code: UnsupportedAction");
    }
  });

  it("fails when the fee payer does not hold the fee", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const poorProposer = await createVoter(dao, { liquidAmount: effect(999) });

    const { instructions, proposal } = await getCreateProposal(dao, poorProposer);
    const logs = await harness.sendExpectingFailure(
      poorProposer.wallet,
      instructions,
    );

    expect(logs).toContain("insufficient funds");
    expect(harness.getAccountData(proposal)).toBeNull();
    expect(harness.getTokenBalance(poorProposer.tokenAccount)).toBe(effect(999));
  });

  it("lets another signer pay the fee for the proposer", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const proposer = await createVoter(dao, { liquidAmount: 0n });
    const sponsor = await createVoter(dao, { activate: false, signConstitution: false });

    const { instructions, proposal } = await getCreateProposalInstructions({
      dao: dao.addresses,
      governance: dao.deployment.governance,
      proposer: proposer.wallet,
      stakeAccounts: [],
      feePayer: sponsor.wallet,
      feePayerTokenAccount: sponsor.tokenAccount,
      proposalFeeDestination: dao.deployment.treasuryTokenAccount,
      payer: proposer.wallet,
      proposalSeed: (await generateKeyPairSigner()).address,
      name: "Sponsored proposal",
      descriptionLink: "https://example.com/sponsored",
    });
    await harness.send(proposer.wallet, instructions);

    expect(harness.getTokenBalance(sponsor.tokenAccount)).toBe(
      effect(5000) - PROPOSAL_FEE,
    );
    expect(
      governanceClient
        .getProposalV2Decoder()
        .decode(harness.requireAccountData(proposal)).tokenOwnerRecord,
    ).toBe(
      await deriveTokenOwnerRecord({
        ...dao.addresses,
        governingTokenOwner: proposer.wallet.address,
      }),
    );
  });

  it("charges nothing when the fee is set to zero", async () => {
    const harness = createHarness();
    const dao = await createDao(harness, { proposalFeeAmount: 0n });
    const proposer = await createVoter(dao, { liquidAmount: 0n });

    const proposal = await createProposal(dao, proposer, { signOff: false });
    expect(readProposal(dao, proposal).state).toBe(
      governanceClient.ProposalState.Draft,
    );
  });
});
