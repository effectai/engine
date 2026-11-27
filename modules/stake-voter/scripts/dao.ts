// Command line for the Effect DAO. `setup` creates a DAO from a config file.
// `show`, `veto` and `finalize` are the fallback when the app is down.
//
//   pnpm dao <command> [options]
//
// Run `pnpm dao help` for the commands.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import {
  type Address,
  address,
  generateKeyPairSigner,
  getAddressDecoder,
  type KeyPairSigner,
} from "@solana/kit";
import { getMintSize } from "@solana-program/token";

import {
  describeProposal,
  finalizeProposal,
  vetoProposal,
} from "./lib/dao-actions.js";
import { parseDaoConfig } from "./lib/dao-config.js";
import {
  type DaoDeployment,
  type DaoPrograms,
  getDaoSetupTransactions,
} from "./lib/dao-setup.js";
import {
  createRpcClient,
  loadKeypair,
  type RpcClient,
} from "./lib/rpc-client.js";
import {
  localProgramAddresses,
  repositoryRoot,
} from "./lib/staking-instructions.js";

const DEFAULT_RPC_URL = "http://127.0.0.1:18899";
const DEFAULT_DEPLOYMENT_PATH = path.join(
  repositoryRoot,
  "target/dao-localnet/deployment.json",
);
const LOCAL_GOVERNANCE_KEYPAIR_PATH = path.join(
  repositoryRoot,
  "target/deploy-governance/spl_governance-keypair.json",
);

const HELP = `Effect DAO command line

Common options
  --rpc <url>            RPC endpoint. Default ${DEFAULT_RPC_URL}
  --keypair <file>       The wallet that signs and pays
  --deployment <file>    Addresses written by setup. Default target/dao-localnet/deployment.json
  --allow-mainnet        Required to send anything to mainnet

Commands
  setup --config <file> --mint <address>
      Create the realm, the council, the governance and the registrar, then
      hand the realm to the governance. Every setting comes from the config file.
  show --proposal <address>
  veto --proposal <address>
      Vote to veto as a council member.
  finalize --proposal <address>
      Record the result once voting time is over. Anyone can send it.
`;

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    rpc: { type: "string", default: DEFAULT_RPC_URL },
    keypair: { type: "string" },
    deployment: { type: "string", default: DEFAULT_DEPLOYMENT_PATH },
    "allow-mainnet": { type: "boolean", default: false },
    config: { type: "string" },
    mint: { type: "string" },
    "governance-program": { type: "string" },
    "stake-voter-program": { type: "string" },
    "staking-program": { type: "string" },
    proposal: { type: "string" },
  },
});

const requireOption = (optionName: keyof typeof options) => {
  const value = options[optionName];
  if (value === undefined || value === "") {
    throw new Error(`Missing --${optionName}`);
  }
  return String(value);
};

const readJson = (filePath: string) =>
  JSON.parse(readFileSync(filePath, "utf-8"));

const printJson = (value: unknown) =>
  console.log(
    JSON.stringify(
      value,
      (_key, fieldValue) =>
        typeof fieldValue === "bigint" ? fieldValue.toString() : fieldValue,
      2,
    ),
  );

const readDeployment = (): DaoDeployment => {
  try {
    return readJson(requireOption("deployment"));
  } catch {
    throw new Error(
      `No deployment file at ${options.deployment}. Run setup first, or pass --deployment.`,
    );
  }
};

const writeDeployment = (deployment: DaoDeployment) => {
  const deploymentPath = requireOption("deployment");
  mkdirSync(path.dirname(deploymentPath), { recursive: true });
  writeFileSync(deploymentPath, `${JSON.stringify(deployment, null, 2)}\n`);
  console.log(`Wrote ${deploymentPath}`);
};

/** Program addresses from the options, or the local builds. */
const resolvePrograms = (): DaoPrograms => {
  const localGovernanceProgram = () => {
    const secretKeyBytes: number[] = readJson(LOCAL_GOVERNANCE_KEYPAIR_PATH);
    return getAddressDecoder().decode(Uint8Array.from(secretKeyBytes.slice(32)));
  };
  return {
    governanceProgram: options["governance-program"]
      ? address(options["governance-program"])
      : localGovernanceProgram(),
    stakeVoterProgram: options["stake-voter-program"]
      ? address(options["stake-voter-program"])
      : localProgramAddresses.stakeVoterProgram,
    stakingProgram: options["staking-program"]
      ? address(options["staking-program"])
      : localProgramAddresses.stakingProgram,
  };
};

const setupDao = async (
  client: RpcClient,
  deployer: KeyPairSigner,
  rawConfig: Record<string, unknown>,
  governingTokenMint: Address,
) => {
  const config = parseDaoConfig(rawConfig);
  const mintRentLamports = await client.rpc
    .getMinimumBalanceForRentExemption(BigInt(getMintSize()))
    .send();
  const { deployment, transactions } = await getDaoSetupTransactions({
    config,
    programs: resolvePrograms(),
    governingTokenMint,
    deployer,
    councilMint: await generateKeyPairSigner(),
    mintRentLamports,
  });
  for (const instructions of transactions) {
    await client.send(deployer, instructions);
  }
  return { config, deployment };
};

const main = async () => {
  const command = positionals[0];
  if (!command || command === "help") {
    console.log(HELP);
    return;
  }

  const client = await createRpcClient(requireOption("rpc"), {
    allowMainnet: options["allow-mainnet"],
  });
  if (command === "show") {
    printJson(await describeProposal(client, address(requireOption("proposal"))));
    return;
  }

  const signer = await loadKeypair(requireOption("keypair"));
  if (command === "setup") {
    const { deployment } = await setupDao(
      client,
      signer,
      readJson(requireOption("config")),
      address(requireOption("mint")),
    );
    writeDeployment(deployment);
    printJson(deployment);
    return;
  }

  const deployment = readDeployment();
  const proposal = address(requireOption("proposal"));
  switch (command) {
    case "veto":
      await vetoProposal(client, deployment, signer, proposal);
      break;
    case "finalize":
      await finalizeProposal(client, deployment, signer, proposal);
      break;
    default:
      throw new Error(`Unknown command "${command}". Run: pnpm dao help`);
  }
  printJson(await describeProposal(client, proposal));
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  const logs = (error as { context?: { logs?: string[] } })?.context?.logs;
  if (logs) console.error(logs.join("\n"));
  const cause = (error as { cause?: { context?: { logs?: string[] } } })?.cause;
  if (cause?.context?.logs) console.error(cause.context.logs.join("\n"));
  process.exit(1);
});
