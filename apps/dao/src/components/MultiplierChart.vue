<script setup lang="ts">
// The voting power multiplier against stake age, drawn from the Registrar's
// settings. A second, dashed line compares it with other settings.
import { computed } from "vue";

type Curve = { maxAgeBonusBasisPoints: number; fullAfterDays: number };

const props = defineProps<{
  curve: Curve;
  /** Drawn dashed behind the main line, when given. */
  comparison?: Curve | null;
  /** A stake age to mark with a dot and a label. */
  markDays?: number | null;
  markLabel?: string;
}>();

const WIDTH = 520;
const HEIGHT = 220;
const LEFT = 50;
const RIGHT = 500;
const TOP = 30;
const BOTTOM = 180;
const BASIS_POINTS = 10_000;

const multiplierAt = (curve: Curve, days: number) =>
  1 + (curve.maxAgeBonusBasisPoints / BASIS_POINTS) * (Math.min(days, curve.fullAfterDays) / curve.fullAfterDays);
const maxDays = computed(() => Math.max(props.curve.fullAfterDays, props.comparison?.fullAfterDays ?? 0));
const top = computed(() =>
  Math.max(2, multiplierAt(props.curve, maxDays.value), props.comparison ? multiplierAt(props.comparison, maxDays.value) : 0),
);
const toX = (days: number) => LEFT + (days / maxDays.value) * (RIGHT - LEFT);
const toY = (multiplier: number) => BOTTOM - ((multiplier - 1) / (top.value - 1)) * (BOTTOM - TOP);
const points = (curve: Curve) =>
  [0, curve.fullAfterDays, maxDays.value].map((days) => `${toX(days).toFixed(1)},${toY(multiplierAt(curve, days)).toFixed(1)}`).join(" ");
const gridLines = computed(() => [0, 1, 2, 3].map((step) => ({ y: BOTTOM - (step / 3) * (BOTTOM - TOP), label: `${(1 + (step / 3) * (top.value - 1)).toFixed(2)}x` })));
const mark = computed(() =>
  props.markDays == null ? null : { x: toX(Math.min(props.markDays, maxDays.value)), y: toY(multiplierAt(props.curve, props.markDays)) },
);
</script>

<template>
  <svg :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" role="img" :aria-label="`Line chart of the multiplier rising from 1x at day 0 to ${multiplierAt(curve, curve.fullAfterDays).toFixed(2)}x at day ${curve.fullAfterDays}`" style="width: 100%; max-width: 640px; height: auto; font-family: Inter, sans-serif">
    <g stroke="#e5e5e5" stroke-width="1"><line v-for="line in gridLines" :key="line.y" :x1="LEFT" :y1="line.y" :x2="RIGHT" :y2="line.y" /></g>
    <g font-size="12" fill="#757575">
      <text v-for="line in gridLines" :key="line.label" :x="LEFT - 10" :y="line.y + 4" text-anchor="end">{{ line.label }}</text>
      <text :x="LEFT" y="205" text-anchor="middle">0</text>
      <text :x="(LEFT + RIGHT) / 2" y="205" text-anchor="middle">{{ Math.round(maxDays / 2) }} days</text>
      <text :x="RIGHT + 10" y="205" text-anchor="end">{{ maxDays }} days</text>
    </g>
    <polyline v-if="comparison" :points="points(comparison)" fill="none" stroke="#8a8a8a" stroke-width="2" stroke-dasharray="5 4" />
    <polyline :points="points(curve)" fill="none" stroke="#171717" stroke-width="2.5" stroke-linejoin="round" />
    <template v-if="mark">
      <circle :cx="mark.x" :cy="mark.y" r="5" fill="#E2FF03" stroke="#171717" stroke-width="2" />
      <!-- The line rises to the right, so the label sits above it on the right half and under it on the left half. -->
      <text v-if="markLabel" :x="mark.x > WIDTH / 2 ? mark.x - 10 : mark.x + 12" :y="mark.x > WIDTH / 2 ? mark.y - 8 : mark.y + 16" :text-anchor="mark.x > WIDTH / 2 ? 'end' : 'start'" font-size="12" font-weight="600" fill="#171717" stroke="#fff" stroke-width="4" paint-order="stroke">{{ markLabel }}</text>
    </template>
  </svg>
</template>
