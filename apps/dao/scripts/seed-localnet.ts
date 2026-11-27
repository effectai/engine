// Fills the DAO local validator with a DAO for the app to show: test wallets,
// stakes, a treasury, and proposals in every state that can be left standing.
//
// Start the validator first:
//   pnpm --filter @effectai/stake-voter localnet:validator
// Then:
//   pnpm --filter @effectai/dao-app seed:localnet

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  type Address,
  createKeyPairSignerFromPrivateKeyBytes,
  createSignerFromKeyPair,
  generateKeyPair,
  getAddressDecoder,
  getAddressEncoder,
  type IInstruction,
} from "@solana/kit";
import { getCreateAccountInstruction, getTransferSolInstruction } from "@solana-program/system";
import {
  getCreateAssociatedTokenIdempotentInstruction,
  getInitializeMint2Instruction,
  getMintSize,
  getMintToInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";

import {
  deriveAssociatedTokenAccount,
  getCancelProposalInstructionForOwner,
  getCreateProposalInstructions,
  getFlagActionErrorInstructionForOwner,
  getGovernanceConfigAction,
  getInsertProposalTransactionInstruction,
  getSignOffProposalInstructionForOwner,
  getTreasurySolTransferAction,
  getTreasuryTokenAccountCreationAction,
  getTreasuryTokenTransferAction,
  deriveProposalTransaction,
} from "../../../modules/stake-voter/clients/js/index.js";
import {
  activateVoter,
  castVote,
  finalizeProposal,
  getExecuteInstructions,
  readGovernance,
  vetoProposal,
} from "../../../modules/stake-voter/scripts/lib/dao-actions.js";
import { parseDaoConfig } from "../../../modules/stake-voter/scripts/lib/dao-config.js";
import {
  type DaoDeployment,
  getDaoSetupTransactions,
  toGovernanceConfig,
} from "../../../modules/stake-voter/scripts/lib/dao-setup.js";
import { createRpcClient } from "../../../modules/stake-voter/scripts/lib/rpc-client.js";
import {
  getStakeInstruction,
  localProgramAddresses,
  repositoryRoot,
} from "../../../modules/stake-voter/scripts/lib/staking-instructions.js";

const RPC_URL = process.env.DAO_LOCALNET_RPC_URL ?? "http://127.0.0.1:18899";
const APP_ORIGIN = process.env.DAO_APP_ORIGIN ?? "http://localhost:5183";
const appDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const documentDirectory = path.join(appDirectory, "public/localnet-docs");
const walletDirectory = path.join(repositoryRoot, "target/dao-localnet/wallets");

const EFFECT_DECIMALS = 6;
const EFFECT = 1_000_000n;
const SOL = 1_000_000_000n;
const SECONDS_PER_DAY = 86_400;

/** Short times, so the seeded votes are decided in seconds. */
const SEED_VOTING_SECONDS = 60;
const SEED_HOLD_UP_SECONDS = 4;

if (!/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(RPC_URL)) {
  throw new Error(`Refusing to seed ${RPC_URL}. This script is for a local validator only.`);
}

const client = await createRpcClient(RPC_URL, { allowMainnet: false });
const log = (message: string) => console.log(message);

/** A wallet whose secret key can be written to a file for the app to use. */
const createWallet = async (name: string, solAmount = 100n) => {
  const privateKeyBytes = crypto.getRandomValues(new Uint8Array(32));
  const signer = await createKeyPairSignerFromPrivateKeyBytes(privateKeyBytes);
  // The usual keypair file: the private key followed by the public key.
  const secretKey = [
    ...privateKeyBytes,
    ...getAddressEncoder().encode(signer.address),
  ];
  mkdirSync(walletDirectory, { recursive: true });
  writeFileSync(path.join(walletDirectory, `${name}.json`), JSON.stringify(secretKey));
  await client.airdrop(signer.address, solAmount);
  return { name, signer, secretKey };
};

const readGovernanceProgram = (): Address => {
  const secretKeyBytes: number[] = JSON.parse(
    readFileSync(
      path.join(repositoryRoot, "target/deploy-governance/spl_governance-keypair.json"),
      "utf-8",
    ),
  );
  return getAddressDecoder().decode(Uint8Array.from(secretKeyBytes.slice(32)));
};

log("1. Wallets and a stand-in for the EFFECT mint");
const deployer = await createWallet("deployer");
const you = await createWallet("you");
const largeStaker = await createWallet("large-staker");
const mediumStaker = await createWallet("medium-staker");
const recipient = await createWallet("recipient", 1n);
const councilMembers = [
  await createWallet("council-1"),
  await createWallet("council-2"),
  await createWallet("council-3"),
];

const effectMint = await createSignerFromKeyPair(await generateKeyPair());
await client.send(deployer.signer, [
  getCreateAccountInstruction({
    payer: deployer.signer,
    newAccount: effectMint,
    lamports: await client.rpc
      .getMinimumBalanceForRentExemption(BigInt(getMintSize()))
      .send(),
    space: getMintSize(),
    programAddress: TOKEN_PROGRAM_ADDRESS,
  }),
  getInitializeMint2Instruction({
    mint: effectMint.address,
    decimals: EFFECT_DECIMALS,
    mintAuthority: deployer.signer.address,
  }),
]);
const mintTo = async (owner: Address, wholeTokens: bigint) => {
  const tokenAccount = await deriveAssociatedTokenAccount({
    owner,
    mint: effectMint.address,
  });
  await client.send(deployer.signer, [
    getCreateAssociatedTokenIdempotentInstruction({
      payer: deployer.signer,
      ata: tokenAccount,
      owner,
      mint: effectMint.address,
    }),
    getMintToInstruction({
      mint: effectMint.address,
      token: tokenAccount,
      mintAuthority: deployer.signer,
      amount: wholeTokens * EFFECT,
    }),
  ]);
  return tokenAccount;
};

log("2. Stakes");
const stakers: [typeof you, bigint][] = [
  [you, 170_000n],
  [largeStaker, 2_000_000n],
  [mediumStaker, 400_000n],
];
const tokenAccounts = new Map<Address, Address>();
for (const [staker, stakedTokens] of stakers) {
  // Liquid EFFECT on top of the stake pays the proposal fees.
  tokenAccounts.set(
    staker.signer.address,
    await mintTo(staker.signer.address, stakedTokens + 20_000n),
  );
  await client.send(staker.signer, [
    await getStakeInstruction({
      staker: staker.signer,
      mint: effectMint.address,
      stakeAccount: await createSignerFromKeyPair(await generateKeyPair()),
      amount: stakedTokens * EFFECT,
    }),
  ]);
  log(`   ${staker.name} staked ${stakedTokens} EFFECT`);
}

log("3. The DAO");
const seedConfig = parseDaoConfig({
  realmName: `Effect DAO app ${Date.now().toString(36)}`,
  votingBaseTimeSeconds: SEED_VOTING_SECONDS,
  minTransactionHoldUpTimeSeconds: SEED_HOLD_UP_SECONDS,
  depositExemptProposalCount: 254,
  // Fixture numbers for the local stakes. They answer no open question.
  yesVoteThresholdPercent: 10,
  maxVoterWeight: (10_000_000n * EFFECT).toString(),
  councilMembers: councilMembers.map((member) => member.signer.address),
  councilVetoThresholdPercent: 60,
  councilMintAuthority: deployer.signer.address,
  ageFloorTimestamp: "1736074800",
  ageBonusFullAfterDays: 1000,
  maxAgeBonusBasisPoints: 10000,
  unstakeDelaySeconds: String(7 * SECONDS_PER_DAY),
  proposalFeeAmount: (1000n * EFFECT).toString(),
  minStakeToVoteAmount: (1000n * EFFECT).toString(),
  constitutionHash: "4c6f63616c6e657420636f6e737469747574696f6e2c206e6f74207265616c21",
});
const { deployment, transactions } = await getDaoSetupTransactions({
  config: seedConfig,
  programs: { governanceProgram: readGovernanceProgram(), ...localProgramAddresses },
  governingTokenMint: effectMint.address,
  deployer: deployer.signer,
  councilMint: await createSignerFromKeyPair(await generateKeyPair()),
  mintRentLamports: await client.rpc
    .getMinimumBalanceForRentExemption(BigInt(getMintSize()))
    .send(),
});
for (const instructions of transactions) {
  await client.send(deployer.signer, instructions);
}
const dao = {
  governanceProgram: deployment.governanceProgram,
  stakeVoterProgram: deployment.stakeVoterProgram,
  stakingProgram: deployment.stakingProgram,
  realm: deployment.realm,
  governingTokenMint: deployment.governingTokenMint,
};
await mintTo(deployment.nativeTreasury, 1_000_000n);
await client.send(deployer.signer, [
  getTransferSolInstruction({
    source: deployer.signer,
    destination: deployment.nativeTreasury,
    amount: 50n * SOL,
  }),
]);
for (const [staker] of stakers) {
  await activateVoter(client, deployment, staker.signer);
}
log(`   realm ${deployment.realm}`);

/*
 * Proposals
 */

let documentCount = 0;
const writeDocument = (document: {
  summary: string;
  description: string;
  discussionUrl?: string;
  offChain?: { executor: string; outcome: string };
}) => {
  documentCount += 1;
  mkdirSync(documentDirectory, { recursive: true });
  const fileName = `${deployment.realm.slice(0, 8)}-${documentCount}.json`;
  writeFileSync(
    path.join(documentDirectory, fileName),
    JSON.stringify(
      {
        format: "effect-dao-proposal/1",
        summary: document.summary,
        discussionUrl: document.discussionUrl ?? "https://discord.com/invite/effectnetwork",
        description: document.description,
        offChain: document.offChain ?? null,
      },
      null,
      2,
    ),
  );
  return `${APP_ORIGIN}/localnet-docs/${fileName}`;
};

const createSeedProposal = async (
  author: typeof you,
  {
    title,
    document,
    actions = [],
    holdUpTimeSeconds,
    signOff = true,
    votes = [],
  }: {
    title: string;
    document: Parameters<typeof writeDocument>[0];
    actions?: IInstruction[][];
    holdUpTimeSeconds?: number;
    signOff?: boolean;
    /** Cast right away, while the short voting time of the seed still runs. */
    votes?: [typeof you, "yes" | "no"][];
  },
) => {
  const governance = await readGovernance(client, deployment);
  const { proposal, instructions } = await getCreateProposalInstructions({
    dao,
    governance: deployment.governance,
    proposer: author.signer,
    stakeAccounts: await client.getStakeAccounts(
      deployment.stakingProgram,
      author.signer.address,
    ),
    feePayer: author.signer,
    feePayerTokenAccount: tokenAccounts.get(author.signer.address) as Address,
    proposalFeeDestination: deployment.treasuryTokenAccount,
    payer: author.signer,
    proposalSeed: (await createSignerFromKeyPair(await generateKeyPair())).address,
    name: title,
    descriptionLink: writeDocument(document),
  });
  await client.send(author.signer, instructions);
  for (const [transactionIndex, actionInstructions] of actions.entries()) {
    const { instruction } = await getInsertProposalTransactionInstruction({
      dao,
      governance: deployment.governance,
      proposal,
      proposer: author.signer,
      payer: author.signer,
      transactionIndex,
      holdUpTimeSeconds:
        holdUpTimeSeconds ?? governance.config.minTransactionHoldUpTime,
      instructions: actionInstructions,
    });
    await client.send(author.signer, [instruction]);
  }
  if (signOff) {
    await client.send(author.signer, [
      await getSignOffProposalInstructionForOwner({
        dao,
        governance: deployment.governance,
        proposal,
        proposer: author.signer,
      }),
    ]);
  }
  for (const [voter, choice] of votes) {
    await castVote(client, deployment, voter.signer, proposal, choice);
  }
  log(`   ${title}`);
  return proposal;
};

const sendSol = (toWallet: Address, solAmount: bigint) => [
  getTreasurySolTransferAction({
    nativeTreasury: deployment.nativeTreasury,
    recipient: toWallet,
    lamports: solAmount * SOL,
  }),
];
const sendEffect = async (toWallet: Address, wholeTokens: bigint) => {
  const destinationTokenAccount = await deriveAssociatedTokenAccount({
    owner: toWallet,
    mint: effectMint.address,
  });
  return [
    getTreasuryTokenAccountCreationAction({
      nativeTreasury: deployment.nativeTreasury,
      associatedTokenAccount: destinationTokenAccount,
      owner: toWallet,
      mint: effectMint.address,
    }),
    getTreasuryTokenTransferAction({
      nativeTreasury: deployment.nativeTreasury,
      sourceTokenAccount: deployment.treasuryTokenAccount,
      mint: effectMint.address,
      decimals: EFFECT_DECIMALS,
      destinationTokenAccount,
      amount: wholeTokens * EFFECT,
    }),
  ];
};
const newRecipient = async () =>
  (await createSignerFromKeyPair(await generateKeyPair())).address;

const executeAction = async (proposal: Address, actionIndex: number) => {
  const executeInstructions = await getExecuteInstructions(client, deployment, proposal);
  const proposalTransaction = await deriveProposalTransaction({
    ...dao,
    proposal,
    optionIndex: 0,
    transactionIndex: actionIndex,
  });
  const executeInstruction = executeInstructions.find(
    (instruction) => instruction.accounts?.[2]?.address === proposalTransaction,
  );
  if (!executeInstruction) throw new Error(`Transaction ${actionIndex} is not pending.`);
  return client.send(deployer.signer, [executeInstruction]);
};

log("4. Proposals that will be decided");
const completed = await createSeedProposal(largeStaker, {
  title: "Add a developer docs bounty",
  document: {
    summary: "Pay 12 SOL from the treasury for the developer docs bounty.",
    description:
      "## Summary\nPay the winner of the developer docs bounty.\n\n### Why\n- The docs for the task API were rewritten.\n- The bounty was announced in September.\n",
  },
  actions: [sendSol(recipient.signer.address, 12n)],
  votes: [[largeStaker, "yes"], [mediumStaker, "yes"], [you, "yes"]],
});
const ready = await createSeedProposal(mediumStaker, {
  title: "Pay the security audit invoice",
  document: {
    summary: "Pay 40,000 EFFECT from the treasury for the plugin audit.",
    description:
      "## Summary\nThe audit of the voting plugin is done. This pays the invoice.\n\n| Item | Amount |\n|---|---|\n| Plugin audit | 40,000 EFFECT |\n",
  },
  actions: [await sendEffect(await newRecipient(), 40_000n)],
  votes: [[largeStaker, "yes"]],
});
const defeated = await createSeedProposal(mediumStaker, {
  title: "Swap 5% of the treasury EFFECT to SOL",
  document: {
    summary: "Send 50,000 EFFECT to a market maker to swap for SOL.",
    description: "## Summary\nDiversify the treasury.\n",
  },
  actions: [await sendEffect(await newRecipient(), 50_000n)],
  votes: [[largeStaker, "no"], [mediumStaker, "yes"], [you, "no"]],
});
const executing = await createSeedProposal(largeStaker, {
  title: "Fund the hackathon prizes",
  document: {
    summary: "Three prizes paid from the treasury: 2 in EFFECT and 1 in SOL.",
    description:
      "## Summary\nPrizes for the three winning teams.\n\n1. First place: 30,000 EFFECT\n2. Second place: 15,000 EFFECT\n3. Community pick: 5 SOL\n",
  },
  actions: [
    await sendEffect(await newRecipient(), 30_000n),
    await sendEffect(await newRecipient(), 15_000n),
    sendSol(recipient.signer.address, 5n),
  ],
  votes: [[largeStaker, "yes"], [you, "yes"], [mediumStaker, "no"]],
});
const signal = await createSeedProposal(you, {
  title: "Signal: prioritise the mobile worker app in 2027",
  document: {
    summary: "A signal on whether the next roadmap should put the mobile worker app first.",
    description:
      "## Summary\nA non-binding signal. Nothing runs on-chain if this passes.\n",
    offChain: {
      executor: "The Effect product team",
      outcome:
        "The team publishes a 2027 roadmap draft with the mobile worker app first, within 30 days.",
    },
  },
  votes: [[largeStaker, "yes"], [mediumStaker, "yes"]],
});
const governanceConfigNow = (await readGovernance(client, deployment)).config;
const vetoed = await createSeedProposal(mediumStaker, {
  title: "Remove the hold-up",
  document: {
    summary: "Set the hold-up to zero so passed proposals execute at once.",
    description: "## Summary\nMake execution faster.\n",
  },
  actions: [
    [
      getGovernanceConfigAction({
        dao,
        governance: deployment.governance,
        config: { ...governanceConfigNow, minTransactionHoldUpTime: 0 },
      }),
    ],
  ],
  votes: [[largeStaker, "yes"]],
});
for (const member of councilMembers.slice(0, 2)) {
  await vetoProposal(client, deployment, member.signer, vetoed);
}
const cancelled = await createSeedProposal(you, {
  title: "Sponsor a conference booth",
  document: {
    summary: "Withdrawn by its author before the vote ended.",
    description: "## Summary\nA booth at a conference in spring.\n",
  },
  actions: [sendSol(recipient.signer.address, 20n)],
});
await client.send(you.signer, [
  await getCancelProposalInstructionForOwner({
    dao,
    governance: deployment.governance,
    proposal: cancelled,
    proposer: you.signer,
  }),
]);
const failing = await createSeedProposal(largeStaker, {
  title: "Buy back EFFECT for the grants pool",
  document: {
    summary: "Send 5,000,000 EFFECT to the grants pool, more than the treasury holds.",
    description: "## Summary\nThis action cannot run until the treasury holds enough.\n",
  },
  actions: [await sendEffect(await newRecipient(), 5_000_000n)],
  votes: [[largeStaker, "yes"]],
});
const holdUp = await createSeedProposal(largeStaker, {
  title: "Retain an auditor for the first quarter",
  document: {
    summary: "Pay 60,000 EFFECT after a longer hold-up of 7 days.",
    description: "## Summary\nA retainer for audits in the first quarter.\n",
  },
  actions: [await sendEffect(await newRecipient(), 60_000n)],
  holdUpTimeSeconds: 7 * SECONDS_PER_DAY,
  votes: [[largeStaker, "yes"]],
});
// The last one sets the real voting times, so what follows stays open.
const longTimes = await createSeedProposal(largeStaker, {
  title: "Set voting to 5 days with a 2 day hold-up",
  document: {
    summary: "Voting time 5 days, hold-up 2 days.",
    description:
      "## Summary\nThe launch settings for voting. Voting time stays under the 7 day unstake delay.\n",
  },
  actions: [
    [
      getGovernanceConfigAction({
        dao,
        governance: deployment.governance,
        config: toGovernanceConfig({
          ...seedConfig,
          votingBaseTimeSeconds: 5 * SECONDS_PER_DAY,
          minTransactionHoldUpTimeSeconds: 2 * SECONDS_PER_DAY,
        }),
      }),
    ],
  ],
  votes: [[largeStaker, "yes"]],
});

log("5. Waiting for the votes to end, then finalize and execute");
await client.waitUntilChainTime(
  (await client.getChainTime()) + BigInt(SEED_VOTING_SECONDS + 1),
);
for (const proposal of [completed, ready, defeated, executing, signal, failing, holdUp, longTimes]) {
  await finalizeProposal(client, deployment, deployer.signer, proposal);
}
await client.waitUntilChainTime(
  (await client.getChainTime()) + BigInt(SEED_HOLD_UP_SECONDS + 1),
);
await executeAction(completed, 0);
await executeAction(executing, 0);
await client.sendExpectingFailure(deployer.signer, [
  ...(await getExecuteInstructions(client, deployment, failing)),
]);
await client.send(largeStaker.signer, [
  await getFlagActionErrorInstructionForOwner({
    dao,
    proposal: failing,
    proposalTransaction: await deriveProposalTransaction({
      ...dao,
      proposal: failing,
      optionIndex: 0,
      transactionIndex: 0,
    }),
    proposer: largeStaker.signer,
  }),
]);
await executeAction(longTimes, 0);

log("6. Proposals that stay open");
await createSeedProposal(you, {
  title: "Fund Q4 community grants",
  document: {
    summary: "Transfer 250,000 EFFECT and 25 SOL from the treasury to three recipients.",
    description:
      "## Summary\nFund the Q4 community grants program with 250,000 EFFECT and 25 SOL.\n\n### Why now\n- Q3 grants funded 11 builders and all milestones shipped.\n- The grants balance reaches zero before the end of November.\n\n### Budget\n| Recipient | Purpose | Amount |\n|---|---|---|\n| Grants | Grants to builders | 200,000 EFFECT |\n| Community fund | Events and bounties | 50,000 EFFECT |\n| Operations | Payment fees | 25 SOL |\n\n### Reporting\nA public report follows each quarter.\n",
  },
  actions: [
    await sendEffect(await newRecipient(), 200_000n),
    await sendEffect(await newRecipient(), 50_000n),
    sendSol(recipient.signer.address, 25n),
  ],
  votes: [[mediumStaker, "yes"]],
});
await createSeedProposal(largeStaker, {
  title: "Reduce voting time from 5 days to 4 days",
  document: {
    summary: "Shorten the voting time by one day.",
    description: "## Summary\nMost votes are cast in the first three days.\n",
  },
  actions: [
    [
      getGovernanceConfigAction({
        dao,
        governance: deployment.governance,
        config: {
          ...(await readGovernance(client, deployment)).config,
          votingBaseTime: 4 * SECONDS_PER_DAY,
        },
      }),
    ],
  ],
  votes: [[you, "yes"], [mediumStaker, "no"]],
});
await createSeedProposal(you, {
  title: "Translate the worker app into Spanish",
  document: {
    summary: "A submission that stopped before sign-off, left as an on-chain draft.",
    description: "## Summary\nPay a translator from the treasury.\n",
  },
  actions: [await sendEffect(await newRecipient(), 8_000n)],
  signOff: false,
});

const deploymentForApp: DaoDeployment = deployment;
writeFileSync(
  path.join(appDirectory, ".env.local"),
  [
    "# Written by scripts/seed-localnet.ts. Local test values only.",
    "VITE_DAO_CLUSTER=localnet",
    `VITE_DAO_RPC_URL=${RPC_URL}`,
    `VITE_DAO_GOVERNANCE_PROGRAM=${deploymentForApp.governanceProgram}`,
    `VITE_DAO_STAKE_VOTER_PROGRAM=${deploymentForApp.stakeVoterProgram}`,
    `VITE_DAO_STAKING_PROGRAM=${deploymentForApp.stakingProgram}`,
    `VITE_DAO_REALM=${deploymentForApp.realm}`,
    `VITE_DAO_GOVERNING_TOKEN_MINT=${deploymentForApp.governingTokenMint}`,
    `VITE_DAO_DEV_WALLET_SECRET_KEY=${JSON.stringify(you.secretKey)}`,
    // The dev server's stand-in, so test descriptions stay on this machine.
    `VITE_DAO_DESCRIPTION_UPLOAD_URL=${APP_ORIGIN}/localnet-upload`,
    `VITE_DAO_DESCRIPTION_GATEWAY_URL=${APP_ORIGIN}/localnet-docs/`,
    "",
  ].join("\n"),
);
log(`\nWrote ${path.join(appDirectory, ".env.local")}`);
log(`Test wallets are in ${walletDirectory}. council-1.json can veto.`);
