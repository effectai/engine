<script setup lang="ts">
// Puts the draft on-chain, one wallet approval after another. What is
// confirmed is on-chain for good, so a submission that stops can be picked up
// where it stopped.
import { type Address, address } from "@solana/kit";
import { computed, onMounted, ref } from "vue";
import { RouterLink } from "vue-router";

import { useActions } from "../../composables/useActions";
import { useDaoState, useProposals, useVoter } from "../../composables/useDao";
import { copyText } from "../../composables/useUi";
import { useEligibility, useWizard } from "../../composables/useWizard";
import { getExplorerUrl, useAppConfig } from "../../config";
import { sendTransaction, TransactionExpiredError, TransactionFailedError, WalletRejectedError } from "../../lib/chain/send";
import { walletSigner } from "../../lib/chain/wallet";
import { uploadDocument } from "../../lib/dao/document";
import { deleteDraft } from "../../lib/dao/drafts";
import { getCancelSteps, getProposalAddress, getSubmissionProgress, getSubmitSteps, newProposalSeed } from "../../lib/dao/flows";
import { fetchVoterState } from "../../lib/dao/voter";
import { formatAmount, formatDateTimeUtc, formatProposalNumber } from "../../lib/format";
import AppIcon from "../AppIcon.vue";

type RowStatus = "todo" | "now" | "done" | "failed";
type Row = { label: string; status: RowStatus; signature: string | null; note: string };
type Phase = "idle" | "running" | "interrupted" | "finished";

const props = defineProps<{ autoStart: boolean }>();
const emit = defineEmits<{ backToReview: [] }>();

const config = useAppConfig();
const { rpc, run, refresh } = useActions();
const { draft, buildActions } = useWizard();
const { data: dao } = useDaoState();
const { data: voter } = useVoter();
const { data: proposals } = useProposals();
const { fee } = useEligibility();
const symbol = config.governingToken.symbol;
const decimals = computed(() => dao.value?.governingMint.decimals ?? 0);
const TYPE_LABELS = { text: "Text", transfer: "Treasury transfer", config: "Config change" };

const phase = ref<Phase>("idle");
const rows = ref<Row[]>([]);
const problem = ref<{ title: string; message: string } | null>(null);
/** Whether the proposal account exists, which is when its text is final. */
const isOnChain = ref(false);
const votingEndsAt = ref<bigint | null>(null);

const proposalAddress = computed(() => draft.value.submission?.proposalAddress ?? null);
const submitted = computed(() => proposals.value?.find((proposal) => proposal.address === proposalAddress.value) ?? null);
const doneCount = computed(() => rows.value.filter((row) => row.status === "done").length);
const failedIndex = computed(() => rows.value.findIndex((row) => row.status === "failed"));

const describeProblem = (error: unknown, stepNumber: number) => {
  if (error instanceof WalletRejectedError) {
    return { title: `Step ${stepNumber} did not go through.`, message: "You rejected the request in your wallet. Nothing was charged for this step." };
  }
  if (error instanceof TransactionExpiredError) {
    return { title: `Step ${stepNumber} was not confirmed in time.`, message: "Solana did not confirm it before it expired. Nothing was spent beyond the network fee." };
  }
  if (error instanceof TransactionFailedError) {
    return { title: `Step ${stepNumber} failed.`, message: `${error.reason} ${error.wasSent ? "A small network fee was charged." : "Nothing was sent."}` };
  }
  return { title: `Step ${stepNumber} did not go through.`, message: error instanceof Error ? error.message : String(error) };
};

const start = async () => {
  const signer = walletSigner.value;
  if (!dao.value || !signer) {
    problem.value = { title: "No wallet is connected.", message: "Connect the wallet that started this proposal and try again." };
    phase.value = "interrupted";
    return;
  }
  phase.value = "running";
  problem.value = null;
  // Rows confirmed in an earlier attempt stay. The rest is planned again.
  const confirmedRows = rows.value.filter((row) => row.status === "done");
  rows.value = confirmedRows;
  let stepNumber = confirmedRows.length + 1;

  try {
    if (!draft.value.submission) {
      rows.value.push({ label: "Store the description", status: "now", signature: null, note: "No wallet approval needed." });
      const descriptionLink = await uploadDocument(config, {
        summary: draft.value.summary.trim(),
        discussionUrl: draft.value.discussionUrl.trim(),
        description: draft.value.description,
        offChain:
          draft.value.type === "text" && (draft.value.offChainExecutor.trim() || draft.value.offChainOutcome.trim())
            ? { executor: draft.value.offChainExecutor.trim(), outcome: draft.value.offChainOutcome.trim() }
            : null,
      });
      const proposalSeed = await newProposalSeed();
      // Saved before anything is sent, so a retry creates the same proposal.
      draft.value.submission = {
        proposalSeed,
        proposalAddress: await getProposalAddress(dao.value, address(proposalSeed)),
        descriptionLink,
      };
      rows.value[rows.value.length - 1].status = "done";
      stepNumber += 1;
    }

    const { proposalSeed, descriptionLink } = draft.value.submission;
    const proposal = address(draft.value.submission.proposalAddress);
    const actions = await buildActions();
    const progress = await getSubmissionProgress(rpc, dao.value, proposal, actions.length);
    isOnChain.value = progress.isCreated;
    const steps = await getSubmitSteps({
      dao: dao.value,
      // Read again, so a setup step confirmed in an earlier attempt is not repeated.
      voter: await fetchVoterState(rpc, dao.value, signer.address),
      signer,
      proposalSeed: proposalSeed as Address,
      title: draft.value.title.trim(),
      descriptionLink,
      actions,
      progress,
    });
    const firstStepRow = rows.value.length;
    rows.value.push(...steps.map((step): Row => ({ label: step.label, status: "todo", signature: null, note: "" })));

    for (const [stepIndex, step] of steps.entries()) {
      const row = rows.value[firstStepRow + stepIndex];
      row.status = "now";
      row.note = "Preparing.";
      stepNumber = firstStepRow + stepIndex + 1;
      row.signature = await sendTransaction({
        rpc,
        feePayer: signer,
        instructions: await step.build(),
        onStage: (stage) => {
          row.note = { preparing: "Preparing.", awaitingWallet: "Waiting for you to approve in your wallet.", sending: "Sending.", confirming: "Confirming on Solana.", confirmed: "Confirmed." }[stage];
        },
      });
      row.status = "done";
      row.note = "Confirmed.";
      isOnChain.value = true;
      await refresh();
    }

    votingEndsAt.value = BigInt(Math.floor(Date.now() / 1000) + dao.value.governance.config.votingBaseTime);
    phase.value = "finished";
    deleteDraft(config, draft.value.id);
  } catch (error) {
    const failedRow = rows.value.find((row) => row.status === "now");
    if (failedRow) {
      failedRow.status = "failed";
      failedRow.note = error instanceof WalletRejectedError ? "Rejected in wallet" : "Stopped";
    }
    problem.value = describeProblem(error, stepNumber);
    phase.value = "interrupted";
  }
};

const copyLink = () =>
  copyText(`${window.location.origin}/proposals/${proposalAddress.value}`);

const cancelProposal = async () => {
  const signer = walletSigner.value;
  if (!dao.value || !signer || !proposalAddress.value) return;
  const wasCancelled = await run({
    title: "Cancel the proposal",
    subtitle: draft.value.title,
    steps: getCancelSteps(dao.value, signer, address(proposalAddress.value)),
    doneTitle: "Proposal cancelled",
    doneMessage: "The proposal is cancelled on-chain. Your draft is kept in this browser.",
  });
  if (!wasCancelled) return;
  draft.value.submission = null;
  rows.value = [];
  emit("backToReview");
};

onMounted(async () => {
  if (props.autoStart) {
    void start();
    return;
  }
  // Opened again later: find out how far the earlier attempt got.
  if (dao.value && proposalAddress.value) {
    const progress = await getSubmissionProgress(rpc, dao.value, address(proposalAddress.value), 0);
    isOnChain.value = progress.isCreated;
    if (progress.isSignedOff) {
      phase.value = "finished";
      deleteDraft(config, draft.value.id);
    }
  }
});
</script>

<template>
  <div>
    <div class="fc g4" style="margin-bottom: 20px"><h2 class="t24 b tight">Submit</h2><p class="muted t14">Keep this page open and approve each request in your wallet. If you leave, you can pick up where you stopped.</p></div>

    <div v-if="phase === 'finished'" class="card w p32 fc ac g16 ctr">
      <span class="st-dot done" style="width: 48px; height: 48px"><AppIcon name="check" :size="24" /></span>
      <h3 class="t24 b tight">Submitted</h3>
      <p class="muted t14 lh" style="max-width: 480px">{{ submitted ? formatProposalNumber(submitted.number) : "Your proposal" }} is live.<template v-if="votingEndsAt"> Stakers can vote until {{ formatDateTimeUtc(votingEndsAt) }}.</template> Share the link in the DAO discussion to get votes in.</p>
      <div class="f g12 wr jc">
        <RouterLink v-if="proposalAddress" class="btn btn-primary" :to="`/proposals/${proposalAddress}`">View proposal</RouterLink>
        <button v-if="proposalAddress" type="button" class="btn" @click="copyLink">Copy link</button>
      </div>
    </div>

    <div v-else class="ga2" style="align-items: start">
      <div :class="['card', 'w', 'p24', 'fc', 'g16']" :style="phase === 'interrupted' ? 'border: 2px solid #a8433d' : ''">
        <template v-if="phase === 'idle'">
          <div class="alert al-info"><AppIcon name="info" /><div><b>{{ isOnChain ? "This submission stopped before the last step." : "Ready to submit." }}</b> {{ isOnChain ? "The proposal is created on-chain but not open for voting. Continue to finish it." : "Nothing is on-chain yet." }}</div></div>
          <div class="f g12 wr">
            <button type="button" class="btn btn-primary" :disabled="!voter" @click="start">{{ isOnChain ? "Continue submitting" : "Start submitting" }}</button>
            <button v-if="!isOnChain" type="button" class="btn" @click="emit('backToReview')">Back to review</button>
            <button v-else type="button" class="btn btn-ghost" @click="cancelProposal">Cancel proposal</button>
          </div>
        </template>
        <template v-else>
          <div class="f jb ac"><span class="eyebrow">{{ phase === "interrupted" ? "Stopped" : "In progress" }}</span><span class="tag">{{ doneCount }} of {{ rows.length }} done</span></div>
          <div class="pb" role="progressbar" aria-valuemin="0" :aria-valuemax="rows.length" :aria-valuenow="doneCount"><i :style="{ width: `${rows.length === 0 ? 0 : (doneCount / rows.length) * 100}%` }"></i></div>
          <div v-if="problem" class="alert al-err" role="alert"><AppIcon name="alertCircle" /><div><b>{{ problem.title }}</b> {{ problem.message }}{{ doneCount > 0 ? " The steps before it are saved." : "" }}</div></div>
          <div class="fc">
            <div v-for="(row, index) in rows" :key="index" class="st-row">
              <span :class="['st-dot', row.status === 'done' ? 'done' : row.status === 'now' ? 'now' : row.status === 'failed' ? 'bad' : '']">
                <AppIcon v-if="row.status === 'done'" name="check" :size="14" />
                <AppIcon v-else-if="row.status === 'now'" name="spinner" :size="14" spin />
                <AppIcon v-else-if="row.status === 'failed'" name="x" :size="14" />
                <template v-else>{{ index + 1 }}</template>
              </span>
              <div class="fc g4 fl1">
                <span :class="['b', 't14', row.status === 'todo' ? 'muted' : '']">{{ index + 1 }}. {{ row.label }}</span>
                <span class="muted t13">{{ row.note || (row.status === "todo" ? "Starts after the step before it." : "") }} <a v-if="row.signature" class="edit" style="font-weight: 500" :href="getExplorerUrl(config, 'tx', row.signature)" target="_blank" rel="noopener noreferrer">View on explorer</a></span>
              </div>
              <span v-if="row.status === 'done'" class="chip chip-completed">Done</span>
              <span v-else-if="row.status === 'now'" class="chip chip-waiting">Waiting</span>
              <span v-else-if="row.status === 'failed'" class="chip chip-error">Stopped</span>
              <span v-else class="chip chip-draft">Not started</span>
            </div>
          </div>
          <div v-if="phase === 'running'" class="alert al-info t13"><AppIcon name="info" /><div>Your proposal is not open for voting until the last step is confirmed.</div></div>
          <div v-if="phase === 'interrupted'" class="f g12 wr">
            <button type="button" class="btn btn-primary" @click="start">Retry step {{ failedIndex >= 0 ? failedIndex + 1 : doneCount + 1 }}</button>
            <RouterLink class="btn" to="/proposals">Save as draft and leave</RouterLink>
            <button v-if="isOnChain" type="button" class="btn btn-ghost" @click="cancelProposal">Cancel proposal</button>
            <button v-else type="button" class="btn btn-ghost" @click="emit('backToReview')">Back to review</button>
          </div>
        </template>
      </div>

      <div class="fc g16">
        <div class="card w p20 fc g12">
          <span class="eyebrow">Proposal</span>
          <div class="fc g4"><span class="t18 b break">{{ draft.title }}</span></div>
          <div v-if="draft.type" class="kv"><span>Type</span><span class="b">{{ TYPE_LABELS[draft.type] }}</span></div>
          <div class="kv"><span>Proposal fee</span><span class="b">{{ formatAmount(fee, decimals) }} {{ symbol }}</span></div>
        </div>
        <div class="card w p20 fc g12">
          <span class="eyebrow">If something goes wrong</span>
          <p class="t14 lh muted">Each step is saved as soon as it confirms. The fee is charged in the step that creates the proposal. From that step on the title and description are on-chain and cannot change, and the proposal stays a draft until the last step. You can resume from the step that stopped, or cancel it.</p>
        </div>
      </div>
    </div>
  </div>
</template>
