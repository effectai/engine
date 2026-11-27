import { describe, expect, it } from "vitest";

import {
  getRegistrarDecoder,
  governance as governanceClient,
} from "../clients/js/index.js";
import { createDao, readGovernance } from "./fixtures.js";
import { createHarness } from "./harness.js";

describe("DAO setup", () => {
  it("creates the realm, council, governance and registrar, then hands over", async () => {
    const harness = createHarness();
    const dao = await createDao(harness);
    const { deployment, config } = dao;

    const realm = governanceClient
      .getRealmV2Decoder()
      .decode(harness.requireAccountData(deployment.realm));
    expect(realm.communityMint).toBe(dao.effectMint);
    expect(realm.name).toBe(config.realmName);
    // The DAO governance is the realm authority. The deployer no longer is.
    expect(realm.authority).toEqual({
      __option: "Some",
      value: deployment.governance,
    });
    expect(realm.config.councilMint).toEqual({
      __option: "Some",
      value: deployment.councilMint,
    });
    expect(realm.config.communityMintMaxVoterWeightSource).toEqual({
      __kind: "Absolute",
      fields: [config.maxVoterWeight],
    });

    const realmConfig = governanceClient
      .getRealmConfigAccountDecoder()
      .decode(harness.requireAccountData(deployment.realmConfig));
    expect(realmConfig.communityTokenConfig.voterWeightAddin).toEqual({
      __option: "Some",
      value: deployment.stakeVoterProgram,
    });
    expect(realmConfig.communityTokenConfig.tokenType).toBe(
      governanceClient.GoverningTokenType.Dormant,
    );
    expect(realmConfig.councilTokenConfig.tokenType).toBe(
      governanceClient.GoverningTokenType.Membership,
    );

    const governance = readGovernance(dao);
    expect(governance.config.votingBaseTime).toBe(config.votingBaseTimeSeconds);
    expect(governance.config.minCommunityWeightToCreateProposal).toBe(0n);
    expect(governance.config.communityVoteTipping).toBe(
      governanceClient.VoteTipping.Disabled,
    );
    expect(governance.config.councilVoteThreshold).toEqual({
      __kind: "Disabled",
    });
    expect(governance.config.councilVetoVoteThreshold).toEqual({
      __kind: "YesVotePercentage",
      fields: [config.councilVetoThresholdPercent],
    });

    const registrar = getRegistrarDecoder().decode(
      harness.requireAccountData(deployment.registrar),
    );
    expect(registrar.realm).toBe(deployment.realm);
    expect(registrar.governingTokenMint).toBe(dao.effectMint);
    expect(registrar.stakingProgramId).toBe(deployment.stakingProgram);
    expect(registrar.proposalFeeDestination).toBe(
      deployment.treasuryTokenAccount,
    );
    expect(registrar.config.proposalFeeAmount).toBe(config.proposalFeeAmount);
    expect(registrar.config.minStakeToVoteAmount).toBe(config.minStakeToVoteAmount);
    expect(registrar.config.ageFloorTimestamp).toBe(config.ageFloorTimestamp);
  });
});
