<script setup lang="ts">
import { computed, ref, watch } from "vue";

import { uiState } from "../composables/useUi";
import { connectWallet, walletState, type WalletOption } from "../lib/chain/wallet";
import AppIcon from "./AppIcon.vue";
import BaseModal from "./BaseModal.vue";

/** Wallets to point people to when none of them is installed. */
const SUGGESTED_WALLETS = [
  { name: "Phantom", url: "https://phantom.com/download" },
  { name: "Solflare", url: "https://solflare.com/download" },
  { name: "Backpack", url: "https://backpack.app/download" },
];

const chosen = ref<WalletOption | null>(null);
const notInstalled = computed(() =>
  SUGGESTED_WALLETS.filter(
    (suggested) => !walletState.options.some((option) => option.name === suggested.name),
  ),
);
const close = () => {
  uiState.isConnectModalOpen = false;
  chosen.value = null;
};
const choose = (option: WalletOption) => {
  chosen.value = option;
  void connectWallet(option);
};
watch(
  () => walletState.status,
  (status) => {
    if (status === "connected") close();
  },
);
</script>

<template>
  <BaseModal v-if="uiState.isConnectModalOpen" label="Connect a wallet" @close="close">
    <div v-if="!chosen" class="modal-b fc g16" style="padding-top: 24px">
      <div class="f jb ac">
        <h3 class="t18 b">Connect a wallet</h3>
        <button type="button" class="btn btn-sm btn-icon btn-ghost" aria-label="Close" @click="close">
          <AppIcon name="x" :size="14" />
        </button>
      </div>
      <p class="muted t13 lh">
        Choose a Solana wallet. You need staked EFFECT to vote. Reading is always open.
      </p>
      <div class="fc g8">
        <button v-for="option in walletState.options" :key="option.name" type="button" class="wl" @click="choose(option)">
          <span class="lg">
            <img v-if="option.icon" :src="option.icon" alt="" />
            <template v-else>{{ option.name.slice(0, 2) }}</template>
          </span>
          <span class="fl1">{{ option.name }}</span>
          <span class="tag">{{ option.wallet ? "Detected" : "Localnet only" }}</span>
        </button>
        <a v-for="suggested in notInstalled" :key="suggested.name" class="wl" :href="suggested.url" target="_blank" rel="noopener noreferrer">
          <span class="lg">{{ suggested.name.slice(0, 2) }}</span>
          <span class="fl1">{{ suggested.name }}</span>
          <span class="muted t13">Not installed</span>
        </a>
      </div>
      <span class="note">Connecting never moves funds.</span>
    </div>

    <div v-else class="modal-b fc g16 ac ctr" style="padding-top: 24px">
      <div class="f je w100">
        <button type="button" class="btn btn-sm btn-icon btn-ghost" aria-label="Close" @click="close">
          <AppIcon name="x" :size="14" />
        </button>
      </div>
      <span class="wl lg" style="width: 56px; height: 56px; padding: 0; justify-content: center; border-radius: 14px; background: var(--muted-bg); border: 0">
        <img v-if="chosen.icon" :src="chosen.icon" alt="" style="width: 32px; height: 32px" />
        <template v-else>{{ chosen.name.slice(0, 2) }}</template>
      </span>
      <h3 class="t18 b">Approve in {{ chosen.name }}</h3>
      <p class="muted t13 lh">
        Open the {{ chosen.name }} popup and approve the connection. This does not cost anything.
      </p>
      <span v-if="walletState.status === 'connecting'" class="f ac g8 b t14">
        <AppIcon name="spinner" :size="14" spin />Waiting
      </span>
      <div v-if="walletState.wasRejected || walletState.error" class="alert al-err t13 w100" style="text-align: left" role="alert">
        <AppIcon name="alertCircle" />
        <div>
          <b>{{ walletState.wasRejected ? "Connection rejected." : "Could not connect." }}</b>
          {{ walletState.wasRejected ? "Try again, or pick another wallet." : walletState.error }}
        </div>
      </div>
      <div v-if="walletState.status !== 'connecting'" class="f g8">
        <button type="button" class="btn btn-primary" @click="choose(chosen)">Try again</button>
        <button type="button" class="btn" @click="chosen = null">Choose another</button>
      </div>
    </div>
  </BaseModal>
</template>
