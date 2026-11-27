import {
  AccountRole,
  type Address,
  createNoopSigner,
  type IInstruction,
  type KeyPairSigner,
  type TransactionSigner,
} from "@solana/kit";
import { getCreateAccountInstruction } from "@solana-program/system";
import {
  AuthorityType,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getInitializeMint2Instruction,
  getMintSize,
  getSetAuthorityInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";

import {
  type DaoAddresses,
  deriveGovernance,
  deriveGoverningTokenHolding,
  deriveNativeTreasury,
  deriveRealm,
  deriveRealmConfig,
  deriveRegistrar,
  deriveTokenOwnerRecord,
  getCreateRegistrarInstruction,
  governance as governanceClient,
  type RegistrarConfigArgs,
} from "../../clients/js/index.js";
import type { DaoConfig } from "./dao-config.js";

const U64_MAX = 18_446_744_073_709_551_615n;
const RENT_SYSVAR_ADDRESS =
  "SysvarRent111111111111111111111111111111111" as Address;
const COUNCIL_TOKENS_PER_MEMBER = 1n;
const COUNCIL_MEMBERS_PER_TRANSACTION = 3;
/** Position of the governing token owner in DepositGoverningTokens. */
const DEPOSIT_GOVERNING_TOKEN_OWNER_ACCOUNT_INDEX = 3;

export type DaoPrograms = {
  governanceProgram: Address;
  stakeVoterProgram: Address;
  stakingProgram: Address;
};

export type DaoDeployment = DaoAddresses & {
  realmConfig: Address;
  councilMint: Address;
  /** The governance that owns the treasury and is the realm authority after setup. */
  governance: Address;
  /** The DAO wallet. It holds SOL and owns the treasury token account. */
  nativeTreasury: Address;
  /** The treasury's token account for the governing token. Receives proposal fees. */
  treasuryTokenAccount: Address;
  registrar: Address;
};

export const toRegistrarConfig = (config: DaoConfig): RegistrarConfigArgs => ({
  ageFloorTimestamp: config.ageFloorTimestamp,
  ageBonusFullAfterDays: config.ageBonusFullAfterDays,
  maxAgeBonusBasisPoints: config.maxAgeBonusBasisPoints,
  unstakeDelaySeconds: config.unstakeDelaySeconds,
  proposalFeeAmount: config.proposalFeeAmount,
  constitutionHash: config.constitutionHash,
  minStakeToVoteAmount: config.minStakeToVoteAmount,
});

/**
 * The governance settings. Besides the values from the config file, these are
 * fixed because the design is unsafe without them:
 * - vote tipping is off, so every proposal runs its full time and the council
 *   always has the whole window to veto
 * - the council cannot vote on or create proposals, it can only veto
 * - the community has no veto, because there are no council proposals
 */
export const toGovernanceConfig = (
  config: DaoConfig,
): governanceClient.GovernanceConfigArgs => ({
  communityVoteThreshold: {
    __kind: "YesVotePercentage",
    fields: [config.yesVoteThresholdPercent],
  },
  minCommunityWeightToCreateProposal: 0n,
  minTransactionHoldUpTime: config.minTransactionHoldUpTimeSeconds,
  votingBaseTime: config.votingBaseTimeSeconds,
  communityVoteTipping: governanceClient.VoteTipping.Disabled,
  councilVoteThreshold: { __kind: "Disabled" },
  councilVetoVoteThreshold: {
    __kind: "YesVotePercentage",
    fields: [config.councilVetoThresholdPercent],
  },
  minCouncilWeightToCreateProposal: U64_MAX,
  councilVoteTipping: governanceClient.VoteTipping.Disabled,
  communityVetoVoteThreshold: { __kind: "Disabled" },
  depositExemptProposalCount: config.depositExemptProposalCount,
});

export const deriveDaoDeployment = async ({
  config,
  programs,
  governingTokenMint,
  councilMint,
}: {
  config: DaoConfig;
  programs: DaoPrograms;
  governingTokenMint: Address;
  councilMint: Address;
}): Promise<DaoDeployment> => {
  const { governanceProgram } = programs;
  const realm = await deriveRealm({ governanceProgram, name: config.realmName });
  const dao: DaoAddresses = { ...programs, realm, governingTokenMint };
  // The realm address seeds the governance address. It governs no account.
  const governance = await deriveGovernance({
    governanceProgram,
    realm,
    governedAccount: realm,
  });
  const nativeTreasury = await deriveNativeTreasury({
    governanceProgram,
    governance,
  });
  const [treasuryTokenAccount] = await findAssociatedTokenPda({
    mint: governingTokenMint,
    owner: nativeTreasury,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });

  return {
    ...dao,
    realmConfig: await deriveRealmConfig(dao),
    councilMint,
    governance,
    nativeTreasury,
    treasuryTokenAccount,
    registrar: await deriveRegistrar(dao),
  };
};

/**
 * Builds every instruction that sets up the DAO, grouped into transactions to
 * send in order. The deployer pays, is the realm authority while this runs,
 * and hands that authority to the DAO governance in the last transaction.
 */
export const getDaoSetupTransactions = async ({
  config,
  programs,
  governingTokenMint,
  deployer,
  councilMint,
  mintRentLamports,
}: {
  config: DaoConfig;
  programs: DaoPrograms;
  governingTokenMint: Address;
  deployer: TransactionSigner;
  /** A new keypair for the council mint. */
  councilMint: KeyPairSigner;
  /** Rent for a token mint account. */
  mintRentLamports: bigint;
}) => {
  const { governanceProgram, stakeVoterProgram, stakingProgram } = programs;
  const deployment = await deriveDaoDeployment({
    config,
    programs,
    governingTokenMint,
    councilMint: councilMint.address,
  });
  const { realm, realmConfig, governance, nativeTreasury } = deployment;
  const councilTokenHolding = await deriveGoverningTokenHolding({
    governanceProgram,
    realm,
    governingTokenMint: councilMint.address,
  });

  const transactions: IInstruction[][] = [];

  // 1. The council mint. One token per member, no decimals.
  transactions.push([
    getCreateAccountInstruction({
      payer: deployer,
      newAccount: councilMint,
      lamports: mintRentLamports,
      space: getMintSize(),
      programAddress: TOKEN_PROGRAM_ADDRESS,
    }),
    getInitializeMint2Instruction({
      mint: councilMint.address,
      decimals: 0,
      mintAuthority: deployer.address,
    }),
  ]);

  // 2. The realm. The community token is Dormant: nobody deposits it, and all
  // community weight comes from the plugin. Council tokens are Membership:
  // they cannot be withdrawn or traded.
  transactions.push([
    governanceClient.getCreateRealmInstruction(
      {
        realmAccount: realm,
        realmAuthority: deployer.address,
        communityTokenMint: governingTokenMint,
        communityTokenHoldingAccount: await deriveGoverningTokenHolding({
          governanceProgram,
          realm,
          governingTokenMint,
        }),
        payer: deployer,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
        rent: RENT_SYSVAR_ADDRESS,
        councilTokenMint: councilMint.address,
        councilTokenHoldingAccount: councilTokenHolding,
        realmConfig,
        communityVoterWeightAddin: stakeVoterProgram,
        name: config.realmName,
        configArgs: {
          useCouncilMint: true,
          // Disabled. Only the realm authority creates governances.
          minCommunityWeightToCreateGovernance: U64_MAX,
          communityMintMaxVoterWeightSource: {
            __kind: "Absolute",
            fields: [config.maxVoterWeight],
          },
          communityTokenConfigArgs: {
            useVoterWeightAddin: true,
            useMaxVoterWeightAddin: false,
            tokenType: governanceClient.GoverningTokenType.Dormant,
          },
          councilTokenConfigArgs: {
            useVoterWeightAddin: false,
            useMaxVoterWeightAddin: false,
            tokenType: governanceClient.GoverningTokenType.Membership,
          },
        },
      },
      { programAddress: governanceProgram },
    ),
  ]);

  // 3. Council members. Creating the record first means the member does not
  // have to sign, so a member can be a wallet or a multisig vault.
  for (
    let firstMemberIndex = 0;
    firstMemberIndex < config.councilMembers.length;
    firstMemberIndex += COUNCIL_MEMBERS_PER_TRANSACTION
  ) {
    const memberInstructions: IInstruction[] = [];
    const members = config.councilMembers.slice(
      firstMemberIndex,
      firstMemberIndex + COUNCIL_MEMBERS_PER_TRANSACTION,
    );
    for (const councilMember of members) {
      const councilTokenOwnerRecord = await deriveTokenOwnerRecord({
        governanceProgram,
        realm,
        governingTokenMint: councilMint.address,
        governingTokenOwner: councilMember,
      });
      const depositInstruction =
        governanceClient.getDepositGoverningTokensInstruction(
          {
            realmAccount: realm,
            governingTokenHoldingAccount: councilTokenHolding,
            // Minting straight from the mint into the realm.
            governingTokenSourceAccount: councilMint.address,
            governingTokenOwnerAccount: createNoopSigner(councilMember),
            governingTokenSourceAccountAuthority: deployer,
            tokenOwnerRecord: councilTokenOwnerRecord,
            payer: deployer,
            tokenProgram: TOKEN_PROGRAM_ADDRESS,
            realmConfigAccount: realmConfig,
            amount: COUNCIL_TOKENS_PER_MEMBER,
          },
          { programAddress: governanceProgram },
        );
      memberInstructions.push(
        governanceClient.getCreateTokenOwnerRecordInstruction(
          {
            realmAccount: realm,
            governingTokenOwnerAccount: councilMember,
            tokenOwnerRecord: councilTokenOwnerRecord,
            governingTokenMint: councilMint.address,
            payer: deployer,
          },
          { programAddress: governanceProgram },
        ),
        {
          ...depositInstruction,
          accounts: depositInstruction.accounts.map(
            (accountMeta, accountIndex) =>
              accountIndex === DEPOSIT_GOVERNING_TOKEN_OWNER_ACCOUNT_INDEX
                ? { address: councilMember, role: AccountRole.READONLY }
                : accountMeta,
          ),
        },
      );
    }
    transactions.push(memberInstructions);
  }

  // 4. The governance, its treasury wallet and the treasury token account.
  transactions.push([
    governanceClient.getCreateGovernanceInstruction(
      {
        realmAccount: realm,
        governanceAccount: governance,
        governedAccount: realm,
        // Not read when the realm authority signs.
        governingTokenOwnerRecord: realm,
        payer: deployer,
        governanceAuthority: deployer,
        realmConfigAccount: realmConfig,
        config: toGovernanceConfig(config),
      },
      { programAddress: governanceProgram },
    ),
    governanceClient.getCreateNativeTreasuryInstruction(
      {
        governanceAccount: governance,
        nativeTreasuryAccount: nativeTreasury,
        payer: deployer,
      },
      { programAddress: governanceProgram },
    ),
    getCreateAssociatedTokenIdempotentInstruction({
      payer: deployer,
      ata: deployment.treasuryTokenAccount,
      owner: nativeTreasury,
      mint: governingTokenMint,
    }),
  ]);

  // 5. The plugin registrar. Proposal fees go to the treasury token account.
  transactions.push([
    getCreateRegistrarInstruction(
      {
        registrar: deployment.registrar,
        governanceProgram,
        realm,
        governingTokenMint,
        stakingProgram,
        proposalFeeDestination: deployment.treasuryTokenAccount,
        realmAuthority: deployer,
        payer: deployer,
        config: toRegistrarConfig(config),
      },
      { programAddress: stakeVoterProgram },
    ),
  ]);

  // 6. Hand over. From here the realm and the registrar change only by proposal.
  const handOverInstructions: IInstruction[] = [
    governanceClient.getSetRealmAuthorityInstruction(
      {
        realmAccount: realm,
        realmAuthority: deployer,
        newRealmAuthority: governance,
        action: governanceClient.SetRealmAuthorityAction.SetChecked,
      },
      { programAddress: governanceProgram },
    ),
  ];
  if (config.councilMintAuthority !== deployer.address) {
    handOverInstructions.push(
      getSetAuthorityInstruction({
        owned: councilMint.address,
        owner: deployer,
        authorityType: AuthorityType.MintTokens,
        newAuthority: config.councilMintAuthority,
      }),
    );
  }
  transactions.push(handOverInstructions);

  return { deployment, transactions };
};
