<script setup lang="ts">
import type { VoteTally } from "@effectai/stake-voter";
import { computed } from "vue";

import { formatAmount } from "../lib/format";
import { getBarWidths } from "../lib/dao/view";

const props = withDefaults(
  defineProps<{ tally: VoteTally; decimals: number; large?: boolean }>(),
  { large: false },
);
const widths = computed(() => getBarWidths(props.tally));
const label = computed(() => {
  const { tally, decimals } = props;
  const threshold =
    tally.thresholdWeight === null
      ? "no threshold"
      : `threshold ${formatAmount(tally.thresholdWeight, decimals, 0)} ${tally.isThresholdMet ? "met" : "not met"}`;
  return `Yes ${formatAmount(tally.yesWeight, decimals, 0)} voting power, No ${formatAmount(tally.noWeight, decimals, 0)}, ${threshold}`;
});
</script>

<template>
  <div
    :class="['bar', large ? 'lg' : '', tally.isThresholdMet ? 'met' : '']"
    role="img"
    :aria-label="label"
  >
    <span v-if="widths.yes > 0" class="y" :style="{ width: `${widths.yes}%` }"></span>
    <span v-if="widths.no > 0" class="n" :style="{ width: `${widths.no}%` }"></span>
    <span v-if="tally.thresholdWeight !== null" class="mk"></span>
  </div>
</template>
