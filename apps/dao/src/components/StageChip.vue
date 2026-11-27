<script setup lang="ts">
import type { StageChip } from "../lib/dao/view";
import AppIcon from "./AppIcon.vue";

defineProps<{ chip: StageChip }>();
</script>

<template>
  <span :class="['chip', `chip-${chip.style}`]">
    <AppIcon :name="chip.icon" :size="12" />{{ chip.label }}
  </span>
</template>
