import {
  AccountRole,
  type Address,
  createNoopSigner,
  getAddressEncoder,
  getProgramDerivedAddress,
  type IAccountMeta,
  type IAccountSignerMeta,
  type IInstruction,
  type TransactionSigner,
} from "@solana/kit";

import {
  type GovernanceConfig,
  type GovernanceConfigArgs,
  type GoverningTokenConfig,
  getSetGovernanceConfigInstruction,
  getSetGovernanceConfigInstructionDataDecoder,
  getSetRealmConfigInstruction,
  getSetRealmConfigInstructionDataDecoder,
  type InstructionData,
  type MintMaxVoterWeightSource,
  type RealmConfigParams,
  SET_GOVERNANCE_CONFIG_DISCRIMINATOR,
  SET_REALM_CONFIG_DISCRIMINATOR,
} from "./@generated/governance/index.js";
import {
  CONFIGURE_REGISTRAR_DISCRIMINATOR,
  getConfigureRegistrarInstruction,
  getConfigureRegistrarInstructionDataDecoder,
  type RegistrarConfig,
  type RegistrarConfigArgs,
} from "./@generated/stake-voter/index.js";
import {
  deriveGoverningTokenHolding,
  deriveRealmConfig,
  deriveRegistrar,
} from "./derive.js";
import type { DaoAddresses } from "./instructions.js";

export const SYSTEM_PROGRAM_ADDRESS =
  "11111111111111111111111111111111" as Address;
export const TOKEN_PROGRAM_ADDRESS =
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" as Address;
export const ASSOCIATED_TOKEN_PROGRAM_ADDRESS =
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL" as Address;

/** Index of `Transfer` in the system program's instruction enum, a u32. */
const SYSTEM_TRANSFER_INSTRUCTION_INDEX = 2;
/** First byte of the SPL Token instructions this file reads and writes. */
const TOKEN_TRANSFER_INSTRUCTION_INDEX = 3;
const TOKEN_TRANSFER_CHECKED_INSTRUCTION_INDEX = 12;
/** `CreateIdempotent` in the associated token account program. */
const CREATE_ASSOCIATED_TOKEN_IDEMPOTENT_INSTRUCTION_INDEX = 1;

const SYSTEM_TRANSFER_DATA_LENGTH = 12;
const TOKEN_TRANSFER_DATA_LENGTH = 9;
const TOKEN_TRANSFER_CHECKED_DATA_LENGTH = 10;

/** Marks an address as a signer the governance program will sign for. */
const governanceSigned = (governedAddress: Address): IAccountMeta => ({
  address: governedAddress,
  role: AccountRole.WRITABLE_SIGNER,
});

/*
 * Treasury transfers
 */

/** The token account a wallet holds a mint in by convention. */
export const deriveAssociatedTokenAccount = async ({
  owner,
  mint,
}: {
  owner: Address;
  mint: Address;
}): Promise<Address> => {
  const encodeAddress = getAddressEncoder();
  const [associatedTokenAccount] = await getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
    seeds: [
      encodeAddress.encode(owner),
      encodeAddress.encode(TOKEN_PROGRAM_ADDRESS),
      encodeAddress.encode(mint),
    ],
  });
  return associatedTokenAccount;
};

/** Pays SOL out of the DAO's native treasury. */
export const getTreasurySolTransferAction = ({
  nativeTreasury,
  recipient,
  lamports,
}: {
  nativeTreasury: Address;
  recipient: Address;
  lamports: bigint;
}): IInstruction => {
  const data = new Uint8Array(SYSTEM_TRANSFER_DATA_LENGTH);
  const view = new DataView(data.buffer);
  view.setUint32(0, SYSTEM_TRANSFER_INSTRUCTION_INDEX, true);
  view.setBigUint64(4, lamports, true);

  return {
    programAddress: SYSTEM_PROGRAM_ADDRESS,
    accounts: [
      governanceSigned(nativeTreasury),
      { address: recipient, role: AccountRole.WRITABLE },
    ],
    data,
  };
};

/**
 * Pays tokens out of a token account the native treasury owns. It names the
 * mint and its decimals, so the transfer fails if either is not what the
 * voters were shown.
 */
export const getTreasuryTokenTransferAction = ({
  nativeTreasury,
  sourceTokenAccount,
  mint,
  decimals,
  destinationTokenAccount,
  amount,
}: {
  nativeTreasury: Address;
  sourceTokenAccount: Address;
  mint: Address;
  decimals: number;
  destinationTokenAccount: Address;
  amount: bigint;
}): IInstruction => {
  const data = new Uint8Array(TOKEN_TRANSFER_CHECKED_DATA_LENGTH);
  const view = new DataView(data.buffer);
  view.setUint8(0, TOKEN_TRANSFER_CHECKED_INSTRUCTION_INDEX);
  view.setBigUint64(1, amount, true);
  view.setUint8(9, decimals);

  return {
    programAddress: TOKEN_PROGRAM_ADDRESS,
    accounts: [
      { address: sourceTokenAccount, role: AccountRole.WRITABLE },
      { address: mint, role: AccountRole.READONLY },
      { address: destinationTokenAccount, role: AccountRole.WRITABLE },
      { address: nativeTreasury, role: AccountRole.READONLY_SIGNER },
    ],
    data,
  };
};

/**
 * Makes sure the recipient of a token transfer has a token account, as the
 * first instruction of the same action. The treasury pays the rent if the
 * account is missing when the action runs, and nothing if it exists.
 *
 * It also puts the recipient's wallet on-chain. A transfer alone only names
 * a token account, so without this nobody could tell who is being paid, or
 * create the account for them.
 */
export const getTreasuryTokenAccountCreationAction = ({
  nativeTreasury,
  associatedTokenAccount,
  owner,
  mint,
}: {
  nativeTreasury: Address;
  associatedTokenAccount: Address;
  owner: Address;
  mint: Address;
}): IInstruction =>
  getCreateAssociatedTokenAccountIdempotentInstruction({
    payer: createNoopSigner(nativeTreasury),
    associatedTokenAccount,
    owner,
    mint,
  });

/**
 * Creates a wallet's token account for a mint if it does not exist yet.
 * Whoever executes a token transfer can send it in front of the execution to
 * pay the rent themselves.
 */
export const getCreateAssociatedTokenAccountIdempotentInstruction = ({
  payer,
  associatedTokenAccount,
  owner,
  mint,
}: {
  payer: TransactionSigner;
  associatedTokenAccount: Address;
  owner: Address;
  mint: Address;
}): IInstruction => {
  const payerMeta: IAccountSignerMeta = {
    address: payer.address,
    role: AccountRole.WRITABLE_SIGNER,
    signer: payer,
  };
  return {
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
    accounts: [
      payerMeta,
      { address: associatedTokenAccount, role: AccountRole.WRITABLE },
      { address: owner, role: AccountRole.READONLY },
      { address: mint, role: AccountRole.READONLY },
      { address: SYSTEM_PROGRAM_ADDRESS, role: AccountRole.READONLY },
      { address: TOKEN_PROGRAM_ADDRESS, role: AccountRole.READONLY },
    ],
    data: Uint8Array.of(CREATE_ASSOCIATED_TOKEN_IDEMPOTENT_INSTRUCTION_INDEX),
  };
};

/*
 * Config changes
 */

/** Replaces the governance's settings. The governance signs for itself. */
export const getGovernanceConfigAction = ({
  dao,
  governance,
  config,
}: {
  dao: DaoAddresses;
  governance: Address;
  config: GovernanceConfigArgs;
}): IInstruction =>
  getSetGovernanceConfigInstruction(
    { governanceAccount: createNoopSigner(governance), config },
    { programAddress: dao.governanceProgram },
  );

/**
 * Changes the max voter weight, the base of the pass threshold. SetRealmConfig
 * rewrites the whole realm config, so every other setting is passed back as
 * it is now.
 */
export const getRealmMaxVoterWeightAction = async ({
  dao,
  realmAuthority,
  councilMint,
  minCommunityWeightToCreateGovernance,
  communityTokenConfig,
  councilTokenConfig,
  maxVoterWeight,
}: {
  dao: DaoAddresses;
  /** The realm authority, which is the DAO governance after setup. */
  realmAuthority: Address;
  councilMint: Address | null;
  minCommunityWeightToCreateGovernance: bigint;
  communityTokenConfig: GoverningTokenConfig;
  councilTokenConfig: GoverningTokenConfig;
  /** In voting power base units. */
  maxVoterWeight: bigint;
}): Promise<IInstruction> => {
  const pluginOf = (tokenConfig: GoverningTokenConfig) => ({
    voterWeightAddin:
      tokenConfig.voterWeightAddin.__option === "Some"
        ? tokenConfig.voterWeightAddin.value
        : undefined,
    maxVoterWeightAddin:
      tokenConfig.maxVoterWeightAddin.__option === "Some"
        ? tokenConfig.maxVoterWeightAddin.value
        : undefined,
  });
  const communityPlugins = pluginOf(communityTokenConfig);
  const councilPlugins = pluginOf(councilTokenConfig);

  return getSetRealmConfigInstruction(
    {
      realmAccount: dao.realm,
      realmAuthority: createNoopSigner(realmAuthority),
      councilTokenMint: councilMint ?? undefined,
      councilTokenHoldingAccount: councilMint
        ? await deriveGoverningTokenHolding({
            ...dao,
            governingTokenMint: councilMint,
          })
        : undefined,
      realmConfig: await deriveRealmConfig(dao),
      communityVoterWeightAddinProgramId: communityPlugins.voterWeightAddin,
      maxCommunityVoterWeightAddinProgramId: communityPlugins.maxVoterWeightAddin,
      councilVoterWeightAddinProgramId: councilPlugins.voterWeightAddin,
      maxCouncilVoterWeightAddinProgramId: councilPlugins.maxVoterWeightAddin,
      configArgs: {
        useCouncilMint: councilMint !== null,
        minCommunityWeightToCreateGovernance,
        communityMintMaxVoterWeightSource: {
          __kind: "Absolute",
          fields: [maxVoterWeight],
        },
        communityTokenConfigArgs: {
          useVoterWeightAddin: communityPlugins.voterWeightAddin !== undefined,
          useMaxVoterWeightAddin:
            communityPlugins.maxVoterWeightAddin !== undefined,
          tokenType: communityTokenConfig.tokenType,
        },
        councilTokenConfigArgs: {
          useVoterWeightAddin: councilPlugins.voterWeightAddin !== undefined,
          useMaxVoterWeightAddin:
            councilPlugins.maxVoterWeightAddin !== undefined,
          tokenType: councilTokenConfig.tokenType,
        },
      },
    },
    { programAddress: dao.governanceProgram },
  );
};

/**
 * Replaces the plugin's settings: the age bonus, the age floor, the unstake
 * delay, the proposal fee and the constitution hash.
 */
export const getRegistrarConfigAction = async ({
  dao,
  realmAuthority,
  proposalFeeDestination,
  config,
}: {
  dao: DaoAddresses;
  /** The realm authority, which is the DAO governance after setup. */
  realmAuthority: Address;
  proposalFeeDestination: Address;
  config: RegistrarConfigArgs;
}): Promise<IInstruction> =>
  getConfigureRegistrarInstruction(
    {
      registrar: await deriveRegistrar(dao),
      realm: dao.realm,
      proposalFeeDestination,
      realmAuthority: createNoopSigner(realmAuthority),
      config,
    },
    { programAddress: dao.stakeVoterProgram },
  );

/*
 * Reading actions back
 */

export type DecodedAction =
  | {
      kind: "solTransfer";
      source: Address;
      recipient: Address;
      lamports: bigint;
    }
  | {
      kind: "tokenTransfer";
      sourceTokenAccount: Address;
      destinationTokenAccount: Address;
      /** Present when the instruction names its mint (TransferChecked). */
      mint: Address | null;
      decimals: number | null;
      amount: bigint;
    }
  | {
      /** Creates the recipient's token account if it is missing. */
      kind: "tokenAccountCreation";
      payer: Address;
      tokenAccount: Address;
      owner: Address;
      mint: Address;
    }
  | { kind: "governanceConfig"; governance: Address; config: GovernanceConfig }
  | {
      kind: "realmConfig";
      realm: Address;
      maxVoterWeightSource: MintMaxVoterWeightSource;
      configArgs: RealmConfigParams;
    }
  | {
      kind: "registrarConfig";
      registrar: Address;
      proposalFeeDestination: Address;
      config: RegistrarConfig;
    }
  /** Anything else. Show it raw. */
  | { kind: "unknown" };

const accountAt = (instruction: InstructionData, accountIndex: number) =>
  instruction.accounts[accountIndex]?.pubkey;

const toDataView = (data: ArrayLike<number>) =>
  new DataView(Uint8Array.from(data).buffer);

/**
 * Tells what a stored proposal instruction does. It only recognises the
 * actions this file builds, plus a plain SPL Token transfer. Everything else
 * comes back as unknown, never as a guess.
 */
export const decodeAction = (
  instruction: InstructionData,
  dao: DaoAddresses,
): DecodedAction => {
  const { programId, data } = instruction;
  try {
    if (programId === SYSTEM_PROGRAM_ADDRESS) {
      const view = toDataView(data);
      const source = accountAt(instruction, 0);
      const recipient = accountAt(instruction, 1);
      if (
        data.length === SYSTEM_TRANSFER_DATA_LENGTH &&
        view.getUint32(0, true) === SYSTEM_TRANSFER_INSTRUCTION_INDEX &&
        source &&
        recipient
      ) {
        return {
          kind: "solTransfer",
          source,
          recipient,
          lamports: view.getBigUint64(4, true),
        };
      }
      return { kind: "unknown" };
    }

    if (programId === TOKEN_PROGRAM_ADDRESS) {
      const view = toDataView(data);
      const sourceTokenAccount = accountAt(instruction, 0);
      if (
        data.length === TOKEN_TRANSFER_CHECKED_DATA_LENGTH &&
        view.getUint8(0) === TOKEN_TRANSFER_CHECKED_INSTRUCTION_INDEX
      ) {
        const mint = accountAt(instruction, 1);
        const destinationTokenAccount = accountAt(instruction, 2);
        if (sourceTokenAccount && mint && destinationTokenAccount) {
          return {
            kind: "tokenTransfer",
            sourceTokenAccount,
            destinationTokenAccount,
            mint,
            decimals: view.getUint8(9),
            amount: view.getBigUint64(1, true),
          };
        }
      }
      if (
        data.length === TOKEN_TRANSFER_DATA_LENGTH &&
        view.getUint8(0) === TOKEN_TRANSFER_INSTRUCTION_INDEX
      ) {
        const destinationTokenAccount = accountAt(instruction, 1);
        if (sourceTokenAccount && destinationTokenAccount) {
          return {
            kind: "tokenTransfer",
            sourceTokenAccount,
            destinationTokenAccount,
            mint: null,
            decimals: null,
            amount: view.getBigUint64(1, true),
          };
        }
      }
      return { kind: "unknown" };
    }

    if (programId === ASSOCIATED_TOKEN_PROGRAM_ADDRESS) {
      const payer = accountAt(instruction, 0);
      const tokenAccount = accountAt(instruction, 1);
      const owner = accountAt(instruction, 2);
      const mint = accountAt(instruction, 3);
      if (
        data.length === 1 &&
        data[0] === CREATE_ASSOCIATED_TOKEN_IDEMPOTENT_INSTRUCTION_INDEX &&
        payer &&
        tokenAccount &&
        owner &&
        mint
      ) {
        return { kind: "tokenAccountCreation", payer, tokenAccount, owner, mint };
      }
      return { kind: "unknown" };
    }

    if (programId === dao.governanceProgram) {
      const bytes = Uint8Array.from(data);
      const governanceOrRealm = accountAt(instruction, 0);
      if (!governanceOrRealm) return { kind: "unknown" };
      // The first byte is the instruction's index in GovernanceInstruction.
      if (bytes[0] === SET_GOVERNANCE_CONFIG_DISCRIMINATOR) {
        const { config } =
          getSetGovernanceConfigInstructionDataDecoder().decode(bytes);
        return { kind: "governanceConfig", governance: governanceOrRealm, config };
      }
      if (bytes[0] === SET_REALM_CONFIG_DISCRIMINATOR) {
        const { configArgs } =
          getSetRealmConfigInstructionDataDecoder().decode(bytes);
        return {
          kind: "realmConfig",
          realm: governanceOrRealm,
          maxVoterWeightSource: configArgs.communityMintMaxVoterWeightSource,
          configArgs,
        };
      }
      return { kind: "unknown" };
    }

    if (programId === dao.stakeVoterProgram) {
      const bytes = Uint8Array.from(data);
      const registrar = accountAt(instruction, 0);
      const proposalFeeDestination = accountAt(instruction, 2);
      const hasConfigureDiscriminator = Array.from(
        CONFIGURE_REGISTRAR_DISCRIMINATOR,
      ).every(
        (discriminatorByte, byteIndex) => bytes[byteIndex] === discriminatorByte,
      );
      if (hasConfigureDiscriminator && registrar && proposalFeeDestination) {
        return {
          kind: "registrarConfig",
          registrar,
          proposalFeeDestination,
          config: getConfigureRegistrarInstructionDataDecoder().decode(bytes)
            .config,
        };
      }
    }
  } catch {
    // Data that does not decode is unknown, like any other instruction.
  }
  return { kind: "unknown" };
};
