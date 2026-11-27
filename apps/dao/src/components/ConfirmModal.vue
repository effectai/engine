<script setup lang="ts">
import BaseModal from "./BaseModal.vue";

withDefaults(
  defineProps<{ title: string; confirmLabel: string; danger?: boolean; subtitle?: string }>(),
  { danger: false, subtitle: "" },
);
const emit = defineEmits<{ confirm: []; close: [] }>();
</script>

<template>
  <BaseModal :label="title" @close="emit('close')">
    <div class="modal-h fc g4">
      <h2 class="t20 b">{{ title }}</h2>
      <span v-if="subtitle" class="muted t13">{{ subtitle }}</span>
    </div>
    <div class="modal-b fc g16"><slot /></div>
    <div class="modal-f">
      <button type="button" class="btn" @click="emit('close')">Cancel</button>
      <button type="button" :class="['btn', danger ? 'btn-danger' : 'btn-dark']" @click="emit('confirm')">{{ confirmLabel }}</button>
    </div>
  </BaseModal>
</template>
