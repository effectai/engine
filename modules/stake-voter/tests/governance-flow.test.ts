import { type Address } from "@solana/kit";
import { getTransferInstruction } from "@solana-program/token";
import { describe, expect, it } from "vitest";

import {
  deriveProposal,
  deriveProposalDeposit,
  deriveRealmConfig,
  deriveTokenOwnerRecord,
  getRefundDepositInstruction,
  getStakeVotingWeight,
  governance as governanceClient,
  VoterWeightAction,
} from "../clients/js/index.js";
import {
  castVote,
  createDao,
  createProposal,
  createVoter,
  type Dao,
  effect,
  getCastVote,
  getCouncilVeto,
  getExecute,
  getFinalize,
  getProposalDepositAddress,
  getTreasuryTransfer,
  getWeightUpdate,
  HOLD_UP_TIME,
  MIN_STAKE_TO_VOTE,
  NO,
  passVotingWindow,
  type Proposal,
  readProposal,
  readVoteRecord,
  UNSTAKE_DELAY,
  type Voter,
  VOTING_BASE_TIME,
  WITH_SOL_DEPOSIT,
  YES,
} from "./fixtures.js";
import { createHarness, SECONDS_PER_DAY } from "./harness.js";

const { ProposalState } = governanceClient;

/** A proposal that pays 50,000 EFFECT from the treasury to a recipient. */
const createTreasuryProposal = async (dao: Dao, proposer: Voter) => {
  const { harness } = dao;
  await harness.mintTokens(
    dao.effectMint,
    dao.effectMintAuthority,
    dao.deployment.nativeTreasury,
    effect(1_000_000),
  );
  const recipient = await harness.createWallet();
  const recipientTokenAccount = await harness.mintTokens(
    dao.effectMint,
    dao.effectMintAuthority,
    recipient.address,
    0n,
  );
  const proposal = await createProposal(dao, proposer, {
    name: "Pay 50,000 EFFECT to a recipient",
    actionInstructions: [
      getTreasuryTransfer(dao, recipientTokenAccount, effect(50_000)),
    ],
  });
  return { proposal, recipientTokenAccount };
};

const yesWeight = (dao: Dao, proposal: Proposal) =>
  readProposal(dao, proposal).options[0].voteWeight;
const noWeight = (dao: Dao, proposal: Proposal) => {
  const denyVoteWeight = readProposal(dao, proposal).denyVoteWeight;
  return denyVoteWeight.__option === "Some" ? denyVoteWeight.value : 0n;
};

describe("proposal lifecycle against the real governance program", () => {
  it("creates, votes, finalizes, waits out the hold-up and executes", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    // Test settings: Yes needs 10% of 10,000,000, so 1,000,000.
    const yesVoter = await createVoter(dao, { stakeAmount: effect(1_200_000) });
    const noVoter = await createVoter(dao, { stakeAmount: effect(300_000) });
    const lateVoter = await createVoter(dao, { stakeAmount: effect(100_000) });
    const stakedAt = harness.now();
    const { proposal, recipientTokenAccount } = await createTreasuryProposal(
      dao,
      yesVoter,
    );
    const treasuryBefore = harness.getTokenBalance(
      dao.deployment.treasuryTokenAccount,
    );
    expect(readProposal(dao, proposal).state).toBe(ProposalState.Voting);

    await castVote(dao, yesVoter, proposal, YES);
    await castVote(dao, noVoter, proposal, NO);
    expect(yesWeight(dao, proposal)).toBe(effect(1_200_000));
    expect(noWeight(dao, proposal)).toBe(effect(300_000));

    // The vote record keeps the weight the plugin measured.
    const voteRecord = await readVoteRecord(dao, yesVoter, proposal);
    expect(voteRecord?.voterWeight).toBe(effect(1_200_000));

    // Tipping is off, so reaching the threshold does not end the vote early.
    expect(readProposal(dao, proposal).state).toBe(ProposalState.Voting);
    expect(
      await harness.sendExpectingFailure(yesVoter.wallet, [
        await getFinalize(dao, proposal),
      ]),
    ).toContain("Voting still in progress");

    // Yes and No stay open to the last second of voting time.
    harness.advanceTime(VOTING_BASE_TIME - 60);
    await castVote(dao, lateVoter, proposal, NO);
    // The late voter's stake aged almost five days while the vote ran, so it
    // weighs a little more than its 100,000 EFFECT. The client formula gives
    // the same number as the plugin.
    const lateVoterWeight = getStakeVotingWeight({
      stakeAmount: effect(100_000),
      stakeStartTime: stakedAt,
      settings: dao.config,
      currentUnixTimestamp: harness.now(),
    });
    expect(lateVoterWeight).toBeGreaterThan(effect(100_499));
    expect(noWeight(dao, proposal)).toBe(effect(300_000) + lateVoterWeight);

    // After voting time nobody can vote, and anyone can finalize.
    harness.advanceTime(61);
    const latecomer = await createVoter(dao, { stakeAmount: effect(100_000) });
    expect(
      await harness.sendExpectingFailure(
        latecomer.wallet,
        await getCastVote(dao, latecomer, proposal, YES),
      ),
    ).toContain("Proposal voting time expired");
    const bystander = await harness.createWallet();
    await harness.send(bystander, [await getFinalize(dao, proposal)]);
    expect(readProposal(dao, proposal).state).toBe(ProposalState.Succeeded);

    // Nothing executes during the hold-up.
    expect(
      await harness.sendExpectingFailure(bystander, [getExecute(dao, proposal)]),
    ).toContain("Can't execute transaction within its hold up time");

    harness.advanceTime(HOLD_UP_TIME);
    await harness.send(bystander, [getExecute(dao, proposal)]);
    expect(harness.getTokenBalance(recipientTokenAccount)).toBe(effect(50_000));
    expect(harness.getTokenBalance(dao.deployment.treasuryTokenAccount)).toBe(
      treasuryBefore - effect(50_000),
    );
    expect(readProposal(dao, proposal).state).toBe(ProposalState.Completed);

    // The action cannot run twice.
    await harness.sendExpectingFailure(bystander, [getExecute(dao, proposal)]);
    expect(harness.getTokenBalance(recipientTokenAccount)).toBe(effect(50_000));

    // The SOL deposit is switched off, so no deposit was taken.
    expect(
      harness.getAccountData(await getProposalDepositAddress(dao, proposal)),
    ).toBeNull();
  });

  it("defeats a proposal that stays under the threshold, and executes nothing", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const smallVoter = await createVoter(dao, { stakeAmount: effect(900_000) });
    const { proposal, recipientTokenAccount } = await createTreasuryProposal(
      dao,
      smallVoter,
    );

    await castVote(dao, smallVoter, proposal, YES);
    passVotingWindow(dao);
    await harness.send(smallVoter.wallet, [await getFinalize(dao, proposal)]);
    expect(readProposal(dao, proposal).state).toBe(ProposalState.Defeated);

    harness.advanceTime(HOLD_UP_TIME + 1);
    expect(
      await harness.sendExpectingFailure(smallVoter.wallet, [
        getExecute(dao, proposal),
      ]),
    ).toContain("Invalid State: Can't execute transaction");
    expect(harness.getTokenBalance(recipientTokenAccount)).toBe(0n);
  });

  it("defeats a proposal where No is larger than Yes, even above the threshold", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const yesVoter = await createVoter(dao, { stakeAmount: effect(1_500_000) });
    const noVoter = await createVoter(dao, { stakeAmount: effect(1_600_000) });
    const proposal = await createProposal(dao, yesVoter);

    await castVote(dao, yesVoter, proposal, YES);
    await castVote(dao, noVoter, proposal, NO);
    passVotingWindow(dao);
    await harness.send(yesVoter.wallet, [await getFinalize(dao, proposal)]);

    expect(readProposal(dao, proposal).state).toBe(ProposalState.Defeated);
  });

  it("lets a stake that arrives after voting opened vote at 1x", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const proposer = await createVoter(dao);
    const proposal = await createProposal(dao, proposer);

    harness.advanceTime(2 * SECONDS_PER_DAY);
    const lateStaker = await createVoter(dao, { stakeAmount: effect(250_000) });
    await castVote(dao, lateStaker, proposal, YES);

    // Governance has no snapshot. This is accepted, and the vote counts 1x.
    expect(yesWeight(dao, proposal)).toBe(effect(250_000));
  });
});

describe("council veto", () => {
  it("vetoes a passing proposal once enough council members vote, and blocks execution", async () => {
    const harness = createHarness();
    const dao = await createDao(harness, WITH_SOL_DEPOSIT);
    const whale = await createVoter(dao, { stakeAmount: effect(5_000_000) });
    const { proposal, recipientTokenAccount } = await createTreasuryProposal(
      dao,
      whale,
    );
    await castVote(dao, whale, proposal, YES);
    const [firstMember, secondMember] = dao.councilMembers;

    // Test settings: 3 members and a 60% threshold, so one veto is not enough.
    await harness.send(firstMember, [
      await getCouncilVeto(dao, firstMember, proposal),
    ]);
    expect(readProposal(dao, proposal).state).toBe(ProposalState.Voting);
    expect(readProposal(dao, proposal).vetoVoteWeight).toBe(1n);

    // A veto is possible to the last second of voting.
    harness.advanceTime(VOTING_BASE_TIME - 60);
    await harness.send(secondMember, [
      await getCouncilVeto(dao, secondMember, proposal),
    ]);
    expect(readProposal(dao, proposal).state).toBe(ProposalState.Vetoed);

    // Vetoed is final. No finalize, no execution, and the deposit is refundable.
    passVotingWindow(dao);
    await harness.sendExpectingFailure(whale.wallet, [
      await getFinalize(dao, proposal),
    ]);
    harness.advanceTime(HOLD_UP_TIME + 1);
    expect(
      await harness.sendExpectingFailure(whale.wallet, [getExecute(dao, proposal)]),
    ).toContain("Invalid State: Can't execute transaction");
    expect(harness.getTokenBalance(recipientTokenAccount)).toBe(0n);
    await harness.send(whale.wallet, [
      await getRefundDepositInstruction({
        dao: dao.addresses,
        proposal: proposal.proposal,
        depositPayer: whale.wallet.address,
      }),
    ]);
  });

  it("cannot veto once the proposal has passed", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const whale = await createVoter(dao, { stakeAmount: effect(5_000_000) });
    const proposal = await createProposal(dao, whale);
    await castVote(dao, whale, proposal, YES);
    passVotingWindow(dao);
    await harness.send(whale.wallet, [await getFinalize(dao, proposal)]);

    // During the hold-up nothing can stop a passed proposal.
    const [firstMember] = dao.councilMembers;
    expect(
      await harness.sendExpectingFailure(firstMember, [
        await getCouncilVeto(dao, firstMember, proposal),
      ]),
    ).toContain("Invalid State: Can't vote");
  });

  it("does not let a wallet without council tokens veto", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const proposer = await createVoter(dao);
    const proposal = await createProposal(dao, proposer);
    const outsider = await harness.createWallet();

    await harness.sendExpectingFailure(outsider, [
      await getCouncilVeto(dao, outsider, proposal),
    ]);
    expect(readProposal(dao, proposal).vetoVoteWeight).toBe(0n);
  });

  it("gives the council no way to create or approve proposals", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const proposer = await createVoter(dao);
    const proposal = await createProposal(dao, proposer);
    const [councilMember] = dao.councilMembers;
    const { governanceProgram, realm } = dao.addresses;
    const councilMint = dao.deployment.councilMint;
    const councilRecord = await deriveTokenOwnerRecord({
      governanceProgram,
      realm,
      governingTokenMint: councilMint,
      governingTokenOwner: councilMember.address,
    });
    const realmConfig = await deriveRealmConfig(dao.addresses);

    const getCouncilCreateProposal = async (proposalMint: Address) => {
      const proposalSeed = (await harness.createWallet()).address;
      const newProposal = await deriveProposal({
        governanceProgram,
        governance: dao.deployment.governance,
        governingTokenMint: proposalMint,
        proposalSeed,
      });
      return governanceClient.getCreateProposalInstruction(
        {
          realmAccount: realm,
          proposalAccount: newProposal,
          governanceAccount: dao.deployment.governance,
          tokenOwnerRecord: councilRecord,
          governingTokenMint: proposalMint,
          governanceAuthority: councilMember,
          payer: councilMember,
          realmConfig,
          proposalDepositAccount: await deriveProposalDeposit({
            governanceProgram,
            proposal: newProposal,
            depositPayer: councilMember.address,
          }),
          name: "Council proposal",
          descriptionLink: "",
          voteType: { __kind: "SingleChoice" },
          options: ["Yes"],
          useDenyOption: true,
          proposalSeed,
        },
        { programAddress: governanceProgram },
      );
    };

    // A proposal the council would vote on by itself.
    expect(
      await harness.sendExpectingFailure(councilMember, [
        await getCouncilCreateProposal(councilMint),
      ]),
    ).toContain("GoverningTokenMint not allowed to vote");

    // A community proposal created with a council record, which would skip
    // the plugin, the fee and the constitution.
    expect(
      await harness.sendExpectingFailure(councilMember, [
        await getCouncilCreateProposal(dao.effectMint),
      ]),
    ).toContain("Voter weight threshold disabled");

    // A Yes vote with a council token.
    await harness.sendExpectingFailure(councilMember, [
      governanceClient.getCastVoteInstruction(
        {
          realmAccount: realm,
          governanceAccount: dao.deployment.governance,
          proposalAccount: proposal.proposal,
          proposalTokenOwnerRecord: proposal.proposalOwnerRecord,
          voterTokenOwnerRecord: councilRecord,
          governanceAuthority: councilMember,
          proposalVoteRecord: (await harness.createWallet()).address,
          governingTokenMint: councilMint,
          payer: councilMember,
          realmConfigAccount: realmConfig,
          vote: YES,
        },
        { programAddress: governanceProgram },
      ),
    ]);
    expect(yesWeight(dao, proposal)).toBe(0n);
  });
});

describe("records the governance program must reject", () => {
  const createDaoWithVoterAndProposals = async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const proposer = await createVoter(dao, { liquidAmount: effect(10_000) });
    const voter = await createVoter(dao, { stakeAmount: effect(100_000) });
    const proposal = await createProposal(dao, proposer);
    return { harness, dao, proposer, voter, proposal };
  };

  it("rejects a record from an earlier slot", async () => {
    const { harness, dao, voter, proposal } = await createDaoWithVoterAndProposals();
    const [update, castVoteInstruction] = await getCastVote(dao, voter, proposal, YES);

    await harness.send(voter.wallet, [update]);
    harness.nextSlot();

    expect(
      await harness.sendExpectingFailure(voter.wallet, [castVoteInstruction]),
    ).toContain("VoterWeightRecord expired");
    expect(yesWeight(dao, proposal)).toBe(0n);
  });

  it("rejects a record made for another action", async () => {
    const { harness, dao, voter, proposal } = await createDaoWithVoterAndProposals();
    const [, castVoteInstruction] = await getCastVote(dao, voter, proposal, YES);
    const commentUpdate = await getWeightUpdate(
      dao,
      voter,
      proposal,
      voter.stakeAccounts,
      VoterWeightAction.CommentProposal,
    );

    expect(
      await harness.sendExpectingFailure(voter.wallet, [
        commentUpdate,
        castVoteInstruction,
      ]),
    ).toContain("VoterWeightRecord invalid action");
  });

  it("rejects a record made for another proposal", async () => {
    const { harness, dao, proposer, voter, proposal } =
      await createDaoWithVoterAndProposals();
    const otherProposal = await createProposal(dao, proposer);
    const [updateForOtherProposal] = await getCastVote(dao, voter, otherProposal, YES);
    const [, castVoteInstruction] = await getCastVote(dao, voter, proposal, YES);

    expect(
      await harness.sendExpectingFailure(voter.wallet, [
        updateForOtherProposal,
        castVoteInstruction,
      ]),
    ).toContain("VoterWeightRecord invalid action target");
  });

  it("rejects a vote that uses another wallet's record", async () => {
    const { harness, dao, voter, proposal } = await createDaoWithVoterAndProposals();
    const whale = await createVoter(dao, { stakeAmount: effect(5_000_000) });
    const [whaleUpdate, whaleCastVote] = await getCastVote(dao, whale, proposal, YES);
    const [, voterCastVote] = await getCastVote(dao, voter, proposal, YES);

    // The voter refreshes the whale's record, which anyone may do, and then
    // tries to vote with it.
    const whaleRecord = whaleCastVote.accounts[11].address;
    const logs = await harness.sendExpectingFailure(voter.wallet, [
      whaleUpdate,
      {
        ...voterCastVote,
        accounts: voterCastVote.accounts.map((accountMeta, accountIndex) =>
          accountIndex === 11 ? { ...accountMeta, address: whaleRecord } : accountMeta,
        ),
      },
    ]);

    expect(logs).toContain("Invalid VoterWeightRecord for TokenOwner");
    expect(yesWeight(dao, proposal)).toBe(0n);
  });

  it("rejects an update whose proposal and governance do not belong together", async () => {
    const { harness, dao, voter, proposal } = await createDaoWithVoterAndProposals();
    const update = await getWeightUpdate(dao, voter, proposal);

    // The realm passed where the governance belongs.
    expect(
      await harness.sendExpectingFailure(voter.wallet, [
        {
          ...update,
          accounts: update.accounts.map((accountMeta, accountIndex) =>
            accountIndex === 4
              ? { ...accountMeta, address: dao.deployment.realm }
              : accountMeta,
          ),
        },
      ]),
    ).toContain("Error Code: InvalidGovernance");

    // The governance passed where the proposal belongs.
    expect(
      await harness.sendExpectingFailure(voter.wallet, [
        {
          ...update,
          accounts: update.accounts.map((accountMeta, accountIndex) =>
            accountIndex === 3
              ? { ...accountMeta, address: dao.deployment.governance }
              : accountMeta,
          ),
        },
      ]),
    ).toContain("Error Code: ActionTargetMismatch");
  });
});

describe("double voting", () => {
  it("cannot vote, unstake, restake from another wallet and vote again while the 7 day delay holds", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const proposer = await createVoter(dao);
    const firstWallet = await createVoter(dao, {
      stakeAmount: effect(1_000_000),
      liquidAmount: 0n,
    });
    const secondWallet = await createVoter(dao, { liquidAmount: 0n });
    const proposal = await createProposal(dao, proposer);
    const votingOpenedAt = harness.now();

    // The first wallet votes and unstakes everything in the same minute.
    await castVote(dao, firstWallet, proposal, YES);
    const vestingAccount = await harness.unstake(
      firstWallet.wallet,
      dao.effectMint,
      firstWallet.stakeAccounts[0],
      effect(1_000_000),
    );
    const claim = await harness.getClaimVestingInstruction(
      firstWallet.wallet,
      dao.effectMint,
      vestingAccount,
    );

    // The vote still counts. That is by decision: there is no vote lock.
    expect(yesWeight(dao, proposal)).toBe(effect(1_000_000));
    // The stake is empty, so the same wallet has no weight left to add.
    expect(harness.getTokenBalance(firstWallet.tokenAccount)).toBe(0n);

    // The tokens are locked for the whole voting time.
    expect(
      await harness.sendExpectingFailure(firstWallet.wallet, [claim]),
    ).toContain("Error Code: NotStarted");
    harness.setTime(
      votingOpenedAt + BigInt(VOTING_BASE_TIME),
    );
    expect(
      await harness.sendExpectingFailure(firstWallet.wallet, [claim]),
    ).toContain("Error Code: NotStarted");
    expect(harness.getTokenBalance(firstWallet.tokenAccount)).toBe(0n);

    // After 7 days the first tokens come out, a day's worth of a 30 day release.
    harness.setTime(votingOpenedAt + BigInt(UNSTAKE_DELAY + SECONDS_PER_DAY));
    await harness.send(firstWallet.wallet, [claim]);
    const releasedAmount = harness.getTokenBalance(firstWallet.tokenAccount);
    expect(releasedAmount).toBeGreaterThan(effect(33_000));
    expect(releasedAmount).toBeLessThan(effect(34_000));

    // They move to the second wallet, which stakes them and tries to vote.
    await harness.send(firstWallet.wallet, [
      getTransferInstruction({
        source: firstWallet.tokenAccount,
        destination: secondWallet.tokenAccount,
        authority: firstWallet.wallet,
        amount: releasedAmount,
      }),
    ]);
    secondWallet.stakeAccounts.push(
      await harness.stake(secondWallet.wallet, dao.effectMint, releasedAmount),
    );
    expect(
      await harness.sendExpectingFailure(
        secondWallet.wallet,
        await getCastVote(dao, secondWallet, proposal, YES),
      ),
    ).toContain("Proposal voting time expired");

    // The tally never moved.
    expect(yesWeight(dao, proposal)).toBe(effect(1_000_000));
  });

  it("can double vote when the staking program is built without the unstake delay", async () => {
    // The control for the test above. The default staking build has a zero
    // delay, so this is what the 7 day delay prevents. A test DAO on a default
    // build proves nothing about this attack.
    const harness = createHarness(undefined, { stakingWithoutUnstakeDelay: true });
    const dao = await createDao(harness);
    const proposer = await createVoter(dao);
    const firstWallet = await createVoter(dao, {
      stakeAmount: effect(1_000_000),
      liquidAmount: 0n,
    });
    const secondWallet = await createVoter(dao, { liquidAmount: 0n });
    const proposal = await createProposal(dao, proposer);

    await castVote(dao, firstWallet, proposal, YES);
    const vestingAccount = await harness.unstake(
      firstWallet.wallet,
      dao.effectMint,
      firstWallet.stakeAccounts[0],
      effect(1_000_000),
    );

    // Three days later, still inside voting time, 10% has been released.
    harness.advanceTime(3 * SECONDS_PER_DAY);
    await harness.send(firstWallet.wallet, [
      await harness.getClaimVestingInstruction(
        firstWallet.wallet,
        dao.effectMint,
        vestingAccount,
      ),
    ]);
    const releasedAmount = harness.getTokenBalance(firstWallet.tokenAccount);
    expect(releasedAmount).toBeGreaterThan(effect(99_000));
    await harness.send(firstWallet.wallet, [
      getTransferInstruction({
        source: firstWallet.tokenAccount,
        destination: secondWallet.tokenAccount,
        authority: firstWallet.wallet,
        amount: releasedAmount,
      }),
    ]);
    secondWallet.stakeAccounts.push(
      await harness.stake(secondWallet.wallet, dao.effectMint, releasedAmount),
    );
    await castVote(dao, secondWallet, proposal, YES);

    // The same tokens are now counted twice.
    expect(yesWeight(dao, proposal)).toBe(effect(1_000_000) + releasedAmount);
  });

  it("refuses votes when voting time is not below the unstake delay", async () => {
    const harness = createHarness();
    // 7 days of voting is exactly the 7 day delay.
    const dao = await createDao(harness, {
      votingBaseTimeSeconds: 7 * SECONDS_PER_DAY,
    });
    const voter = await createVoter(dao, { stakeAmount: effect(1_000_000) });
    const proposal = await createProposal(dao, voter);

    expect(
      await harness.sendExpectingFailure(
        voter.wallet,
        await getCastVote(dao, voter, proposal, YES),
      ),
    ).toContain("Error Code: VotingTimeNotBelowUnstakeDelay");
    expect(yesWeight(dao, proposal)).toBe(0n);
  });

  it("refuses votes when the registrar's unstake delay is shorter than the voting window", async () => {
    const harness = createHarness();
    const dao = await createDao(harness, {
      unstakeDelaySeconds: BigInt(VOTING_BASE_TIME),
    });
    const voter = await createVoter(dao, { stakeAmount: effect(1_000_000) });
    const proposal = await createProposal(dao, voter);

    expect(
      await harness.sendExpectingFailure(
        voter.wallet,
        await getCastVote(dao, voter, proposal, YES),
      ),
    ).toContain("Error Code: VotingTimeNotBelowUnstakeDelay");
  });
});

describe("minimum stake to vote", () => {
  const createDaoWithOpenProposal = async (settings = {}) => {
    const harness = createHarness();
    const dao = await createDao(harness, settings);
    const author = await createVoter(dao, { stakeAmount: effect(1_500_000) });
    const proposal = await createProposal(dao, author);
    return { harness, dao, proposal };
  };

  it("refuses a vote from a wallet with less than the minimum staked", async () => {
    const { harness, dao, proposal } = await createDaoWithOpenProposal();
    const voter = await createVoter(dao, { stakeAmount: MIN_STAKE_TO_VOTE - 1n });

    for (const choice of [YES, NO]) {
      expect(
        await harness.sendExpectingFailure(
          voter.wallet,
          await getCastVote(dao, voter, proposal, choice),
        ),
      ).toContain("Error Code: StakeBelowMinimumToVote");
    }
    expect(await readVoteRecord(dao, voter, proposal)).toBeNull();
  });

  it("refuses a vote from a wallet with no stake", async () => {
    const { harness, dao, proposal } = await createDaoWithOpenProposal();
    const voter = await createVoter(dao);

    expect(
      await harness.sendExpectingFailure(
        voter.wallet,
        await getCastVote(dao, voter, proposal, YES),
      ),
    ).toContain("Error Code: StakeBelowMinimumToVote");
  });

  it("accepts a vote from a wallet with exactly the minimum staked", async () => {
    const { dao, proposal } = await createDaoWithOpenProposal();
    const voter = await createVoter(dao, { stakeAmount: MIN_STAKE_TO_VOTE });

    await castVote(dao, voter, proposal, NO);
    expect(noWeight(dao, proposal)).toBe(MIN_STAKE_TO_VOTE);
  });

  it("counts the stake before the age bonus, summed over the wallet's stakes", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const firstStake = (MIN_STAKE_TO_VOTE * 3n) / 5n;
    const voter = await createVoter(dao, { stakeAmount: firstStake });
    // After 1000 days the stake has 2x voting power, more than the minimum,
    // but the stake itself is still below it.
    harness.advanceTime(1000 * SECONDS_PER_DAY);
    const author = await createVoter(dao, { stakeAmount: effect(1_500_000) });
    const proposal = await createProposal(dao, author);
    expect(
      await harness.sendExpectingFailure(
        voter.wallet,
        await getCastVote(dao, voter, proposal, YES),
      ),
    ).toContain("Error Code: StakeBelowMinimumToVote");

    voter.stakeAccounts.push(
      await harness.stake(voter.wallet, dao.effectMint, MIN_STAKE_TO_VOTE - firstStake),
    );
    await castVote(dao, voter, proposal, NO);
    expect(noWeight(dao, proposal)).toBe(firstStake * 2n + (MIN_STAKE_TO_VOTE - firstStake));
  });

  it("lets any stake vote when the minimum is zero", async () => {
    const { dao, proposal } = await createDaoWithOpenProposal({
      minStakeToVoteAmount: 0n,
    });
    const voter = await createVoter(dao, { stakeAmount: 1n });

    await castVote(dao, voter, proposal, NO);
    expect(noWeight(dao, proposal)).toBe(1n);
  });
});
