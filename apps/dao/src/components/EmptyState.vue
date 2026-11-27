<script setup lang="ts">
import AppIcon from "./AppIcon.vue";

defineProps<{ icon: string; title: string; message: string }>();
</script>

<template>
  <div class="em">
    <span class="ico"><AppIcon :name="icon" :size="24" /></span>
    <div class="t16 b">{{ title }}</div>
    <p class="muted t14" style="max-width: 360px">{{ message }}</p>
    <slot />
  </div>
</template>
