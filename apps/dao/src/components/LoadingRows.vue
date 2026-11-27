<script setup lang="ts">
withDefaults(defineProps<{ rows?: number }>(), { rows: 4 });
</script>

<template>
  <div class="card w" style="overflow: hidden" aria-busy="true" aria-label="Loading">
    <div v-for="row in rows" :key="row" class="skr">
      <div class="sk" style="width: 40px"></div>
      <div class="fc g8">
        <div class="sk" :style="{ width: `${50 + ((row * 7) % 25)}%`, height: '14px' }"></div>
        <div class="sk" style="width: 40%"></div>
      </div>
      <div class="fc g8"><div class="sk" style="height: 10px"></div><div class="sk" style="width: 60%"></div></div>
      <div class="sk" style="height: 22px"></div>
    </div>
  </div>
</template>
