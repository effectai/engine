<script setup lang="ts">
import AppIcon from "./AppIcon.vue";

const props = defineProps<{ choice: "yes" | "no" | "abstain" | "veto" | null; prefix?: string }>();
const label = (choice: string) =>
  ({ yes: "Yes", no: "No", veto: "Veto", abstain: "Abstain" })[choice] ?? choice;
void props;
</script>

<template>
  <span v-if="choice === null" class="vbadge vb-none">Not voted</span>
  <span v-else :class="['vbadge', choice === 'yes' ? 'vb-yes' : 'vb-no']">
    <AppIcon :name="choice === 'yes' ? 'check' : 'x'" :size="12" />{{ prefix ?? "" }}{{ label(choice) }}
  </span>
</template>
