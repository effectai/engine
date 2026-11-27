<script setup lang="ts">
import { computed, ref } from "vue";
import { RouterLink, useRoute } from "vue-router";

import { useDaoState } from "../composables/useDao";
import { copyText, openConnectModal, uiState, useClickOutside } from "../composables/useUi";
import { useVotingPower } from "../composables/useVotingPower";
import { getExplorerUrl, useAppConfig } from "../config";
import { disconnectWallet, walletState } from "../lib/chain/wallet";
import { formatAmount, getAddressInitials, getAvatarColorIndex, shortenAddress } from "../lib/format";
import logoUrl from "../../assets/effect-dao_h100.png";
import AppIcon from "./AppIcon.vue";

const config = useAppConfig();
const route = useRoute();
const { data: dao } = useDaoState();
const { votingPower, stakedAmount } = useVotingPower();

const NAVIGATION = [
  { to: "/", label: "Home", section: "home" },
  { to: "/proposals", label: "Proposals", section: "proposals" },
  { to: "/treasury", label: "Treasury", section: "treasury" },
  { to: "/parameters", label: "Parameters", section: "parameters" },
  { to: "/how-it-works", label: "How it works", section: "how" },
];
const CLUSTER_LABELS = { mainnet: "Mainnet", devnet: "Devnet", localnet: "Localnet" };

const isMenuOpen = ref(false);
const menu = ref<HTMLElement | null>(null);
useClickOutside(
  () => menu.value,
  () => (isMenuOpen.value = false),
);

const decimals = computed(() => dao.value?.governingMint.decimals ?? 0);
const votingPowerText = computed(() => formatAmount(votingPower.value, decimals.value, 0));
const hasStake = computed(() => stakedAmount.value > 0n);
const symbol = config.governingToken.symbol;
</script>

<template>
  <header class="hdr">
    <div class="hdr-in">
      <RouterLink class="logo" to="/" aria-label="Effect DAO home">
        <img class="logo-img" :src="logoUrl" alt="Effect DAO" width="98" height="40" />
      </RouterLink>
      <nav class="nav desktop-only" aria-label="Main">
        <RouterLink v-for="item in NAVIGATION" :key="item.to" :to="item.to" :class="route.meta.section === item.section ? 'on' : ''">{{ item.label }}</RouterLink>
      </nav>
      <span v-if="config.cluster !== 'mainnet'" class="net tag-dev mobile-only" style="height: 24px; font-size: 12px"><span class="dot-a"></span>{{ CLUSTER_LABELS[config.cluster] }}</span>
      <div class="grow"></div>
      <RouterLink class="btn btn-dark desktop-only" to="/proposals/new"><AppIcon name="plus" />New proposal</RouterLink>
      <span :class="['net', 'desktop-only', config.cluster === 'mainnet' ? '' : 'tag-dev']">
        <span :class="config.cluster === 'mainnet' ? 'dot-g' : 'dot-a'"></span>{{ CLUSTER_LABELS[config.cluster] }}
      </span>

      <button v-if="walletState.status === 'disconnected'" type="button" class="btn btn-primary" @click="openConnectModal">
        <AppIcon name="wallet" /><span class="desktop-only">Connect wallet</span><span class="mobile-only">Connect</span>
      </button>
      <button v-else-if="walletState.status === 'connecting'" type="button" class="btn" disabled>
        <AppIcon name="spinner" spin />Connecting
      </button>
      <div v-else-if="walletState.address" ref="menu" class="rel">
        <button type="button" class="wbtn" aria-label="Wallet menu" :aria-expanded="isMenuOpen" @click="isMenuOpen = !isMenuOpen">
          <span :class="['av', `av${getAvatarColorIndex(walletState.address)}`]">{{ getAddressInitials(walletState.address) }}</span>
          <span class="fc"><span class="ad">{{ shortenAddress(walletState.address) }}</span><span class="vp">{{ votingPowerText }} VP</span></span>
          <AppIcon name="chevronDown" class="muted desktop-only" />
        </button>
        <div v-if="isMenuOpen" class="dropdown" @click="isMenuOpen = false">
          <div class="hd">
            <span class="b t14">{{ shortenAddress(walletState.address) }}</span>
            <span class="muted t13">
              {{ hasStake ? `${votingPowerText} VP, ${formatAmount(stakedAmount, decimals, 0)} ${symbol} staked` : "0 VP. You can read but not vote." }}
            </span>
          </div>
          <a v-if="!hasStake" class="cta" :href="config.links.stakingApp" target="_blank" rel="noopener noreferrer"><AppIcon name="plus" :size="14" />Stake {{ symbol }} to vote</a>
          <RouterLink to="/me"><AppIcon name="user" :size="14" />My governance</RouterLink>
          <button type="button" @click="copyText(walletState.address)"><AppIcon name="copy" :size="14" />Copy address</button>
          <a :href="getExplorerUrl(config, 'address', walletState.address)" target="_blank" rel="noopener noreferrer"><AppIcon name="external" :size="14" />View on explorer</a>
          <button type="button" @click="disconnectWallet"><AppIcon name="logout" :size="14" />Disconnect</button>
        </div>
      </div>
      <button type="button" class="btn btn-icon mobile-only" style="width: 44px; height: 44px" aria-label="Open menu" @click="uiState.isMobileMenuOpen = true">
        <AppIcon name="menu" :size="20" />
      </button>
    </div>
  </header>
  <div v-if="config.bannerMessage" class="banner site-banner" role="status">
    <AppIcon name="wrench" :size="14" /><span>{{ config.bannerMessage }}</span>
  </div>
</template>
