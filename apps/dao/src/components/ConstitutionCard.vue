<script setup lang="ts">
// The constitution a wallet signs: its hash, a link to the text, and a Sign
// button when the wallet has not signed the current version.
import { computed } from "vue";

import { useActions } from "../composables/useActions";
import { useAppConfig } from "../config";
import { walletSigner } from "../lib/chain/wallet";
import { getSetupSteps } from "../lib/dao/flows";
import type { DaoState } from "../lib/dao/state";
import { isVotingActivated, type VoterState } from "../lib/dao/voter";
import { toHex } from "../lib/format";
import AppIcon from "./AppIcon.vue";

const props = defineProps<{ dao: DaoState; voter: VoterState }>();
const config = useAppConfig();
const { run } = useActions();
const isReady = computed(() => isVotingActivated(props.voter) && props.voter.constitution === "signed");

const setUp = () => {
  const signer = walletSigner.value;
  if (!signer) return;
  void run({
    title: props.voter.constitution === "outdated" ? "Sign the new constitution" : "Set up voting",
    subtitle: "One-time setup for your wallet",
    steps: getSetupSteps({ dao: props.dao, voter: props.voter, signer }),
    doneTitle: "Your wallet is set up",
    doneMessage: "You signed the current constitution and can vote and create proposals.",
  });
};
</script>

<template>
  <div class="card w p20 fc g12">
    <div class="f jb ac g8">
      <h3 class="t16 b">Constitution</h3>
      <span v-if="voter.constitution === 'signed'" class="chip chip-completed"><AppIcon name="check" :size="12" />Signed</span>
      <span v-else-if="voter.constitution === 'outdated'" class="chip chip-waiting">Signed an older version</span>
      <span v-else class="chip chip-draft">Not signed</span>
    </div>
    <p class="muted t13 lh">
      <template v-if="voter.constitution === 'signed'">Your wallet signed the current constitution.</template>
      <template v-else-if="voter.constitution === 'outdated'">The DAO changed the constitution after you signed. Sign the current version before your next vote or proposal.</template>
      <template v-else>A wallet signs the current constitution once before it can vote or create a proposal.</template>
    </p>
    <div class="fc g4"><span class="note">Fingerprint of the current text</span><span class="addr break">{{ toHex(dao.registrar.config.constitutionHash) }}</span></div>
    <a v-if="config.links.constitution" class="lnk t13 f ac g4" :href="config.links.constitution" target="_blank" rel="noopener noreferrer">Read the constitution<AppIcon name="external" :size="12" /></a>
    <button v-if="!isReady" type="button" class="btn btn-primary btn-block" @click="setUp">
      <AppIcon name="scroll" />{{ !isVotingActivated(voter) ? (voter.constitution === "signed" ? "Activate voting" : "Activate voting and sign") : "Sign the constitution" }}
    </button>
  </div>
</template>
