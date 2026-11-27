<script setup lang="ts">
// Shown instead of the app when it cannot run: missing settings, planned
// maintenance, or a browser without what the app needs.
import AppIcon from "../components/AppIcon.vue";

defineProps<{ kind: "config" | "maintenance" | "unsupported"; details: string[] }>();
const reload = () => location.reload();
</script>

<template>
  <div class="page app">
    <header class="hdr"><div class="hdr-in"><span class="logo"><span class="logo-mk">E</span><span>Effect</span><span class="tag">DAO</span></span></div></header>
    <main class="wrap">
      <div class="sys">
        <span class="ib"><AppIcon :name="kind === 'unsupported' ? 'alertCircle' : 'wrench'" :size="24" /></span>
        <template v-if="kind === 'maintenance'">
          <h2 class="t20 b">Maintenance</h2>
          <p class="muted t14 lh" style="max-width: 420px">{{ details[0] }} Your votes and proposals are safe on Solana and can still be read on an explorer.</p>
          <div class="alert al-info t13" style="text-align: left; max-width: 460px"><AppIcon name="info" /><div>Voting deadlines do not pause during maintenance.</div></div>
          <button type="button" class="btn" @click="reload">Check again</button>
        </template>
        <template v-else-if="kind === 'unsupported'">
          <h2 class="t20 b">Browser not supported</h2>
          <p class="muted t14 lh" style="max-width: 420px">The DAO app needs a current version of Chrome, Firefox, Safari or Edge.</p>
        </template>
        <template v-else>
          <h2 class="t20 b">The app is not configured</h2>
          <p class="muted t14 lh" style="max-width: 460px">It reads which DAO to show from its settings. Copy .env.example to .env.local and fill it in.</p>
          <ul class="t13" style="text-align: left; margin: 0; padding-left: 18px">
            <li v-for="detail in details" :key="detail">{{ detail }}</li>
          </ul>
        </template>
      </div>
    </main>
  </div>
</template>
