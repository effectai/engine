import { AccountRole, generateKeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";

import { deriveStakeVault } from "../clients/js/index.js";
import {
  createDao,
  createProposal,
  createVoter,
  effect,
  getWeightUpdate,
  measureVotingWeight,
  readVoterWeightRecord,
} from "./fixtures.js";
import {
  createHarness,
  SECONDS_PER_DAY,
  TEST_AGE_FLOOR,
} from "./harness.js";

/** Offset of `amount` in a stake account, after the 8 byte discriminator. */
const STAKE_AMOUNT_OFFSET = 8;

/** A DAO with a draft proposal to point weight updates at. */
const createDaoWithProposal = async (startTime?: bigint) => {
  const harness = createHarness(startTime);
  const dao = await createDao(harness);
  const proposer = await createVoter(dao);
  const proposal = await createProposal(dao, proposer, { signOff: false });
  return { harness, dao, proposal };
};

describe("voting weight formula", () => {
  it("counts a new stake as plain stake", async () => {
    const { dao, proposal } = await createDaoWithProposal();
    const voter = await createVoter(dao, { stakeAmount: effect(100_000) });

    expect(await measureVotingWeight(dao, voter, proposal)).toBe(effect(100_000));
  });

  it("grows with stake age and stops at 2x after 1000 days", async () => {
    const { harness, dao, proposal } = await createDaoWithProposal();
    const voter = await createVoter(dao, { stakeAmount: effect(100_000) });
    const stakedAt = harness.now();

    harness.setTime(stakedAt + 200n * BigInt(SECONDS_PER_DAY));
    expect(await measureVotingWeight(dao, voter, proposal)).toBe(effect(120_000));

    harness.setTime(stakedAt + 500n * BigInt(SECONDS_PER_DAY));
    expect(await measureVotingWeight(dao, voter, proposal)).toBe(effect(150_000));

    harness.setTime(stakedAt + 1000n * BigInt(SECONDS_PER_DAY));
    expect(await measureVotingWeight(dao, voter, proposal)).toBe(effect(200_000));

    harness.setTime(stakedAt + 3000n * BigInt(SECONDS_PER_DAY));
    expect(await measureVotingWeight(dao, voter, proposal)).toBe(effect(200_000));
  });

  it("does not count stake age from before the age floor", async () => {
    // The stake starts 400 days before the floor.
    const { harness, dao, proposal } = await createDaoWithProposal(
      TEST_AGE_FLOOR - 400n * BigInt(SECONDS_PER_DAY),
    );
    const voter = await createVoter(dao, { stakeAmount: effect(100_000) });

    // On the floor date the real age is 400 days. None of it counts.
    harness.setTime(TEST_AGE_FLOOR);
    expect(await measureVotingWeight(dao, voter, proposal)).toBe(effect(100_000));

    // 200 days after the floor the real age is 600 days, which would be 1.6x.
    harness.setTime(TEST_AGE_FLOOR + 200n * BigInt(SECONDS_PER_DAY));
    expect(await measureVotingWeight(dao, voter, proposal)).toBe(effect(120_000));

    // The cap is reached 1000 days after the floor, not 1000 days after the stake.
    harness.setTime(TEST_AGE_FLOOR + 999n * BigInt(SECONDS_PER_DAY));
    expect(await measureVotingWeight(dao, voter, proposal)).toBe(effect(199_900));
    harness.setTime(TEST_AGE_FLOOR + 1000n * BigInt(SECONDS_PER_DAY));
    expect(await measureVotingWeight(dao, voter, proposal)).toBe(effect(200_000));
  });

  it("follows the staking program's diluted start time after a top-up", async () => {
    const { harness, dao, proposal } = await createDaoWithProposal();
    const voter = await createVoter(dao, {
      stakeAmount: effect(100_000),
      liquidAmount: effect(100_000),
    });

    harness.advanceTime(200 * SECONDS_PER_DAY);
    await harness.topUp(
      voter.wallet,
      dao.effectMint,
      voter.stakeAccounts[0],
      effect(100_000),
    );

    // Half the stake is 200 days old and half is new, so the stored age is
    // 100 days: 200,000 * (1 + 100 / 1000).
    expect(await measureVotingWeight(dao, voter, proposal)).toBe(effect(220_000));
  });

  it("sums all stake accounts of a wallet", async () => {
    const { harness, dao, proposal } = await createDaoWithProposal();
    const voter = await createVoter(dao, {
      stakeAmount: effect(100_000),
      liquidAmount: effect(50_000),
    });

    harness.advanceTime(200 * SECONDS_PER_DAY);
    voter.stakeAccounts.push(
      await harness.stake(voter.wallet, dao.effectMint, effect(50_000)),
    );

    // 100,000 at 1.2x plus 50,000 at 1x.
    expect(await measureVotingWeight(dao, voter, proposal)).toBe(effect(170_000));
  });

  it("sets the weight on every update and never adds to it", async () => {
    const { dao, proposal } = await createDaoWithProposal();
    const voter = await createVoter(dao, { stakeAmount: effect(100_000) });

    await measureVotingWeight(dao, voter, proposal);
    expect(await measureVotingWeight(dao, voter, proposal)).toBe(effect(100_000));

    // Leaving the stake account out gives zero, not the previous weight.
    await dao.harness.send(voter.wallet, [
      await getWeightUpdate(dao, voter, proposal, []),
    ]);
    expect((await readVoterWeightRecord(dao, voter)).voterWeight).toBe(0n);
  });

  it("binds the record to the slot, the action and the proposal", async () => {
    const { harness, dao, proposal } = await createDaoWithProposal();
    const voter = await createVoter(dao, { stakeAmount: effect(100_000) });

    await measureVotingWeight(dao, voter, proposal);
    const record = await readVoterWeightRecord(dao, voter);

    expect(record.voterWeightExpiry).toEqual({
      __option: "Some",
      value: harness.svm.getClock().slot,
    });
    expect(record.weightActionTarget).toEqual({
      __option: "Some",
      value: proposal.proposal,
    });
    expect(record.governingTokenOwner).toBe(voter.wallet.address);
  });
});

describe("stake account checks", () => {
  it("rejects a stake of a made up token", async () => {
    const { harness, dao, proposal } = await createDaoWithProposal();
    const attacker = await createVoter(dao);

    // The attacker mints their own token and stakes a huge amount of it
    // through the real staking program, which accepts any mint.
    const fakeMint = await harness.createMint(attacker.wallet);
    await harness.mintTokens(
      fakeMint,
      attacker.wallet,
      attacker.wallet.address,
      effect(1_000_000_000),
    );
    const fakeStakeAccount = await harness.stake(
      attacker.wallet,
      fakeMint,
      effect(1_000_000_000),
    );

    const logs = await harness.sendExpectingFailure(attacker.wallet, [
      await getWeightUpdate(dao, attacker, proposal, [fakeStakeAccount]),
    ]);
    expect(logs).toContain("Error Code: InvalidStakeVaultMint");
  });

  it("rejects a made up token stake paired with a real vault", async () => {
    const { harness, dao, proposal } = await createDaoWithProposal();
    const honestVoter = await createVoter(dao, { stakeAmount: effect(100_000) });
    const attacker = await createVoter(dao);

    const fakeMint = await harness.createMint(attacker.wallet);
    await harness.mintTokens(
      fakeMint,
      attacker.wallet,
      attacker.wallet.address,
      effect(1_000_000),
    );
    const fakeStakeAccount = await harness.stake(
      attacker.wallet,
      fakeMint,
      effect(1_000_000),
    );
    const honestVault = await deriveStakeVault({
      stakingProgram: harness.programs.stakingProgram,
      stakeAccount: honestVoter.stakeAccounts[0],
    });

    const update = await getWeightUpdate(dao, attacker, proposal, []);
    const logs = await harness.sendExpectingFailure(attacker.wallet, [
      {
        ...update,
        accounts: [
          ...update.accounts,
          { address: fakeStakeAccount, role: AccountRole.READONLY },
          { address: honestVault, role: AccountRole.READONLY },
        ],
      },
    ]);
    expect(logs).toContain("Error Code: InvalidStakeVault.");
  });

  it("rejects the same stake account passed twice", async () => {
    const { dao, proposal } = await createDaoWithProposal();
    const voter = await createVoter(dao, { stakeAmount: effect(100_000) });

    const logs = await dao.harness.sendExpectingFailure(voter.wallet, [
      await getWeightUpdate(dao, voter, proposal, [
        voter.stakeAccounts[0],
        voter.stakeAccounts[0],
      ]),
    ]);
    expect(logs).toContain("Error Code: DuplicateStakeAccount");
  });

  it("rejects a stake that belongs to another wallet", async () => {
    const { dao, proposal } = await createDaoWithProposal();
    const whale = await createVoter(dao, { stakeAmount: effect(1_000_000) });
    const attacker = await createVoter(dao);

    const logs = await dao.harness.sendExpectingFailure(attacker.wallet, [
      await getWeightUpdate(dao, attacker, proposal, whale.stakeAccounts),
    ]);
    expect(logs).toContain("Error Code: StakeAuthorityMismatch");
  });

  it("rejects a stake account that the staking program does not own", async () => {
    const { harness, dao, proposal } = await createDaoWithProposal();
    const voter = await createVoter(dao, { stakeAmount: effect(100_000) });

    // A byte for byte copy of a real stake account, owned by another program.
    const forgedStakeAccount = (await generateKeyPairSigner()).address;
    harness.setAccount(
      forgedStakeAccount,
      harness.programs.vestingProgram,
      harness.requireAccountData(voter.stakeAccounts[0]),
    );

    const logs = await harness.sendExpectingFailure(voter.wallet, [
      await getWeightUpdate(dao, voter, proposal, [forgedStakeAccount]),
    ]);
    expect(logs).toContain("Error Code: InvalidStakeAccountOwner");
  });

  it("rejects an account of the staking program that is not a stake account", async () => {
    const { harness, dao, proposal } = await createDaoWithProposal();
    const voter = await createVoter(dao, { stakeAmount: effect(100_000) });

    const wrongDiscriminator = harness.requireAccountData(voter.stakeAccounts[0]);
    wrongDiscriminator[0] ^= 0xff;
    const notAStakeAccount = (await generateKeyPairSigner()).address;
    harness.setAccount(
      notAStakeAccount,
      harness.programs.stakingProgram,
      wrongDiscriminator,
    );

    const logs = await harness.sendExpectingFailure(voter.wallet, [
      await getWeightUpdate(dao, voter, proposal, [notAStakeAccount]),
    ]);
    expect(logs).toContain("Error Code: InvalidStakeAccount.");
  });

  it("rejects a stake account without its vault", async () => {
    const { dao, proposal } = await createDaoWithProposal();
    const voter = await createVoter(dao, { stakeAmount: effect(100_000) });

    const update = await getWeightUpdate(dao, voter, proposal);
    const logs = await dao.harness.sendExpectingFailure(voter.wallet, [
      { ...update, accounts: update.accounts.slice(0, -1) },
    ]);
    expect(logs).toContain("Error Code: InvalidStakeAccountPairs");
  });

  it("counts the vault balance when the stake account claims more", async () => {
    const { harness, dao, proposal } = await createDaoWithProposal();
    const voter = await createVoter(dao, { stakeAmount: effect(100_000) });

    // Overwrite the amount in the stake account with a much larger number.
    // The staking program cannot produce this. The vault still holds 100,000.
    const inflatedStake = harness.requireAccountData(voter.stakeAccounts[0]);
    new DataView(inflatedStake.buffer).setBigUint64(
      STAKE_AMOUNT_OFFSET,
      effect(900_000_000),
      true,
    );
    harness.setAccount(
      voter.stakeAccounts[0],
      harness.programs.stakingProgram,
      inflatedStake,
    );

    expect(await measureVotingWeight(dao, voter, proposal)).toBe(effect(100_000));
  });
});
