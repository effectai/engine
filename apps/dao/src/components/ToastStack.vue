<script setup lang="ts">
import { dismissToast, toastState } from "../composables/useToasts";
import AppIcon from "./AppIcon.vue";
</script>

<template>
  <div class="page toasts" style="background: none" aria-live="polite">
    <div v-for="toast in toastState.toasts" :key="toast.id" :class="['toast', toast.kind === 'error' ? 'err' : '']" :role="toast.kind === 'error' ? 'alert' : 'status'">
      <AppIcon v-if="toast.kind === 'success'" name="checkCircle" style="color: var(--lime)" />
      <AppIcon v-else-if="toast.kind === 'error'" name="alertCircle" style="color: #a8433d" />
      <AppIcon v-else name="spinner" spin />
      <div class="fc g4">
        <b>{{ toast.title }}</b>
        <span v-if="toast.message" :class="toast.kind === 'error' ? 'muted' : ''" :style="toast.kind === 'error' ? '' : 'opacity: 0.8'">{{ toast.message }}</span>
      </div>
      <button type="button" class="x" aria-label="Dismiss" @click="dismissToast(toast.id)">
        <AppIcon name="x" :size="14" />
      </button>
    </div>
  </div>
</template>
