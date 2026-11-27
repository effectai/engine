<script setup lang="ts">
import AppIcon from "./AppIcon.vue";

defineProps<{ title: string; message?: string }>();
const emit = defineEmits<{ retry: [] }>();
</script>

<template>
  <div class="card w">
    <div class="em">
      <span class="ico bad"><AppIcon name="warning" :size="24" /></span>
      <div class="t16 b">{{ title }}</div>
      <p class="muted t14" style="max-width: 380px">
        {{ message ?? "The Solana RPC did not respond in time. On-chain data is not affected." }}
      </p>
      <button type="button" class="btn btn-dark" @click="emit('retry')">
        <AppIcon name="refresh" />Try again
      </button>
    </div>
  </div>
</template>
