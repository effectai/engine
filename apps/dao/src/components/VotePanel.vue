<script setup lang="ts">
// "Your vote" on the proposal page. It always says what is possible now and
// what to do next.
import { computed, ref } from "vue";
import { RouterLink } from "vue-router";

import { useActions } from "../composables/useActions";
import { openConnectModal } from "../composables/useUi";
import { useVotingPower } from "../composables/useVotingPower";
import { useAppConfig } from "../config";
import { walletSigner, walletState } from "../lib/chain/wallet";
import { getSetupSteps, type VoteChoice } from "../lib/dao/flows";
import type { DaoState } from "../lib/dao/state";
import type { ProposalView } from "../lib/dao/view";
import { isVotingActivated } from "../lib/dao/voter";
import { formatAmount, formatDateTimeUtc, formatMultiplier } from "../lib/format";
import AppIcon from "./AppIcon.vue";
import VoteBadge from "./VoteBadge.vue";
import VoteModal from "./VoteModal.vue";

const SECONDS_PER_DAY = 86_400n;

const props = defineProps<{ view: ProposalView; dao: DaoState }>();
const config = useAppConfig();
const { run } = useActions();
const { voter, isLoading, stakes, votingPower, stakedAmount, multiplierBasisPoints } = useVotingPower();
const symbol = config.governingToken.symbol;
const decimals = computed(() => props.dao.governingMint.decimals);

const modalChoice = ref<VoteChoice | null>(null);
const stage = computed(() => props.view.stage);
const hasEnded = computed(() => !["draft", "voting", "cancelled"].includes(stage.value));
const wasCancelledBeforeVoting = computed(() => stage.value === "cancelled" && props.view.times.votingStartedAt === null);
const myVote = computed(() => props.view.myVote);
const minStake = computed(() => props.dao.registrar.config.minStakeToVoteAmount);
const isBelowMinimum = computed(() => stakedAmount.value < minStake.value);
const minStakeText = computed(() => `${formatAmount(minStake.value, decimals.value)} ${symbol}`);
const powerText = computed(() => formatAmount(votingPower.value, decimals.value, 0));
const needsSetup = computed(
  () => voter.value !== undefined && (!isVotingActivated(voter.value) || voter.value.constitution !== "signed"),
);
const setupWord = computed(() => {
  if (!voter.value) return "";
  if (!isVotingActivated(voter.value)) return "Activate and vote";
  return voter.value.constitution === "signed" ? "Vote" : "Sign and vote";
});

const activateOnly = () => {
  const signer = walletSigner.value;
  if (!signer || !voter.value) return;
  void run({
    title: "Activating voting",
    subtitle: "One-time setup for your wallet",
    steps: getSetupSteps({ dao: props.dao, voter: voter.value, signer }),
    doneTitle: "Voting activated",
    doneMessage: "Your wallet is set up to vote and to create proposals.",
  });
};
</script>

<template>
  <div class="card w p24 fc g16">
    <h2 class="t16 b">Your vote</h2>

    <template v-if="stage === 'draft'">
      <div class="alert al-neutral"><AppIcon name="info" /><div>Voting has not started. It opens when the author signs the proposal off.</div></div>
      <div class="f g8"><button type="button" class="btn btn-yes" style="flex: 1" disabled>Yes</button><button type="button" class="btn btn-no" style="flex: 1" disabled>No</button></div>
    </template>

    <p v-else-if="wasCancelledBeforeVoting" class="muted t14">This proposal was cancelled before voting started, so there is nothing to vote on.</p>

    <template v-else-if="hasEnded || stage === 'cancelled'">
      <div v-if="myVote" class="alert al-neutral" style="align-items: center">
        <VoteBadge :choice="myVote.choice" prefix="You voted " /><span class="t14">with <b>{{ formatAmount(myVote.weight, decimals, 0) }} voting power</b></span>
      </div>
      <div v-else class="alert al-neutral"><AppIcon name="clock" /><div><b>Voting has ended.</b> {{ walletState.address ? "You did not vote on this proposal." : "Connect a wallet to see whether you voted." }}</div></div>
      <RouterLink v-if="!myVote" class="btn btn-block" to="/proposals">See active proposals</RouterLink>
    </template>

    <template v-else-if="!walletState.address">
      <p class="muted t14">Connect a wallet to vote. You can read everything on this page without one.</p>
      <div class="f g8"><button type="button" class="btn btn-yes" style="flex: 1" disabled>Yes</button><button type="button" class="btn btn-no" style="flex: 1" disabled>No</button></div>
      <button type="button" class="btn btn-primary btn-lg btn-block" @click="openConnectModal"><AppIcon name="wallet" />Connect wallet</button>
    </template>

    <div v-else-if="isLoading || !voter" class="fc g8" aria-busy="true"><div class="sk" style="height: 28px; width: 60%"></div><div class="sk" style="height: 48px"></div><div class="sk" style="height: 48px"></div></div>

    <template v-else-if="myVote">
      <div class="alert al-neutral" style="align-items: center">
        <VoteBadge :choice="myVote.choice" prefix="You voted " /><span class="t14">with <b>{{ formatAmount(myVote.weight, decimals, 0) }} voting power</b></span>
      </div>
      <div v-if="isBelowMinimum" class="alert al-warn"><AppIcon name="warning" /><div><b>You cannot change this vote.</b> Your stake is now {{ formatAmount(stakedAmount, decimals) }} {{ symbol }}, under the {{ minStakeText }} needed to vote. Your vote still counts.</div></div>
      <button v-else type="button" class="btn btn-block" @click="modalChoice = myVote.choice === 'yes' ? 'no' : 'yes'"><AppIcon name="refresh" />Change vote</button>
      <p v-if="!isBelowMinimum" class="note">Changing withdraws your current vote and casts the new one in one wallet request. Your power is measured again at that moment. Unstaking after you voted does not cancel your vote.</p>
    </template>

    <template v-else-if="stakedAmount === 0n || isBelowMinimum">
      <div v-if="stakedAmount === 0n" class="alert al-warn"><AppIcon name="warning" /><div><b>No staked {{ symbol }} found.</b> Voting power comes from {{ symbol }} staked in the Effect staking app. Nothing is deposited or locked here.<template v-if="minStake > 0n"> You need at least {{ minStakeText }} staked to vote.</template></div></div>
      <div v-else class="alert al-warn"><AppIcon name="warning" /><div><b>You need at least {{ minStakeText }} staked to vote.</b> You have {{ formatAmount(stakedAmount, decimals) }} {{ symbol }} staked. Stake {{ formatAmount(minStake - stakedAmount, decimals) }} {{ symbol }} more in the Effect staking app.</div></div>
      <div class="kv t13"><span>Your voting power</span><span class="b">{{ powerText }} VP</span></div>
      <a class="btn btn-dark btn-lg btn-block" :href="config.links.stakingApp" target="_blank" rel="noopener noreferrer">Stake {{ symbol }}<AppIcon name="external" :size="14" /></a>
      <p class="note">After staking, come back and refresh. Staking, unstaking and rewards stay in the staking app.</p>
    </template>

    <template v-else>
      <div class="fc g4"><span class="muted t13">Your voting power on this proposal</span><span class="t32 b tight">{{ powerText }} <span class="t14 muted m5">VP</span></span></div>
      <div class="fc" style="border: 1px solid var(--border); border-radius: 8px; background: var(--card); padding: 4px 12px">
        <div class="kv t13"><span>Staked</span><span class="b">{{ formatAmount(stakedAmount, decimals, 0) }} {{ symbol }}{{ stakes.length > 1 ? ` in ${stakes.length} stakes` : "" }}</span></div>
        <div class="kv t13"><span>Age multiplier</span><span class="b">{{ formatMultiplier(multiplierBasisPoints) }}{{ stakes.length === 1 ? ` (${stakes[0].countedAgeSeconds / SECONDS_PER_DAY} days)` : "" }}</span></div>
      </div>
      <div v-if="needsSetup" class="alert al-info"><AppIcon name="info" /><div><b>First vote needs a one-time setup.</b> It creates your voting records and records your signature under the constitution, three small accounts in all. Each is its own request in your wallet, in front of the vote.</div></div>
      <div class="fc g8">
        <button type="button" class="btn btn-yes btn-block" @click="modalChoice = 'yes'"><AppIcon name="check" :size="18" />{{ setupWord }} Yes</button>
        <button type="button" class="btn btn-no btn-block" @click="modalChoice = 'no'"><AppIcon name="x" :size="18" />{{ setupWord }} No</button>
      </div>
      <button v-if="needsSetup" type="button" class="btn btn-ghost btn-sm" style="align-self: flex-start" @click="activateOnly">Only set up voting for now</button>
      <p class="note">Counts with your stake at the moment you vote. You can change your vote until voting ends{{ view.times.votingEndsAt ? ` on ${formatDateTimeUtc(view.times.votingEndsAt)}` : "" }}.</p>
    </template>

    <VoteModal v-if="modalChoice" :view="view" :dao="dao" :initial-choice="modalChoice" @close="modalChoice = null" />
  </div>
</template>
