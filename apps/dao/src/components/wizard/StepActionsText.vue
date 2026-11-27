<script setup lang="ts">
import { computed } from "vue";

import { useDaoState } from "../../composables/useDao";
import { useWizard } from "../../composables/useWizard";
import { formatPeriod } from "../../lib/format";
import AppIcon from "../AppIcon.vue";

const { draft } = useWizard();
const { data: dao } = useDaoState();
const governanceConfig = computed(() => dao.value?.governance.config);
</script>

<template>
  <div>
    <div class="f jb ac wr g8" style="margin-bottom: 20px"><div class="fc g4"><h2 class="t24 b tight">Transactions</h2><p class="muted t14">Type: Text / signaling</p></div><span class="tag">Text / signaling</span></div>
    <div class="card w p32 fc ac g16 ctr" style="padding-top: 48px; padding-bottom: 48px">
      <span class="act-ic" style="width: 56px; height: 56px"><AppIcon name="file" :size="24" /></span>
      <h3 class="t20 b">This proposal has no on-chain transactions</h3>
      <p class="muted t14 lh" style="max-width: 520px">Text and signaling proposals only record what stakers think. If the vote passes, nothing executes on Solana. The outcome is carried out off-chain by whoever you name below.</p>
      <span class="note">Switch to another type in step 2 if you need on-chain transactions.</span>
    </div>
    <div class="card w p24 fc g16" style="margin-top: 20px">
      <div class="field"><label class="lbl" for="offchain-executor">Who carries out the outcome off-chain?</label><input id="offchain-executor" v-model="draft.offChainExecutor" class="input" placeholder="A team, a person or a role" /><span class="hint">Voters see this on the proposal page, under the description.</span></div>
      <div class="field"><label class="lbl" for="offchain-outcome">What happens if it passes?</label><textarea id="offchain-outcome" v-model="draft.offChainOutcome" class="ta" rows="3" placeholder="What will be done, and by when"></textarea></div>
    </div>
    <div v-if="governanceConfig" class="alert al-neutral" style="margin-top: 20px"><AppIcon name="info" /><div>Text proposals use the same voting rules: {{ formatPeriod(governanceConfig.votingBaseTime) }} of voting and the same Yes threshold. There is nothing to execute, so a passed text proposal stays Succeeded until you mark it as completed.</div></div>
  </div>
</template>
