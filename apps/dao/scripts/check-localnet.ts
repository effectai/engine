import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { address, createKeyPairSignerFromBytes, type KeyPairSigner } from "@solana/kit";
import { getProposalStage, getVoteTally } from "@effectai/stake-voter";

import { parseAppConfig } from "../src/config";
import { createRpc, getChainTime } from "../src/lib/chain/rpc";
import { sendTransaction, type TransactionStage } from "../src/lib/chain/send";
import { buildDraftActions, summarizeAction, summarizeOutflow } from "../src/lib/dao/actions";
import { newDraft, newTransferDraft } from "../src/lib/dao/drafts";
import {
  type FlowStep,
  getCancelSteps,
  getProposalAddress,
  getSubmissionProgress,
  getSubmitSteps,
  getVoteSteps,
  newProposalSeed,
} from "../src/lib/dao/flows";
import { fetchProposals, PROPOSAL_TYPE_LABELS } from "../src/lib/dao/proposals";
import { fetchDaoState } from "../src/lib/dao/state";
import { fetchAllStakes, fetchTreasury } from "../src/lib/dao/treasury";
import {
  fetchVoterState,
  getStakeVotingPowers,
  isVotingActivated,
  sumVotingPower,
} from "../src/lib/dao/voter";
import { formatAmount, formatProposalNumber, formatSol } from "../src/lib/format";

const appDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const settings = Object.fromEntries(
  readFileSync(path.join(appDirectory, ".env.local"), "utf-8")
    .split("\n")
    .filter((line) => line.includes("=") && !line.startsWith("#"))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
);
const configResult = parseAppConfig(settings);
if (!configResult.ok) throw new Error(configResult.problems.join(" "));
const { config } = configResult;
if (config.cluster !== "localnet" || !config.devWalletSecretKey) {
  throw new Error("This check only runs against the seeded local validator.");
}

let failureCount = 0;
const check = (what: string, isOk: boolean, detail = "") => {
  if (!isOk) failureCount += 1;
  console.log(`  ${isOk ? "ok  " : "FAIL"} ${what}${detail ? `: ${detail}` : ""}`);
};

const rpc = createRpc(config.rpcUrl);
const wallet: KeyPairSigner = await createKeyPairSignerFromBytes(
  Uint8Array.from(JSON.parse(config.devWalletSecretKey) as number[]),
);

const runSteps = async (steps: FlowStep[]) => {
  for (const step of steps) {
    const stages: TransactionStage[] = [];
    await sendTransaction({
      rpc,
      feePayer: wallet,
      instructions: await step.build(),
      onStage: (stage) => stages.push(stage),
    });
    console.log(`       sent "${step.label}" (${stages.join(", ")})`);
  }
};

console.log("Reading the DAO");
const dao = await fetchDaoState(rpc, config);
const now = await getChainTime(rpc);
const { decimals } = dao.governingMint;
check("realm name", dao.realm.name.startsWith("Effect DAO app"), dao.realm.name);
check(
  "max voter weight",
  dao.configuredMaxVoterWeight === 10_000_000n * 10n ** BigInt(decimals),
  formatAmount(dao.configuredMaxVoterWeight, decimals),
);
check("voting time after the seed", dao.governance.config.votingBaseTime === 5 * 86_400);
check("deposit is off", dao.governance.config.depositExemptProposalCount === 254);

const readAll = async () => {
  const proposals = await fetchProposals(rpc, dao);
  const chainTime = await getChainTime(rpc);
  return proposals.map((proposal) => ({
    proposal,
    stage: getProposalStage({
      proposal: proposal.account,
      governanceConfig: dao.governance.config,
      currentUnixTimestamp: chainTime,
      holdUpTimes: proposal.actions
        .filter((action) => action.executedAt === null)
        .map((action) => action.holdUpTime),
    }),
  }));
};

console.log("\nProposals");
let all = await readAll();
for (const { proposal, stage } of [...all].reverse()) {
  const tally = getVoteTally({
    proposal: proposal.account,
    governanceConfig: dao.governance.config,
    configuredMaxVoterWeight: dao.configuredMaxVoterWeight,
  });
  const outflow = summarizeOutflow(proposal.actions, dao, config)
    .map((total) => total.text)
    .join(" + ");
  console.log(
    `  ${formatProposalNumber(proposal.number)} ${stage.padEnd(16)} ${PROPOSAL_TYPE_LABELS[proposal.type].padEnd(17)} yes ${formatAmount(tally.yesWeight, decimals).padStart(9)} no ${formatAmount(tally.noWeight, decimals).padStart(9)} voters ${proposal.voteCounts.yes + proposal.voteCounts.no} vetoes ${proposal.voteCounts.veto}  ${proposal.account.name}${outflow ? ` [${outflow}]` : ""}`,
  );
  for (const action of proposal.actions) {
    const summary = summarizeAction(action, dao, config);
    console.log(`         ${action.index + 1}. ${summary.title}. ${summary.detail}`);
  }
}
const stageOf = (title: string) =>
  all.find(({ proposal }) => proposal.account.name === title)?.stage;
const expectedStages: [string, string][] = [
  ["Add a developer docs bounty", "completed"],
  ["Pay the security audit invoice", "readyToExecute"],
  ["Swap 5% of the treasury EFFECT to SOL", "defeated"],
  ["Fund the hackathon prizes", "executing"],
  ["Signal: prioritise the mobile worker app in 2027", "succeeded"],
  ["Remove the hold-up", "vetoed"],
  ["Sponsor a conference booth", "cancelled"],
  ["Buy back EFFECT for the grants pool", "executionError"],
  ["Retain an auditor for the first quarter", "holdUp"],
  ["Set voting to 5 days with a 2 day hold-up", "completed"],
  ["Fund Q4 community grants", "voting"],
  ["Reduce voting time from 5 days to 4 days", "voting"],
  ["Translate the worker app into Spanish", "draft"],
];
for (const [title, expectedStage] of expectedStages) {
  check(`stage of "${title}"`, stageOf(title) === expectedStage, String(stageOf(title)));
}
check(
  "numbered from the oldest",
  all[all.length - 1].proposal.number === 1 &&
    all[all.length - 1].proposal.account.name === "Add a developer docs bounty",
);
check(
  "authors are read",
  all.every(({ proposal }) => proposal.author !== null),
);

console.log("\nThe wallet");
let voter = await fetchVoterState(rpc, dao, wallet.address);
const votingPower = sumVotingPower(
  getStakeVotingPowers(voter.stakes, dao.registrar.config, now),
);
check("one stake of 170,000", voter.stakes.length === 1 && voter.stakes[0].amount === 170_000n * 10n ** BigInt(decimals));
check("voting power is at least the stake", votingPower >= voter.stakes[0].amount, formatAmount(votingPower, decimals));
check("voting is activated", isVotingActivated(voter));
check("constitution is signed", voter.constitution === "signed");
check("holds liquid EFFECT for a fee", voter.tokenBalance >= dao.registrar.config.proposalFeeAmount, formatAmount(voter.tokenBalance, decimals));
check("is not a council member", voter.councilWeight === 0n);

console.log("\nTreasury and stakes");
const treasury = await fetchTreasury(rpc, dao);
check("treasury holds SOL", treasury.lamports > 0n, formatSol(treasury.lamports));
check(
  "treasury holds the governing token first",
  treasury.tokens[0]?.mint === dao.addresses.governingTokenMint,
  treasury.tokens[0] ? formatAmount(treasury.tokens[0].amount, treasury.tokens[0].decimals) : "none",
);
const allStakes = await fetchAllStakes(rpc, dao);
check("three stakers", new Set(allStakes.map((stake) => stake.authority)).size === 3);

console.log("\nVoting");
const openProposal = all.find(
  ({ proposal }) => proposal.account.name === "Fund Q4 community grants",
)?.proposal;
if (!openProposal) throw new Error("The seeded open proposal is missing.");
const myVoteOn = (proposalAddress: string) =>
  all
    .find(({ proposal }) => proposal.address === proposalAddress)
    ?.proposal.votes.find((vote) => vote.voter === wallet.address)?.choice ?? null;
const existingVote = myVoteOn(openProposal.address);
await runSteps(
  getVoteSteps({
    dao,
    voter,
    signer: wallet,
    proposal: openProposal,
    choice: "yes",
    isChange: existingVote !== null,
  }),
);
all = await readAll();
check("the vote is Yes", myVoteOn(openProposal.address) === "yes");
await runSteps(
  getVoteSteps({
    dao,
    voter,
    signer: wallet,
    proposal: openProposal,
    choice: "no",
    isChange: true,
  }),
);
all = await readAll();
check("the vote changed to No in one transaction", myVoteOn(openProposal.address) === "no");

console.log("\nSubmitting a text proposal");
const submit = async (title: string, type: "text" | "transfer") => {
  const draft = { ...newDraft(wallet.address), type, title };
  if (type === "transfer") {
    draft.transfers = [
      { ...newTransferDraft(dao.addresses.governingTokenMint), amount: "1,250.5", recipient: address("11111111111111111111111111111112") },
      { ...newTransferDraft("SOL"), amount: "0.25", recipient: wallet.address },
      { ...newTransferDraft(dao.addresses.governingTokenMint), amount: "300", recipient: wallet.address },
    ];
  }
  const actions = await buildDraftActions(draft, dao, treasury, config);
  const proposalSeed = await newProposalSeed();
  const proposalAddress = await getProposalAddress(dao, proposalSeed);
  voter = await fetchVoterState(rpc, dao, wallet.address);
  const steps = await getSubmitSteps({
    dao,
    voter,
    signer: wallet,
    proposalSeed,
    title,
    descriptionLink: "http://localhost:5183/localnet-docs/none.json",
    actions,
    progress: await getSubmissionProgress(rpc, dao, proposalAddress, actions.length),
  });
  console.log(`       ${steps.length} wallet approval(s): ${steps.map((step) => step.label).join(" | ")}`);
  return { steps, actions, proposalSeed, proposalAddress };
};

const balanceBefore = voter.tokenBalance;
const textSubmission = await submit("Check: a text proposal", "text");
check("a text proposal takes one approval", textSubmission.steps.length === 1);
await runSteps(textSubmission.steps);
all = await readAll();
check("it is open for voting", stageOf("Check: a text proposal") === "voting");
voter = await fetchVoterState(rpc, dao, wallet.address);
check(
  "the fee was charged once",
  balanceBefore - voter.tokenBalance === dao.registrar.config.proposalFeeAmount,
);

console.log("\nSubmitting a transfer proposal, stopping halfway and resuming");
const transferSubmission = await submit("Check: three transfers", "transfer");
check("it holds three transactions", transferSubmission.actions.length === 3);
await runSteps(transferSubmission.steps.slice(0, 1));
all = await readAll();
const progress = await getSubmissionProgress(
  rpc,
  dao,
  transferSubmission.proposalAddress,
  transferSubmission.actions.length,
);
console.log(`       after the first approval: created ${progress.isCreated}, actions stored ${progress.storedActionIndexes.join(",") || "none"}, signed off ${progress.isSignedOff}`);
check("the proposal exists after the first approval", progress.isCreated);
if (!progress.isSignedOff) {
  check("it is a draft until the last step", stageOf("Check: three transfers") === "draft");
  voter = await fetchVoterState(rpc, dao, wallet.address);
  const remainingSteps = await getSubmitSteps({
    dao,
    voter,
    signer: wallet,
    proposalSeed: transferSubmission.proposalSeed,
    title: "Check: three transfers",
    descriptionLink: "http://localhost:5183/localnet-docs/none.json",
    actions: transferSubmission.actions,
    progress,
  });
  check(
    "resuming skips what is on-chain",
    remainingSteps.length === transferSubmission.steps.length - 1,
    `${remainingSteps.length} step(s) left`,
  );
  await runSteps(remainingSteps);
  all = await readAll();
}
check("it is open for voting", stageOf("Check: three transfers") === "voting");
const submitted = all.find(
  ({ proposal }) => proposal.account.name === "Check: three transfers",
)?.proposal;
check("its transactions read back as transfers", submitted?.type === "transfer");
check(
  "its outflow adds up",
  summarizeOutflow(submitted?.actions ?? [], dao, config)
    .map((total) => total.text)
    .join(" + ") === "1,550.5 EFFECT + 0.25 SOL",
  summarizeOutflow(submitted?.actions ?? [], dao, config).map((total) => total.text).join(" + "),
);

console.log("\nCancelling both");
for (const proposalAddress of [textSubmission.proposalAddress, transferSubmission.proposalAddress]) {
  await runSteps(getCancelSteps(dao, wallet, proposalAddress));
}
all = await readAll();
check("the text proposal is cancelled", stageOf("Check: a text proposal") === "cancelled");
check("the transfer proposal is cancelled", stageOf("Check: three transfers") === "cancelled");

console.log(failureCount === 0 ? "\nEvery check passed." : `\n${failureCount} check(s) failed.`);
process.exit(failureCount === 0 ? 0 : 1);
