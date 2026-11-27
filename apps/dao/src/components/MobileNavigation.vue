<script setup lang="ts">
// The bottom tab bar and the full screen menu of the mobile layout.
import { computed } from "vue";
import { RouterLink, useRoute } from "vue-router";

import { useDaoState } from "../composables/useDao";
import { copyText, openConnectModal, uiState } from "../composables/useUi";
import { useVotingPower } from "../composables/useVotingPower";
import { useAppConfig } from "../config";
import { disconnectWallet, walletState } from "../lib/chain/wallet";
import { formatAmount, getAddressInitials, shortenAddress } from "../lib/format";
import AppIcon from "./AppIcon.vue";

const config = useAppConfig();
const route = useRoute();
const { data: dao } = useDaoState();
const { votingPower, stakedAmount } = useVotingPower();
const decimals = computed(() => dao.value?.governingMint.decimals ?? 0);
const CLUSTER_LABELS = { mainnet: "Mainnet", devnet: "Devnet", localnet: "Localnet" };

const MENU_LINKS = [
  { to: "/", label: "Home", icon: "home" },
  { to: "/proposals", label: "Proposals", icon: "file" },
  { to: "/treasury", label: "Treasury", icon: "bank" },
  { to: "/parameters", label: "Parameters", icon: "sliders" },
  { to: "/how-it-works", label: "How it works", icon: "help" },
];
const closeMenu = () => (uiState.isMobileMenuOpen = false);
const isSection = (section: string) => route.meta.section === section;
</script>

<template>
  <nav class="mtabs mtabs-fixed mobile-only" aria-label="Main">
    <RouterLink to="/" :class="isSection('home') ? 'on' : ''"><AppIcon name="home" :size="20" />Home</RouterLink>
    <RouterLink to="/proposals" :class="isSection('proposals') ? 'on' : ''"><AppIcon name="file" :size="20" />Proposals</RouterLink>
    <RouterLink to="/proposals/new" aria-label="New proposal"><span class="nw"><AppIcon name="plus" :size="24" /></span></RouterLink>
    <RouterLink to="/treasury" :class="isSection('treasury') ? 'on' : ''"><AppIcon name="bank" :size="20" />Treasury</RouterLink>
    <RouterLink to="/me" :class="isSection('me') ? 'on' : ''"><AppIcon name="wallet" :size="20" />Me</RouterLink>
  </nav>

  <div v-if="uiState.isMobileMenuOpen" class="mmenu mobile-only" role="dialog" aria-label="Menu" @click="closeMenu">
    <div class="mhdr">
      <span class="b t16">Menu</span>
      <div class="grow"></div>
      <button type="button" class="btn btn-icon" style="width: 44px; height: 44px" aria-label="Close menu"><AppIcon name="x" :size="20" /></button>
    </div>

    <div class="card w fc g12" style="margin: 16px; padding: 16px; border-radius: 10px">
      <template v-if="walletState.address">
        <div class="f ac g12">
          <span class="av lg lime-bg" style="border-radius: 50%; border: 1px solid var(--fg); color: var(--fg)">{{ getAddressInitials(walletState.address) }}</span>
          <div class="fc">
            <span class="b t14">{{ shortenAddress(walletState.address) }}</span>
            <span class="muted t13">{{ formatAmount(votingPower, decimals, 0) }} VP, {{ formatAmount(stakedAmount, decimals, 0) }} {{ config.governingToken.symbol }} staked</span>
          </div>
        </div>
        <div class="f g8">
          <button type="button" class="btn fl1" @click.stop="copyText(walletState.address)">Copy address</button>
          <button type="button" class="btn fl1" @click="disconnectWallet">Disconnect</button>
        </div>
      </template>
      <template v-else>
        <span class="muted t14">Connect a wallet to vote and propose. Reading is always open.</span>
        <button type="button" class="btn btn-primary" @click="openConnectModal"><AppIcon name="wallet" />Connect wallet</button>
      </template>
    </div>

    <div class="gl">Explore</div>
    <RouterLink v-for="link in MENU_LINKS" :key="link.to" class="ml" :to="link.to">
      <AppIcon :name="link.icon" :size="20" />{{ link.label }}<AppIcon name="chevronRight" :size="14" class="arr" />
    </RouterLink>

    <div class="gl">Account</div>
    <RouterLink class="ml" to="/me"><AppIcon name="user" :size="20" />My governance<AppIcon name="chevronRight" :size="14" class="arr" /></RouterLink>
    <RouterLink class="ml" to="/proposals/new"><AppIcon name="plus" :size="20" />New proposal<AppIcon name="chevronRight" :size="14" class="arr" /></RouterLink>

    <div class="gl">Network</div>
    <div class="ml" style="justify-content: space-between"><span>{{ CLUSTER_LABELS[config.cluster] }}</span><span class="tag">Set by the app</span></div>

    <div class="fc g6 muted t13" style="padding: 24px 16px 32px">
      <span>Effect DAO. All governance happens on Solana.</span>
      <span class="f g12 wr">
        <a :href="config.links.docs" target="_blank" rel="noopener noreferrer">Docs</a>
        <a :href="config.links.discord" target="_blank" rel="noopener noreferrer">Discord</a>
        <a :href="config.links.stakingApp" target="_blank" rel="noopener noreferrer">Staking app</a>
      </span>
    </div>
  </div>
</template>
