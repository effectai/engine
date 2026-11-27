// The DAO's settings, read from the three accounts they live in: the
// governance, the realm and the plugin's Registrar.

import type { Address } from "@solana/kit";
import {
  type DaoAddresses,
  deriveGovernance,
  deriveNativeTreasury,
  deriveRealmConfig,
  deriveRegistrar,
  getConfiguredMaxVoterWeight,
  getRegistrarDecoder,
  governance as governanceClient,
  type Registrar,
} from "@effectai/stake-voter";

import type { AppConfig } from "../../config";
import {
  type DaoRpc,
  decodeMint,
  getAccountData,
  getMultipleAccountData,
  type MintInfo,
} from "../chain/rpc";

export type DaoState = {
  addresses: DaoAddresses;
  governanceAddress: Address;
  registrarAddress: Address;
  realmConfigAddress: Address;
  /** The DAO's wallet. It holds SOL and owns the treasury token accounts. */
  nativeTreasury: Address;
  realm: governanceClient.RealmV2;
  realmConfig: governanceClient.RealmConfigAccount;
  governance: governanceClient.GovernanceV2;
  registrar: Registrar;
  governingMint: MintInfo;
  councilMint: Address | null;
  councilMintSupply: bigint;
  /** The base of the pass threshold, before votes can raise it. */
  configuredMaxVoterWeight: bigint;
};

/** No realm exists at the configured address on the configured network. */
export class DaoNotFoundError extends Error {
  constructor(missingAccount: string) {
    super(`The DAO's ${missingAccount} account does not exist on this network.`);
  }
}

export const fetchDaoState = async (
  rpc: DaoRpc,
  config: AppConfig,
): Promise<DaoState> => {
  const addresses = config.dao;
  const governanceAddress =
    config.governance ??
    // The setup script creates the DAO governance over the realm itself.
    (await deriveGovernance({ ...addresses, governedAccount: addresses.realm }));
  const [registrarAddress, realmConfigAddress, nativeTreasury] = await Promise.all([
    deriveRegistrar(addresses),
    deriveRealmConfig(addresses),
    deriveNativeTreasury({ ...addresses, governance: governanceAddress }),
  ]);

  const [realmData, realmConfigData, governanceData, registrarData, mintData] =
    await getMultipleAccountData(rpc, [
      addresses.realm,
      realmConfigAddress,
      governanceAddress,
      registrarAddress,
      addresses.governingTokenMint,
    ]);
  if (!realmData) throw new DaoNotFoundError("realm");
  if (!realmConfigData) throw new DaoNotFoundError("realm config");
  if (!governanceData) throw new DaoNotFoundError("governance");
  if (!registrarData) throw new DaoNotFoundError("registrar");
  if (!mintData) throw new DaoNotFoundError("governing token mint");

  const realm = governanceClient.getRealmV2Decoder().decode(realmData);
  const governingMint = decodeMint(mintData);
  const councilMint =
    realm.config.councilMint.__option === "Some" ? realm.config.councilMint.value : null;
  const councilMintData = councilMint ? await getAccountData(rpc, councilMint) : null;

  return {
    addresses,
    governanceAddress,
    registrarAddress,
    realmConfigAddress,
    nativeTreasury,
    realm,
    realmConfig: governanceClient.getRealmConfigAccountDecoder().decode(realmConfigData),
    governance: governanceClient.getGovernanceV2Decoder().decode(governanceData),
    registrar: getRegistrarDecoder().decode(registrarData),
    governingMint,
    councilMint,
    councilMintSupply: councilMintData ? decodeMint(councilMintData).supply : 0n,
    configuredMaxVoterWeight: getConfiguredMaxVoterWeight({
      maxVoterWeightSource: realm.config.communityMintMaxVoterWeightSource,
      governingTokenMintSupply: governingMint.supply,
    }),
  };
};
