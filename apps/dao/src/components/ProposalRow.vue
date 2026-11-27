<script setup lang="ts">
// A proposal as a row of the desktop proposals table.
import { computed } from "vue";
import { RouterLink } from "vue-router";

import { useAppConfig } from "../config";
import { walletState } from "../lib/chain/wallet";
import { summarizeOutflow } from "../lib/dao/actions";
import { PROPOSAL_TYPE_LABELS } from "../lib/dao/proposals";
import type { DaoState } from "../lib/dao/state";
import type { ProposalView } from "../lib/dao/view";
import { formatCompactAmount, formatVoterCount, formatProposalNumber, formatShortDateUtc, shortenAddress } from "../lib/format";
import ResultsBar from "./ResultsBar.vue";
import StageChip from "./StageChip.vue";
import VoteBadge from "./VoteBadge.vue";

const props = defineProps<{ view: ProposalView; dao: DaoState }>();
const config = useAppConfig();
const decimals = computed(() => props.dao.governingMint.decimals);
const outflow = computed(() =>
  summarizeOutflow(props.view.record.actions, props.dao, config)
    .map((total) => total.text)
    .join(" + "),
);
const hasVotes = computed(() => props.view.stage !== "draft" && props.view.stage !== "cancelled");
</script>

<template>
  <div class="prow">
    <span class="mono muted t13">{{ formatProposalNumber(view.record.number) }}</span>
    <div>
      <RouterLink class="pt" :to="`/proposals/${view.record.address}`">{{ view.record.account.name }}</RouterLink>
      <div class="meta">
        <span :class="['tag', view.record.type === 'other' ? 'tag-warn' : '']">{{ PROPOSAL_TYPE_LABELS[view.record.type] }}</span>
        <span v-if="outflow" class="b" style="color: var(--fg)">{{ outflow }}</span>
        <span>by {{ view.isMine ? "You" : view.record.author ? shortenAddress(view.record.author) : "unknown" }}</span>
        <span>Created {{ formatShortDateUtc(view.times.createdAt) }}</span>
      </div>
    </div>
    <div class="rcol">
      <template v-if="hasVotes">
        <ResultsBar :tally="view.tally" :decimals="decimals" />
        <div class="t">
          <span><b>Yes {{ formatCompactAmount(view.tally.yesWeight, decimals) }}</b></span>
          <span>No {{ formatCompactAmount(view.tally.noWeight, decimals) }}</span>
        </div>
      </template>
      <template v-else>
        <div class="ph" style="height: 8px; border-radius: 3px"></div>
        <div class="t"><span>{{ view.stage === "draft" ? "Not open for voting" : "No votes were cast" }}</span></div>
      </template>
    </div>
    <div class="t13">
      <span class="muted">{{ view.timeLabel }}</span> <b>{{ view.timeValue }}</b><br />
      <span class="muted">{{ formatVoterCount(view.record.voteCounts.yes + view.record.voteCounts.no) }}</span>
    </div>
    <div class="scol">
      <StageChip :chip="view.chip" />
      <VoteBadge v-if="walletState.address && hasVotes" :choice="view.myVote?.choice ?? null" :prefix="view.myVote ? 'You: ' : ''" />
    </div>
  </div>
</template>
