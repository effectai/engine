import { describe, expect, it } from "vitest";

import { getExplorerUrl, parseAppConfig } from "../src/config";

const REQUIRED_SETTINGS = {
  VITE_DAO_CLUSTER: "devnet",
  VITE_DAO_RPC_URL: "https://api.devnet.solana.com",
  VITE_DAO_GOVERNANCE_PROGRAM: "GovER5Lthms3bLBqWub97yVrMmEogzX7xNjdXpPPCVZw",
  VITE_DAO_STAKE_VOTER_PROGRAM: "CpQnhEjkJN4Fosun6cF2LepWo79Gv65VoTBqWgaD5XA5",
  VITE_DAO_STAKING_PROGRAM: "GZbiSokbU4D18nkp3f9k2cwKFgc5oTBhoZBa5v9138qc",
  VITE_DAO_REALM: "2Yva2KwjKVdgofDaVBiYBnTMbDcYGhynSA4ooNV7nxUZ",
  VITE_DAO_GOVERNING_TOKEN_MINT: "Hu9EHn7JemvffY6XZSwgxqmLD92bkzNsnWJxkMLTVobK",
};

const parseValid = (extraSettings: Record<string, string> = {}) => {
  const result = parseAppConfig({ ...REQUIRED_SETTINGS, ...extraSettings });
  if (!result.ok) throw new Error(result.problems.join(" "));
  return result.config;
};

describe("app config", () => {
  it("reads the required settings and fills in the defaults", () => {
    const config = parseValid();
    expect(config.cluster).toBe("devnet");
    expect(config.dao.realm).toBe(REQUIRED_SETTINGS.VITE_DAO_REALM);
    expect(config.governance).toBeNull();
    expect(config.governingToken.symbol).toBe("EFFECT");
    expect(config.description.uploadUrl).toBe("https://ipfs.effect.ai/api/v0/add?pin=true");
    expect(config.description.gatewayUrl).toBe("https://ipfs.effect.ai/ipfs/");
    expect(config.bannerMessage).toBeNull();
    expect(config.maintenanceMessage).toBeNull();
  });

  it("names every setting that is missing", () => {
    const result = parseAppConfig({});
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems).toContain("VITE_DAO_CLUSTER must be mainnet, devnet or localnet.");
    expect(result.problems).toContain("VITE_DAO_RPC_URL is missing.");
    expect(result.problems).toContain("VITE_DAO_REALM is missing.");
    expect(result.problems).toHaveLength(7);
  });

  it("refuses an address that is not a Solana address", () => {
    const result = parseAppConfig({ ...REQUIRED_SETTINGS, VITE_DAO_REALM: "not-an-address" });
    expect(result).toEqual({
      ok: false,
      problems: ["VITE_DAO_REALM is not a valid Solana address."],
    });
  });

  it("refuses the test wallet key on any network but localnet", () => {
    const result = parseAppConfig({
      ...REQUIRED_SETTINGS,
      VITE_DAO_CLUSTER: "mainnet",
      VITE_DAO_DEV_WALLET_SECRET_KEY: "[1,2,3]",
    });
    expect(result).toEqual({
      ok: false,
      problems: ["VITE_DAO_DEV_WALLET_SECRET_KEY is only allowed on localnet."],
    });
    expect(
      parseValid({ VITE_DAO_CLUSTER: "localnet", VITE_DAO_DEV_WALLET_SECRET_KEY: "[1,2,3]" })
        .devWalletSecretKey,
    ).toBe("[1,2,3]");
  });

  it("reads the list of known tokens and refuses a broken one", () => {
    const usdcMint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const config = parseValid({
      VITE_DAO_KNOWN_TOKENS: JSON.stringify([{ mint: usdcMint, symbol: "USDC" }]),
    });
    expect(config.knownTokens).toEqual([{ mint: usdcMint, symbol: "USDC", name: "USDC" }]);

    const result = parseAppConfig({ ...REQUIRED_SETTINGS, VITE_DAO_KNOWN_TOKENS: "{}" });
    expect(result.ok).toBe(false);
  });

  it("links to the explorer of the configured network", () => {
    const realm = REQUIRED_SETTINGS.VITE_DAO_REALM;
    expect(getExplorerUrl(parseValid({ VITE_DAO_CLUSTER: "mainnet" }), "address", realm)).toBe(
      `https://explorer.solana.com/address/${realm}`,
    );
    expect(getExplorerUrl(parseValid(), "tx", "signature")).toBe(
      "https://explorer.solana.com/tx/signature?cluster=devnet",
    );
    expect(
      getExplorerUrl(
        parseValid({ VITE_DAO_CLUSTER: "localnet", VITE_DAO_RPC_URL: "http://127.0.0.1:18899" }),
        "address",
        realm,
      ),
    ).toBe(
      `https://explorer.solana.com/address/${realm}?cluster=custom&customUrl=http%3A%2F%2F127.0.0.1%3A18899`,
    );
  });
});
