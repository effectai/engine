<script setup lang="ts">
import { computed } from "vue";
import { RouterLink } from "vue-router";

import { useRpcHealth } from "../composables/useDao";
import { useAppConfig } from "../config";
import logoUrl from "../../assets/effect-dao_h100.png";
import AddressText from "./AddressText.vue";
import AppIcon from "./AppIcon.vue";

const config = useAppConfig();
const { data: isHealthy } = useRpcHealth();
const CLUSTER_LABELS = { mainnet: "Mainnet", devnet: "Devnet", localnet: "Localnet" };
const resources = computed(() => [
  { label: "Staking app", href: config.links.stakingApp },
  { label: "Docs", href: config.links.docs },
  { label: "Discord", href: config.links.discord },
  { label: "GitHub", href: config.links.github },
]);
const programs = [
  { label: "Governance program", value: config.dao.governanceProgram },
  { label: "Voting power plugin", value: config.dao.stakeVoterProgram },
  { label: "Staking program", value: config.dao.stakingProgram },
  { label: `${config.governingToken.symbol} mint`, value: config.dao.governingTokenMint },
];
</script>

<template>
  <footer class="ft desktop-only" style="background: var(--card); border-top: 1px solid var(--border)">
    <div class="wrap" style="padding-top: 40px; padding-bottom: 32px">
      <div class="f wr g40 jb">
        <div class="fc g12" style="flex: 1 1 280px; max-width: 340px">
          <RouterLink class="logo" to="/" aria-label="Effect DAO home" style="margin: 0"><img class="logo-img" :src="logoUrl" alt="Effect DAO" width="98" height="40" /></RouterLink>
          <p class="muted t13 lh">Stakers govern the Effect DAO: they spend the treasury and change its parameters. Voting power comes from {{ config.governingToken.symbol }} you already stake.</p>
        </div>
        <div class="fc" style="flex: 0 0 180px">
          <div class="eyebrow" style="margin-bottom: 8px">Resources</div>
          <a v-for="resource in resources" :key="resource.label" class="l" :href="resource.href" target="_blank" rel="noopener noreferrer">{{ resource.label }}<AppIcon name="external" :size="12" class="muted" /></a>
          <a v-if="config.links.constitution" class="l" :href="config.links.constitution" target="_blank" rel="noopener noreferrer">Constitution <span class="tag" style="height: 18px; font-size: 11px">Off-chain document</span></a>
          <RouterLink v-else class="l" to="/how-it-works">Constitution <span class="tag" style="height: 18px; font-size: 11px">Off-chain document</span></RouterLink>
        </div>
        <div class="fc" style="flex: 1 1 380px; max-width: 440px">
          <div class="eyebrow" style="margin-bottom: 8px">Program addresses</div>
          <div v-for="program in programs" :key="program.label" class="pa">
            <span class="muted">{{ program.label }}</span><AddressText :value="program.value" copy link />
          </div>
        </div>
      </div>
      <div class="f jb wr g12 t12 muted" style="margin-top: 28px; padding-top: 16px; border-top: 1px solid var(--border)">
        <span>Effect DAO. Every vote and proposal is a Solana transaction signed by your wallet.</span>
        <span class="f ac g6"><span :class="isHealthy === false ? 'dot-r' : 'dot-g'"></span>{{ CLUSTER_LABELS[config.cluster] }}, {{ isHealthy === false ? "RPC not responding" : "RPC healthy" }}</span>
      </div>
    </div>
  </footer>
</template>
