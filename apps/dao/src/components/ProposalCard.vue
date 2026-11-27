<script setup lang="ts">
// A proposal as a card: on the home page, and in every list on mobile.
import { computed } from "vue";
import { RouterLink } from "vue-router";

import { useAppConfig } from "../config";
import { summarizeOutflow } from "../lib/dao/actions";
import { PROPOSAL_TYPE_LABELS } from "../lib/dao/proposals";
import type { DaoState } from "../lib/dao/state";
import type { ProposalView } from "../lib/dao/view";
import { formatAmount, formatCompactAmount, formatVoterCount, formatPercent, formatProposalNumber } from "../lib/format";
import AppIcon from "./AppIcon.vue";
import ResultsBar from "./ResultsBar.vue";
import StageChip from "./StageChip.vue";
import VoteBadge from "./VoteBadge.vue";

const props = withDefaults(
  defineProps<{ view: ProposalView; dao: DaoState; compact?: boolean; showVote?: boolean }>(),
  { compact: false, showVote: false },
);
const config = useAppConfig();
const decimals = computed(() => props.dao.governingMint.decimals);
const outflow = computed(() =>
  summarizeOutflow(props.view.record.actions, props.dao, config)
    .map((total) => total.text)
    .join(" + "),
);
const share = (weight: bigint) =>
  props.view.tally.maxVoterWeight === 0n
    ? "0%"
    : formatPercent(Number(weight) / Number(props.view.tally.maxVoterWeight));
const moreYesNeeded = computed(() => {
  const { thresholdWeight, yesWeight } = props.view.tally;
  return thresholdWeight !== null && yesWeight < thresholdWeight ? thresholdWeight - yesWeight : 0n;
});
const hasVotes = computed(() => props.view.stage !== "draft" && props.view.stage !== "cancelled");
const to = computed(() => `/proposals/${props.view.record.address}`);
</script>

<template>
  <RouterLink v-if="compact" class="mc" :to="to">
    <div class="f ac g8 wr">
      <span class="mono muted t13 b">{{ formatProposalNumber(view.record.number) }}</span>
      <StageChip :chip="view.chip" />
      <VoteBadge v-if="showVote && hasVotes" :choice="view.myVote?.choice ?? null" :prefix="view.myVote ? 'You: ' : ''" />
    </div>
    <span class="b t16">{{ view.record.account.name }}</span>
    <template v-if="hasVotes">
      <ResultsBar :tally="view.tally" :decimals="decimals" />
      <div class="nums">
        <span><b>Yes</b> {{ formatCompactAmount(view.tally.yesWeight, decimals) }}</span>
        <span><b>No</b> {{ formatCompactAmount(view.tally.noWeight, decimals) }}</span>
        <span class="muted">{{ view.timeLabel }} {{ view.timeValue }}</span>
      </div>
    </template>
    <div v-else class="nums"><span class="muted">{{ view.timeLabel }} {{ view.timeValue }}</span></div>
  </RouterLink>

  <div v-else class="card w pc">
    <div class="f jb ac wr g8">
      <div class="f ac g8">
        <span class="muted t13 mono">{{ formatProposalNumber(view.record.number) }}</span>
        <span class="tag">{{ PROPOSAL_TYPE_LABELS[view.record.type] }}</span>
      </div>
      <div class="f ac g8">
        <VoteBadge v-if="showVote" :choice="view.myVote?.choice ?? null" :prefix="view.myVote ? 'You voted ' : ''" />
        <StageChip :chip="view.chip" />
      </div>
    </div>
    <RouterLink class="pc-t" :to="to">{{ view.record.account.name }}</RouterLink>
    <p v-if="outflow" class="muted t14">Pays {{ outflow }} from the treasury.</p>
    <div style="padding-top: 6px">
      <ResultsBar :tally="view.tally" :decimals="decimals" />
      <div class="bar-legend">
        <span class="lg-yes"><AppIcon name="check" :size="12" />Yes {{ formatCompactAmount(view.tally.yesWeight, decimals) }} VP, {{ share(view.tally.yesWeight) }}</span>
        <span v-if="view.tally.isThresholdMet" class="f ac g4" style="color: var(--green-d); font-weight: 600"><AppIcon name="check" :size="12" />Threshold reached</span>
        <span v-else-if="view.tally.thresholdWeight !== null" :title="`${formatAmount(moreYesNeeded, decimals, 0)} VP`">Needs {{ formatCompactAmount(moreYesNeeded, decimals) }} more Yes</span>
        <span class="lg-no"><AppIcon name="x" :size="12" />No {{ formatCompactAmount(view.tally.noWeight, decimals) }} VP, {{ share(view.tally.noWeight) }}</span>
      </div>
    </div>
    <div class="f jb ac wr g8 t13 muted" style="padding-top: 4px">
      <span class="f ac g6"><AppIcon name="clock" :size="14" />{{ view.timeLabel }} {{ view.timeValue }}</span>
      <span>{{ formatVoterCount(view.record.voteCounts.yes + view.record.voteCounts.no) }}</span>
    </div>
  </div>
</template>
