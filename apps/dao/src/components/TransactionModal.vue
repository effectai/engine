<script setup lang="ts">
// One progress modal for every transaction the app sends.
import { computed } from "vue";

import { closeFlow, flowState, retryFlow } from "../composables/useFlow";
import { useProposalViews } from "../composables/useProposalViews";
import { getExplorerUrl, useAppConfig } from "../config";
import { shortenAddress } from "../lib/format";
import { formatAmount } from "../lib/format";
import AppIcon from "./AppIcon.vue";
import BaseModal from "./BaseModal.vue";
import ResultsBar from "./ResultsBar.vue";

const config = useAppConfig();
const { views, dao } = useProposalViews();
/** After a vote: the proposal with its results as they are now. */
const votedProposal = computed(
  () => views.value.find((view) => view.record.address === flowState.doneProposal) ?? null,
);

const PHASES = [
  { stage: "preparing", label: "Preparing the transaction", help: "Building the instructions." },
  { stage: "awaitingWallet", label: "Approve in your wallet", help: "Open your wallet and approve the request. Nothing is sent until you do." },
  { stage: "sending", label: "Sending to Solana", help: "You can close this and it keeps going." },
  { stage: "confirming", label: "Confirming on Solana", help: "Usually takes a few seconds. You can close this and it keeps going." },
] as const;

const isSingleStep = computed(() => flowState.steps.length === 1);
const phaseIndex = computed(() =>
  Math.max(0, PHASES.findIndex((phase) => phase.stage === flowState.stage)),
);
const currentStepNumber = computed(
  () =>
    flowState.steps.findIndex((step) => step.status === "now" || step.status === "failed") + 1,
);
const isRunning = computed(() => flowState.outcome === "running");
const hasError = computed(() => !isRunning.value && flowState.outcome !== "done");
const isWaitingForWallet = computed(
  () => isRunning.value && (flowState.stage === "awaitingWallet" || flowState.stage === "preparing"),
);
const phaseStatus = (index: number) => {
  if (flowState.outcome === "done" || index < phaseIndex.value) return "done";
  if (index === phaseIndex.value) return hasError.value ? "fail" : "now";
  return "todo";
};
</script>

<template>
  <BaseModal v-if="flowState.isOpen" :label="flowState.title" :dismissible="!isWaitingForWallet" @close="closeFlow">
    <template v-if="flowState.outcome === 'done'">
      <div v-if="votedProposal && dao" class="modal-b fc g16 ac ctr" style="padding-top: 28px">
        <span class="av lg lime-bg" style="border-radius: 50%; border: 1px solid var(--fg); color: var(--fg)"><AppIcon name="check" :size="24" /></span>
        <div class="fc g4"><h2 class="t24 b tight">{{ flowState.doneTitle }}</h2><p class="muted t14">{{ flowState.doneMessage }}</p></div>
        <div class="card p16 fc g8 w100" style="text-align: left">
          <div class="f jb t13">
            <span class="lg-yes"><AppIcon name="check" :size="12" />Yes {{ formatAmount(votedProposal.tally.yesWeight, dao.governingMint.decimals, 0) }} VP</span>
            <span class="lg-no"><AppIcon name="x" :size="12" />No {{ formatAmount(votedProposal.tally.noWeight, dao.governingMint.decimals, 0) }} VP</span>
          </div>
          <ResultsBar :tally="votedProposal.tally" :decimals="dao.governingMint.decimals" />
        </div>
        <a v-if="flowState.lastSignature" class="lnk t13 f ac g4" :href="getExplorerUrl(config, 'tx', flowState.lastSignature)" target="_blank" rel="noopener noreferrer">View transaction {{ shortenAddress(flowState.lastSignature) }}<AppIcon name="external" :size="12" /></a>
      </div>
      <template v-else>
      <div class="modal-h"><h3 class="t18 b">{{ flowState.doneTitle }}</h3></div>
      <div class="modal-b">
        <div class="alert al-ok"><AppIcon name="checkCircle" /><div>{{ flowState.doneMessage }}</div></div>
        <div v-if="flowState.lastSignature" class="kv" style="margin-top: 8px">
          <span>Transaction</span>
          <a class="addr" :href="getExplorerUrl(config, 'tx', flowState.lastSignature)" target="_blank" rel="noopener noreferrer" style="text-decoration: underline">{{ shortenAddress(flowState.lastSignature) }}</a>
        </div>
      </div>
      </template>
      <div class="modal-f"><button type="button" class="btn btn-dark" @click="closeFlow">Done</button></div>
    </template>

    <template v-else>
      <div class="modal-h">
        <div class="f jb ac g8">
          <h3 class="t18 b">{{ flowState.outcome === "rejected" ? "Not sent" : flowState.title }}</h3>
          <button type="button" class="btn btn-sm btn-icon btn-ghost" aria-label="Close" :disabled="isWaitingForWallet" @click="closeFlow">
            <AppIcon name="x" :size="14" />
          </button>
        </div>
        <p class="muted t13" style="margin: 4px 0 0">
          {{ isSingleStep ? flowState.subtitle : `Step ${currentStepNumber} of ${flowState.steps.length}. Approve each request in your wallet.` }}
        </p>
      </div>
      <div class="modal-b fc g12">
        <div v-if="isSingleStep" class="txs">
          <div v-for="(phase, index) in PHASES" :key="phase.stage" :class="['txs-i', phaseStatus(index)]">
            <span class="si">
              <AppIcon v-if="phaseStatus(index) === 'done'" name="check" :size="12" />
              <AppIcon v-else-if="phaseStatus(index) === 'fail'" name="x" :size="12" />
              <AppIcon v-else-if="phaseStatus(index) === 'now'" name="spinner" :size="12" spin />
            </span>
            {{ phase.label }}
          </div>
        </div>
        <template v-else>
          <div class="txs">
            <div v-for="(step, index) in flowState.steps" :key="index" :class="['txs-i', step.status === 'failed' ? 'fail' : step.status]">
              <span class="si">
                <AppIcon v-if="step.status === 'done'" name="check" :size="12" />
                <AppIcon v-else-if="step.status === 'failed'" name="x" :size="12" />
                <AppIcon v-else-if="step.status === 'now'" name="spinner" :size="12" spin />
                <span v-else class="t11 b">{{ index + 1 }}</span>
              </span>
              <span class="fl1">
                <span>{{ step.label }}</span>
                <span v-if="step.detail" class="muted t12" style="display: block; font-weight: 400">{{ step.detail }}</span>
              </span>
            </div>
          </div>
          <div v-if="isRunning" class="card p16 fc g8">
            <div class="f ac jb"><span class="b t14">{{ PHASES[phaseIndex].label }}</span><span class="note">{{ phaseIndex + 1 }} of {{ PHASES.length }}</span></div>
            <div class="pb"><i :style="{ width: `${((phaseIndex + 1) / PHASES.length) * 100}%` }"></i></div>
          </div>
        </template>
        <span v-if="isRunning" class="note">{{ PHASES[phaseIndex].help }}</span>

        <div v-if="flowState.outcome === 'rejected'" class="alert al-neutral">
          <AppIcon name="info" />
          <div>
            You rejected the request. Nothing was sent and nothing was charged.
            <template v-if="!isSingleStep && currentStepNumber > 1"> Steps before this one are saved.</template>
          </div>
        </div>
        <div v-if="flowState.outcome === 'expired'" class="alert al-err" role="alert">
          <AppIcon name="warning" />
          <div><b>Solana did not confirm it in time.</b> The blockhash expired. Nothing was spent beyond the network fee. Try again.</div>
        </div>
        <template v-if="flowState.outcome === 'failed'">
          <div class="alert al-err" role="alert">
            <AppIcon name="alertCircle" />
            <div>
              <b>The transaction failed.</b> {{ flowState.errorMessage }}
              {{ flowState.wasSent ? "A small network fee was charged." : "Nothing was sent and nothing was charged." }}
            </div>
          </div>
          <details v-if="flowState.errorLogs.length > 0">
            <summary class="muted t13" style="cursor: pointer">Show technical details</summary>
            <div class="code" style="font-size: 11px; margin-top: 8px">{{ flowState.errorLogs.join("\n") }}</div>
          </details>
        </template>
      </div>
      <div class="modal-f">
        <button type="button" class="btn" :disabled="isWaitingForWallet" @click="closeFlow">Close</button>
        <button v-if="hasError" type="button" class="btn btn-primary" @click="retryFlow">
          <AppIcon name="refresh" />Try again
        </button>
      </div>
    </template>
  </BaseModal>
</template>
