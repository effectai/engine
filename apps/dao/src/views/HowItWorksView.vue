<script setup lang="ts">
import { computed } from "vue";
import { RouterLink } from "vue-router";

import LoadingRows from "../components/LoadingRows.vue";
import { useDaoState } from "../composables/useDao";
import { openConnectModal } from "../composables/useUi";
import { useAppConfig } from "../config";
import { walletState } from "../lib/chain/wallet";
import { formatAmount, formatDateUtc, formatMultiplier, formatPeriod } from "../lib/format";

const BASIS_POINTS = 10_000;
const EXAMPLE_STAKE = 100_000;

const config = useAppConfig();
const { data: dao } = useDaoState();
const symbol = config.governingToken.symbol;
const governanceConfig = computed(() => dao.value?.governance.config);
const registrarConfig = computed(() => dao.value?.registrar.config);
const decimals = computed(() => dao.value?.governingMint.decimals ?? 0);
const bonus = computed(() => (registrarConfig.value?.maxAgeBonusBasisPoints ?? 0) / BASIS_POINTS);
const fullAfterDays = computed(() => registrarConfig.value?.ageBonusFullAfterDays ?? 1);
/** An example at 80% of the way to the full bonus. */
const exampleDays = computed(() => Math.round(fullAfterDays.value * 0.8));
const examplePower = computed(() => Math.round(EXAMPLE_STAKE * (1 + (bonus.value * exampleDays.value) / fullAfterDays.value)));
const yesPercent = computed(() => {
  const threshold = governanceConfig.value?.communityVoteThreshold;
  return threshold?.__kind === "YesVotePercentage" ? threshold.fields[0] : null;
});
const thresholdWeight = computed(() =>
  dao.value && yesPercent.value !== null ? (dao.value.configuredMaxVoterWeight * BigInt(yesPercent.value) + 99n) / 100n : null,
);
const fee = computed(() => (registrarConfig.value ? `${formatAmount(registrarConfig.value.proposalFeeAmount, decimals.value)} ${symbol}` : ""));
const hasDeposit = computed(() => (governanceConfig.value?.depositExemptProposalCount ?? 0) === 0);
</script>

<template>
  <div class="wrap" style="max-width: 1000px; padding-top: 40px; padding-bottom: 56px">
    <div class="fc g8" style="margin-bottom: 32px; max-width: 640px">
      <h1 class="t32 b tight">How the Effect DAO works</h1>
      <p class="muted t16 lh">{{ symbol }} stakers decide what the DAO does. Anyone can propose for a fee. {{ registrarConfig && registrarConfig.minStakeToVoteAmount > 0n ? `Everyone with at least ${formatAmount(registrarConfig.minStakeToVoteAmount, decimals)} ${symbol} staked can vote.` : `Everyone with staked ${symbol} can vote.` }} Passed proposals run on Solana.</p>
    </div>

    <LoadingRows v-if="!dao || !governanceConfig || !registrarConfig" :rows="4" />
    <template v-else>
      <h2 class="t20 b" style="margin-bottom: 12px">The life of a proposal</h2>
      <div class="lc" style="margin-bottom: 32px">
        <div class="ls"><span class="n">1</span><span class="b t14">Draft</span><span class="muted t13 lh">The author writes the proposal and adds transactions. The draft stays in their browser and can be edited freely until they submit it.</span></div>
        <div class="ls"><span class="n">2</span><span class="b t14">Voting</span><span class="muted t13 lh">Stakers vote Yes or No for {{ formatPeriod(governanceConfig.votingBaseTime) }}. You can change your vote until voting ends.</span></div>
        <div class="ls"><span class="n">3</span><span class="b t14">Hold-up</span><span class="muted t13 lh">If it passed, a waiting period of {{ formatPeriod(governanceConfig.minTransactionHoldUpTime) }} before execution. A passed proposal cannot be stopped during it.</span></div>
        <div class="ls"><span class="n">4</span><span class="b t14">Execute</span><span class="muted t13 lh">Anyone can run the transactions. Each one runs on its own, in any order.</span></div>
      </div>

      <div class="ga2" style="margin-bottom: 32px; align-items: stretch">
        <div class="card w p24 fc g12">
          <h3 class="t18 b">Voting power</h3>
          <p v-if="bonus === 0" class="muted t14 lh">Your voting power (VP) equals your staked {{ symbol }}. The DAO currently counts plain stake, so stake age does not add power.</p>
          <p v-else class="muted t14 lh">Your voting power (VP) comes from your staked {{ symbol }}. An older stake counts for more. The multiplier is 1x for a new stake and grows to {{ formatMultiplier(BASIS_POINTS * (1 + bonus)) }} at {{ fullAfterDays }} days. A wallet normally has one stake. To vote with a different stake, connect that wallet.</p>
          <div class="code">VP = stake x (1 + {{ bonus === 1 ? "" : `${bonus} x ` }}age in days / {{ fullAfterDays }})</div>
          <span class="note">Example: {{ EXAMPLE_STAKE.toLocaleString("en-US") }} {{ symbol }} staked for {{ exampleDays }} days gives {{ examplePower.toLocaleString("en-US") }} VP.</span>
          <span class="note">Age counts from {{ formatDateUtc(registrarConfig.ageFloorTimestamp) }} at the earliest. The Stake Score in the staking app also counts age from before that date, so it can be higher than the age the DAO counts.</span>
        </div>
        <div class="card w p24 fc g12">
          <h3 class="t18 b">What passes a vote</h3>
          <p v-if="thresholdWeight !== null" class="muted t14 lh">A proposal passes when Yes reaches at least {{ formatAmount(thresholdWeight, decimals, 0) }} VP and Yes is larger than No. That is {{ yesPercent }}% of the max voter weight of {{ formatAmount(dao.configuredMaxVoterWeight, decimals, 0) }} VP. The bar on every proposal shows where that line is.</p>
          <div class="bar" role="img" aria-label="Example bar with Yes past the threshold marker and a small No"><span class="y" style="width: 82%"></span><span class="n" style="width: 6%"></span><span class="mk"></span></div>
          <span class="note">Yes and No are always written out. The colour is never the only signal.</span>
          <span class="note">The max voter weight caps nobody. It is only the base of the threshold. If more votes are cast than it, the votes cast become the base.</span>
        </div>
      </div>

      <div class="card w p24" style="margin-bottom: 32px">
        <h3 class="t18 b" style="margin-bottom: 8px">Common questions</h3>
        <details class="faq" open><summary>What happens to my {{ symbol }} when I vote?</summary><p>Voting is a Solana transaction signed by your wallet. Nothing leaves your stake. Unstaking does not change votes already cast.</p></details>
        <details class="faq"><summary>How much do I need staked to vote?</summary><p>{{ registrarConfig.minStakeToVoteAmount > 0n ? `At least ${formatAmount(registrarConfig.minStakeToVoteAmount, decimals)} ${symbol}, counted before the age bonus and summed over your stakes. Tokens in your wallet do not count. Proposing has no minimum, only the fee.` : `Any amount. Proposing has no minimum either, only the fee.` }} The DAO can change this by proposal.</p></details>
        <details class="faq"><summary>What does a proposal cost?</summary><p>A fee of {{ fee }}, paid to the DAO treasury when the proposal is sent. The fee is not refundable, also when the proposal is cancelled, defeated or vetoed.{{ hasDeposit ? " The governance program also holds a SOL deposit of 0.1 SOL for each open proposal, returned once the vote is decided." : " There is no SOL deposit." }} You also pay a small network fee and rent for the proposal's accounts.</p></details>
        <details class="faq"><summary>Why do I sign the constitution?</summary><p>A wallet signs the current constitution once before it can vote or propose. If the DAO changes the constitution, every wallet signs the new text before its next vote. Signing costs a network fee and a little rent, nothing else.</p></details>
        <details class="faq"><summary>What is the council veto?</summary><p>A small council can stop a proposal while voting runs. It needs {{ governanceConfig.councilVetoVoteThreshold.__kind === "YesVotePercentage" ? `${governanceConfig.councilVetoVoteThreshold.fields[0]}%` : "a share" }} of the {{ dao.councilMintSupply }} council seats. The council cannot create or approve proposals, and it cannot stop a proposal once it has passed.</p></details>
        <details class="faq"><summary>Who can execute a passed proposal?</summary><p>Anyone. Executors pay network fees. Transactions can be executed in any order.</p></details>
        <details class="faq"><summary>What if a transaction fails?</summary><p>The person who tried sees the error. Nothing is recorded on-chain. The proposal's author can flag the transaction as failed, which shows the proposal under Execution error. Anyone can still retry it.</p></details>
        <details class="faq"><summary>Does a config change affect open proposals?</summary><p>Yes. New rules apply to proposals that are already open, at once.</p></details>
        <details class="faq"><summary>Who holds the upgrade keys?</summary><p>The EFFECT Team holds the upgrade keys of all programs, including the governance program and the voting plugin. The DAO does not control program upgrades.</p></details>
        <details class="faq"><summary>Does topping up my stake change my multiplier?</summary><p>Yes. The staking program averages the age of the old and the new tokens. A stake that started before {{ formatDateUtc(registrarConfig.ageFloorTimestamp) }} can add some tokens without losing counted age, because its stored age is older than the date the DAO counts from.</p></details>
      </div>

      <div class="card w p24 f jb ac wr g16" style="background: var(--fg); color: #fff; border-color: var(--fg)">
        <div class="fc g4"><h3 class="t20 b">Ready to take part?</h3><p class="t14" style="opacity: 0.8">Connect a wallet that holds staked {{ symbol }}.</p></div>
        <div class="f g12 wr">
          <RouterLink class="btn btn-primary" to="/proposals">Browse proposals</RouterLink>
          <button v-if="!walletState.address" type="button" class="btn" @click="openConnectModal">Connect wallet</button>
          <a v-else class="btn" :href="config.links.stakingApp" target="_blank" rel="noopener noreferrer">Open the staking app</a>
        </div>
      </div>
    </template>
  </div>
</template>
