<script setup lang="ts">
// The five steps of a proposal's life, with dates in UTC.
import type { ProposalStage } from "@effectai/stake-voter";
import { computed } from "vue";

import type { DaoState } from "../lib/dao/state";
import type { ProposalView } from "../lib/dao/view";
import { formatDuration, formatPeriod, formatShortDateTimeUtc } from "../lib/format";
import AppIcon from "./AppIcon.vue";

type StepStatus = "done" | "now" | "todo" | "bad" | "skip";

const props = defineProps<{ view: ProposalView; dao: DaoState; now: bigint }>();

const STATUSES: Record<ProposalStage, StepStatus[]> = {
  draft: ["now", "todo", "todo", "todo", "todo"],
  voting: ["done", "now", "todo", "todo", "todo"],
  awaitingFinalize: ["done", "done", "now", "todo", "todo"],
  holdUp: ["done", "done", "done", "now", "todo"],
  readyToExecute: ["done", "done", "done", "done", "now"],
  executing: ["done", "done", "done", "done", "now"],
  succeeded: ["done", "done", "done", "skip", "now"],
  completed: ["done", "done", "done", "done", "done"],
  defeated: ["done", "done", "bad", "skip", "skip"],
  vetoed: ["done", "done", "bad", "skip", "skip"],
  executionError: ["done", "done", "done", "done", "bad"],
  cancelled: ["done", "bad", "skip", "skip", "skip"],
};
const LABELS = ["Created", "Voting", "Decided", "Hold-up", "Execution"];

const steps = computed(() => {
  const { view, dao, now } = props;
  const { stage, times, executableAt, actionCounts } = view;
  const config = dao.governance.config;
  const hasActions = actionCounts.total > 0;
  const statuses = [...STATUSES[stage]];
  // A draft that was cancelled never reached voting.
  if (stage === "cancelled" && times.votingStartedAt === null) {
    statuses[0] = "bad";
    statuses[1] = "skip";
  }
  if (stage === "completed" && !hasActions) statuses[3] = "skip";
  const date = (moment: bigint | null) => (moment === null ? "" : formatShortDateTimeUtc(moment));
  const until = (moment: bigint | null) => (moment === null ? "" : `Ends in ${formatDuration(moment - now)}`);

  // The voting window is worked out from today's settings. A proposal decided
  // at another moment ran under other settings, or was vetoed, so only its
  // recorded start and end are shown.
  const endedOffSchedule =
    times.votingCompletedAt !== null && times.votingCompletedAt !== times.votingEndsAt;

  const details = [
    `${date(times.createdAt)} UTC`,
    times.votingStartedAt === null
      ? `${formatPeriod(config.votingBaseTime)} after submit`
      : endedOffSchedule
        ? `From ${date(times.votingStartedAt)}`
        : `${date(times.votingStartedAt)} to ${date(times.votingEndsAt)}`,
    times.votingCompletedAt !== null
      ? date(times.votingCompletedAt)
      : times.votingEndsAt === null
        ? "When voting ends"
        : date(times.votingEndsAt),
    !hasActions
      ? "No transactions to wait for"
      : executableAt === null
        ? `${formatPeriod(config.minTransactionHoldUpTime)} minimum`
        : `To ${date(executableAt)}`,
    !hasActions ? "Nothing runs on-chain" : executableAt === null ? "After hold-up" : `From ${date(executableAt)}`,
  ];
  const counters: Partial<Record<ProposalStage, [number, string]>> = {
    voting: [1, until(times.votingEndsAt)],
    awaitingFinalize: [2, "Not recorded yet"],
    holdUp: [3, until(executableAt)],
    readyToExecute: [4, "Ready now"],
    executing: [4, `${actionCounts.executed} of ${actionCounts.total} executed`],
    succeeded: [4, "Author marks it completed"],
    defeated: [2, "Defeated"],
    vetoed: [2, "Vetoed by the council"],
    executionError: [4, "A transaction is flagged as failed"],
    cancelled: [statuses[0] === "bad" ? 0 : 1, "Cancelled"],
  };
  const counter = counters[stage];
  return LABELS.map((label, index) => ({
    label,
    number: index + 1,
    status: statuses[index],
    detail: statuses[index] === "skip" ? "Skipped" : details[index],
    counter: counter && counter[0] === index ? counter[1] : "",
  }));
});
</script>

<template>
  <div class="tl">
    <div v-for="step in steps" :key="step.label" :class="['tl-i', step.status === 'skip' ? 'todo skip' : step.status]">
      <span class="dot">
        <AppIcon v-if="step.status === 'done'" name="check" :size="14" />
        <AppIcon v-else-if="step.status === 'now'" name="clock" :size="14" />
        <AppIcon v-else-if="step.status === 'bad'" name="x" :size="14" />
        <span v-else class="t11 b">{{ step.number }}</span>
      </span>
      <div class="tl-t">{{ step.label }}</div>
      <div class="tl-d">{{ step.detail }}</div>
      <div v-if="step.counter" class="tl-c">{{ step.counter }}</div>
    </div>
  </div>
</template>
