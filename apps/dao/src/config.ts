import { type Address, address } from "@solana/kit";
import type { DaoAddresses } from "@effectai/stake-voter";

export type ClusterName = "mainnet" | "devnet" | "localnet";

export type KnownToken = {
  mint: Address;
  symbol: string;
  name: string;
};

export type AppConfig = {
  cluster: ClusterName;
  rpcUrl: string;
  dao: DaoAddresses;
  /** The DAO governance. Derived from the realm unless set. */
  governance: Address | null;
  /** Symbol and name of the governing token, for display. */
  governingToken: { symbol: string; name: string };
  /** Other tokens the treasury may hold, for their names. */
  knownTokens: KnownToken[];
  links: {
    explorer: string;
    stakingApp: string;
    docs: string;
    discord: string;
    github: string;
    /** Where the text of the constitution can be read. */
    constitution: string | null;
  };
  description: {
    /** Receives a multipart POST with the file in a field named path. */
    uploadUrl: string;
    /** A content ID is appended to this to read a stored file. */
    gatewayUrl: string;
  };
  /** A notice shown under the header on every page. */
  bannerMessage: string | null;
  /** When set, the app shows the maintenance page with this text. */
  maintenanceMessage: string | null;
  /** Localnet only. The secret key of a test wallet, as a JSON byte array. */
  devWalletSecretKey: string | null;
};

export type AppConfigResult =
  | { ok: true; config: AppConfig }
  | { ok: false; problems: string[] };

const REQUIRED_ADDRESS_SETTINGS = [
  "VITE_DAO_GOVERNANCE_PROGRAM",
  "VITE_DAO_STAKE_VOTER_PROGRAM",
  "VITE_DAO_STAKING_PROGRAM",
  "VITE_DAO_REALM",
  "VITE_DAO_GOVERNING_TOKEN_MINT",
] as const;

const CLUSTER_NAMES: ClusterName[] = ["mainnet", "devnet", "localnet"];

const readSetting = (
  settings: Record<string, string | undefined>,
  settingName: string,
) => {
  const value = settings[settingName]?.trim();
  return value ? value : null;
};

const parseAddress = (value: string, settingName: string, problems: string[]) => {
  try {
    return address(value);
  } catch {
    problems.push(`${settingName} is not a valid Solana address.`);
    return null;
  }
};

const parseKnownTokens = (value: string | null, problems: string[]) => {
  if (!value) return [];
  try {
    const entries: unknown = JSON.parse(value);
    if (!Array.isArray(entries)) throw new Error("not a list");
    return entries.map((entry) => {
      const { mint, symbol, name } = entry as Record<string, unknown>;
      if (typeof mint !== "string" || typeof symbol !== "string") {
        throw new Error("an entry lacks mint or symbol");
      }
      return {
        mint: address(mint),
        symbol,
        name: typeof name === "string" ? name : symbol,
      };
    });
  } catch (error) {
    problems.push(
      `VITE_DAO_KNOWN_TOKENS must be a JSON list of {mint, symbol, name}: ${String(error)}`,
    );
    return [];
  }
};

export const parseAppConfig = (
  settings: Record<string, string | undefined>,
): AppConfigResult => {
  const problems: string[] = [];

  const clusterSetting = readSetting(settings, "VITE_DAO_CLUSTER");
  const cluster = CLUSTER_NAMES.find((name) => name === clusterSetting);
  if (!cluster) {
    problems.push("VITE_DAO_CLUSTER must be mainnet, devnet or localnet.");
  }

  const rpcUrl = readSetting(settings, "VITE_DAO_RPC_URL");
  if (!rpcUrl) problems.push("VITE_DAO_RPC_URL is missing.");

  const addresses = REQUIRED_ADDRESS_SETTINGS.map((settingName) => {
    const value = readSetting(settings, settingName);
    if (!value) {
      problems.push(`${settingName} is missing.`);
      return null;
    }
    return parseAddress(value, settingName, problems);
  });

  const governanceSetting = readSetting(settings, "VITE_DAO_GOVERNANCE");
  const governance = governanceSetting
    ? parseAddress(governanceSetting, "VITE_DAO_GOVERNANCE", problems)
    : null;

  const knownTokens = parseKnownTokens(
    readSetting(settings, "VITE_DAO_KNOWN_TOKENS"),
    problems,
  );

  const devWalletSecretKey = readSetting(settings, "VITE_DAO_DEV_WALLET_SECRET_KEY");
  if (devWalletSecretKey && cluster !== "localnet") {
    problems.push("VITE_DAO_DEV_WALLET_SECRET_KEY is only allowed on localnet.");
  }

  const [governanceProgram, stakeVoterProgram, stakingProgram, realm, mint] =
    addresses;
  if (
    problems.length > 0 ||
    !cluster ||
    !rpcUrl ||
    !governanceProgram ||
    !stakeVoterProgram ||
    !stakingProgram ||
    !realm ||
    !mint
  ) {
    return { ok: false, problems };
  }

  return {
    ok: true,
    config: {
      cluster,
      rpcUrl,
      dao: {
        governanceProgram,
        stakeVoterProgram,
        stakingProgram,
        realm,
        governingTokenMint: mint,
      },
      governance,
      governingToken: {
        symbol: readSetting(settings, "VITE_DAO_TOKEN_SYMBOL") ?? "EFFECT",
        name: readSetting(settings, "VITE_DAO_TOKEN_NAME") ?? "Effect Network token",
      },
      knownTokens,
      links: {
        explorer:
          readSetting(settings, "VITE_DAO_EXPLORER_URL") ??
          "https://explorer.solana.com",
        stakingApp:
          readSetting(settings, "VITE_DAO_STAKING_APP_URL") ??
          "https://staking.effect.ai/",
        docs: readSetting(settings, "VITE_DAO_DOCS_URL") ?? "https://docs.effect.ai",
        discord:
          readSetting(settings, "VITE_DAO_DISCORD_URL") ??
          "https://discord.com/invite/effectnetwork",
        github:
          readSetting(settings, "VITE_DAO_GITHUB_URL") ?? "https://github.com/effectai",
        constitution: readSetting(settings, "VITE_DAO_CONSTITUTION_URL"),
      },
      description: {
        uploadUrl:
          readSetting(settings, "VITE_DAO_DESCRIPTION_UPLOAD_URL") ??
          "https://ipfs.effect.ai/api/v0/add?pin=true",
        gatewayUrl:
          readSetting(settings, "VITE_DAO_DESCRIPTION_GATEWAY_URL") ??
          "https://ipfs.effect.ai/ipfs/",
      },
      bannerMessage: readSetting(settings, "VITE_DAO_BANNER_MESSAGE"),
      maintenanceMessage: readSetting(settings, "VITE_DAO_MAINTENANCE_MESSAGE"),
      devWalletSecretKey,
    },
  };
};

// Outside Vite, for the scripts, there are no settings to read here.
export const appConfigResult = parseAppConfig(import.meta.env ?? {});

/** The config, for code that only runs once the config is known to be valid. */
export const useAppConfig = (): AppConfig => {
  if (!appConfigResult.ok) {
    throw new Error(`The app is not configured: ${appConfigResult.problems.join(" ")}`);
  }
  return appConfigResult.config;
};

/** A link to an address or a transaction on the configured explorer. */
export const getExplorerUrl = (
  config: AppConfig,
  kind: "address" | "tx",
  value: string,
) => {
  const clusterQuery =
    config.cluster === "mainnet"
      ? ""
      : config.cluster === "devnet"
        ? "?cluster=devnet"
        : `?cluster=custom&customUrl=${encodeURIComponent(config.rpcUrl)}`;
  return `${config.links.explorer.replace(/\/$/, "")}/${kind}/${value}${clusterQuery}`;
};
