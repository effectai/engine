<script setup lang="ts">
import { computed } from "vue";

import { useActions } from "../../composables/useActions";
import { useDaoState } from "../../composables/useDao";
import { copyText, openConnectModal } from "../../composables/useUi";
import { useVotingPower } from "../../composables/useVotingPower";
import { useEligibility } from "../../composables/useWizard";
import { useAppConfig } from "../../config";
import { walletSigner, walletState } from "../../lib/chain/wallet";
import { getSetupSteps } from "../../lib/dao/flows";
import { formatAmount, formatSol, toHex } from "../../lib/format";
import AddressText from "../AddressText.vue";
import AppIcon from "../AppIcon.vue";

const config = useAppConfig();
const { run } = useActions();
const { data: dao } = useDaoState();
const { voter } = useVotingPower();
const { fee, deposit, solNeeded, hasFee, hasSol, isActivated, hasSigned, problemCount, isEligible } = useEligibility();
const symbol = config.governingToken.symbol;
const decimals = computed(() => dao.value?.governingMint.decimals ?? 0);

const setUp = () => {
  const signer = walletSigner.value;
  if (!signer || !dao.value || !voter.value) return;
  void run({
    title: "Set up your wallet",
    subtitle: "One-time setup before a first vote or proposal",
    steps: getSetupSteps({ dao: dao.value, voter: voter.value, signer }),
    doneTitle: "Your wallet is set up",
    doneMessage: "You can vote and create proposals.",
  });
};
</script>

<template>
  <div v-if="!walletState.address" class="card w p32 fc ac g16 ctr">
    <span class="act-ic" style="width: 56px; height: 56px"><AppIcon name="wallet" :size="24" /></span>
    <h2 class="t20 b">Connect a wallet to create a proposal</h2>
    <p class="muted t14 lh" style="max-width: 460px">Anyone can propose. The wallet signs the constitution and pays the proposal fee.</p>
    <button type="button" class="btn btn-primary btn-lg" @click="openConnectModal"><AppIcon name="wallet" />Connect wallet</button>
  </div>
  <div v-else-if="!dao || !voter" class="card w p24 fc g12" aria-busy="true"><div class="sk" style="height: 20px; width: 30%"></div><div class="sk" style="height: 48px"></div><div class="sk" style="height: 48px"></div></div>
  <div v-else class="card w" style="overflow: hidden">
    <div class="p24" style="border-bottom: 1px solid var(--border)">
      <h2 class="t20 b">Eligibility</h2>
      <p class="muted t14" style="margin-top: 4px">Anyone can create a proposal. It needs a signed constitution and the proposal fee. No voting power is needed.</p>
    </div>
    <div v-if="!isEligible" class="p20" style="border-bottom: 1px solid var(--border)">
      <div class="alert al-err" role="alert"><AppIcon name="warning" /><div><b>{{ problemCount }} {{ problemCount === 1 ? "thing needs" : "things need" }} fixing before you can continue.</b> Your progress is not affected. Come back when {{ problemCount === 1 ? "it is" : "they are" }} fixed.</div></div>
    </div>

    <div class="rq">
      <span :class="['st', hasSigned ? 'ok' : 'no']"><AppIcon :name="hasSigned ? 'check' : 'x'" :size="14" /></span>
      <div class="fl1 fc g8">
        <div class="f jb ac wr g8"><span class="b t16">Constitution</span><span v-if="hasSigned" class="chip chip-completed">Signed</span><span v-else-if="voter.constitution === 'outdated'" class="chip chip-waiting">Signed an older version</span><span v-else class="chip chip-draft">Not signed</span></div>
        <span class="muted t13 break">A wallet signs the current constitution before it can propose. Fingerprint <span class="addr">{{ toHex(dao.registrar.config.constitutionHash) }}</span></span>
        <div class="f g8 wr">
          <a v-if="config.links.constitution" class="btn btn-sm" :href="config.links.constitution" target="_blank" rel="noopener noreferrer">Read the constitution<AppIcon name="external" :size="12" /></a>
          <button v-if="!hasSigned && isActivated" type="button" class="btn btn-dark btn-sm" @click="setUp"><AppIcon name="scroll" :size="14" />Sign the constitution</button>
        </div>
      </div>
    </div>

    <div class="rq">
      <span :class="['st', hasFee ? 'ok' : 'no']"><AppIcon :name="hasFee ? 'check' : 'x'" :size="14" /></span>
      <div class="fl1 fc g4">
        <div class="f jb ac wr g8"><span class="b t16">Proposal fee</span><span class="t16 b">{{ formatAmount(fee, decimals) }} {{ symbol }}</span></div>
        <span v-if="hasFee" class="muted t13">You hold {{ formatAmount(voter.tokenBalance, decimals, 2) }} {{ symbol }} outside your stake. The fee goes to the DAO treasury when you submit and is not refundable.</span>
        <span v-else class="t13"><b>{{ formatAmount(fee - voter.tokenBalance, decimals, 2) }} {{ symbol }} short.</b> The fee is paid from {{ symbol }} in your wallet, not from your stake. You hold {{ formatAmount(voter.tokenBalance, decimals, 2) }} {{ symbol }}. It is not refundable.</span>
      </div>
    </div>

    <div class="rq">
      <span :class="['st', hasSol ? 'ok' : 'no']"><AppIcon :name="hasSol ? 'check' : 'x'" :size="14" /></span>
      <div class="fl1 fc g8">
        <div class="f jb ac wr g8"><span class="b t16">SOL balance</span><span class="t16 b">{{ formatSol(voter.lamports) }} SOL</span></div>
        <span v-if="hasSol" class="muted t13">Enough for {{ deposit > 0n ? `the ${formatSol(deposit)} SOL deposit, ` : "" }}about {{ formatSol(solNeeded - deposit) }} SOL in rent and network fees.{{ deposit === 0n ? " There is no SOL deposit." : " The deposit is 0.1 SOL for each open proposal and comes back once the vote is decided." }}</span>
        <template v-else>
          <span class="t13"><b>{{ formatSol(solNeeded - voter.lamports) }} SOL short.</b> You need about {{ formatSol(solNeeded) }} SOL{{ deposit > 0n ? `, of which ${formatSol(deposit)} SOL is a refundable deposit` : " for rent and network fees" }}.</span>
          <div class="f ac g8"><AddressText :value="walletState.address" /><button type="button" class="btn btn-sm" @click="copyText(walletState.address)"><AppIcon name="copy" :size="12" />Copy address</button></div>
        </template>
      </div>
    </div>

    <div class="rq">
      <span :class="['st', isActivated ? 'ok' : 'no']"><AppIcon :name="isActivated ? 'check' : 'x'" :size="14" /></span>
      <div class="fl1 fc g8">
        <div class="f jb ac wr g8"><span class="b t16">Voting activated</span><span v-if="isActivated" class="chip chip-completed">Done</span><span v-else class="chip chip-draft">Not yet</span></div>
        <span class="muted t13">{{ isActivated ? "Your wallet is registered with the DAO. No setup needed." : "One-time setup. It creates the records your wallet proposes and votes with, and signs the constitution: three small accounts." }}</span>
        <button v-if="!isActivated" type="button" class="btn btn-dark btn-sm" style="align-self: flex-start" @click="setUp">Activate and sign</button>
      </div>
    </div>
  </div>
</template>
