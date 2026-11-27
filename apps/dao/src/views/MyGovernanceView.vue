<script setup lang="ts">
import { computed, ref } from "vue";
import { RouterLink } from "vue-router";

import AddressText from "../components/AddressText.vue";
import AppIcon from "../components/AppIcon.vue";
import ConstitutionCard from "../components/ConstitutionCard.vue";
import LoadingRows from "../components/LoadingRows.vue";
import StageChip from "../components/StageChip.vue";
import VoteBadge from "../components/VoteBadge.vue";
import { useProposalViews } from "../composables/useProposalViews";
import { openConnectModal } from "../composables/useUi";
import { useVotingPower } from "../composables/useVotingPower";
import { useAppConfig } from "../config";
import { walletState } from "../lib/chain/wallet";
import { draftStore } from "../lib/dao/drafts";
import { OPEN_VOTE_STAGES } from "../lib/dao/view";
import { isVotingActivated } from "../lib/dao/voter";
import { formatAmount, formatCount, formatMultiplier, formatProposalNumber } from "../lib/format";

const SECONDS_PER_DAY = 86_400n;
const BASIS_POINTS = 10_000;
/** Stake Score in the staking app: stake age in seconds divided by this. */
const STAKE_SCORE_DIVISOR = 100n;
const STAKE_SCORE_MAXIMUM = 864_000n;
const PAGE_SIZE = 6;

const config = useAppConfig();
const { views, dao, now } = useProposalViews();
const { voter, isLoading, stakes, votingPower, stakedAmount, multiplierBasisPoints } = useVotingPower();
const symbol = config.governingToken.symbol;
const decimals = computed(() => dao.value?.governingMint.decimals ?? 0);
const tab = ref<"votes" | "proposals">("votes");
const page = ref(0);

const myVotes = computed(() => views.value.filter((view) => view.myVote !== null));
const myProposals = computed(() => views.value.filter((view) => view.isMine));
const localDrafts = computed(() => draftStore.drafts.filter((draft) => draft.submission === null));
const needsVote = computed(() =>
  votingPower.value > 0n ? views.value.filter((view) => view.myVote === null && OPEN_VOTE_STAGES.includes(view.stage)) : [],
);
const unfinished = computed(() => myProposals.value.filter((view) => view.stage === "draft"));
const toComplete = computed(() => myProposals.value.filter((view) => view.stage === "succeeded"));
const needsSetup = computed(() => voter.value !== undefined && (!isVotingActivated(voter.value) || voter.value.constitution !== "signed"));
const attentionCount = computed(
  () => needsVote.value.length + localDrafts.value.length + unfinished.value.length + toComplete.value.length + (needsSetup.value ? 1 : 0),
);

const fullAfterDays = computed(() => dao.value?.registrar.config.ageBonusFullAfterDays ?? 1);
const maxMultiplier = computed(() => BASIS_POINTS + (dao.value?.registrar.config.maxAgeBonusBasisPoints ?? 0));
const ageDays = (seconds: bigint) => Number(seconds / SECONDS_PER_DAY);
const stakeScore = (stakeStartTime: bigint) => {
  const score = (now.value - stakeStartTime) / STAKE_SCORE_DIVISOR;
  return score < 0n ? 0n : score > STAKE_SCORE_MAXIMUM ? STAKE_SCORE_MAXIMUM : score;
};
const rows = computed(() => (tab.value === "votes" ? myVotes.value : myProposals.value));
const paged = computed(() => rows.value.slice(page.value * PAGE_SIZE, (page.value + 1) * PAGE_SIZE));
const setTab = (next: "votes" | "proposals") => {
  tab.value = next;
  page.value = 0;
};
</script>

<template>
  <div class="wrap" style="max-width: 1180px; padding-top: 32px; padding-bottom: 56px">
    <div v-if="!walletState.address" class="sys">
      <span class="ib"><AppIcon name="wallet" :size="24" /></span>
      <h2 class="t20 b">My governance</h2>
      <p class="muted t14 lh" style="max-width: 380px">Connect a wallet to see your voting power, your votes, your proposals and your drafts.</p>
      <button type="button" class="btn btn-primary" @click="openConnectModal"><AppIcon name="wallet" />Connect wallet</button>
    </div>
    <LoadingRows v-else-if="isLoading || !voter || !dao" />
    <template v-else>
      <div class="f jb ac wr g12" style="margin-bottom: 24px">
        <div class="fc g4"><h1 class="t32 b tight">My governance</h1><p class="muted t14 f ac g8 wr">Wallet <AddressText :value="walletState.address" copy /></p></div>
        <RouterLink class="btn btn-primary" to="/proposals/new"><AppIcon name="plus" />New proposal</RouterLink>
      </div>

      <div class="ga" style="grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr)); margin-bottom: 24px">
        <div class="stile"><span class="eyebrow">Voting power</span><span class="t32 b">{{ formatAmount(votingPower, decimals, 0) }} VP</span><span class="muted t13">Age multiplier {{ formatMultiplier(multiplierBasisPoints) }}</span></div>
        <div class="stile"><span class="eyebrow">Staked</span><span class="t32 b">{{ formatAmount(stakedAmount, decimals, 0) }}</span><span class="muted t13">{{ symbol }} in your {{ stakes.length > 1 ? `${stakes.length} stakes` : "stake" }}</span></div>
        <div class="stile"><span class="eyebrow">Votes cast</span><span class="t32 b">{{ myVotes.length }}</span><span class="muted t13">Across {{ views.filter((view) => view.stage !== "draft").length }} proposals</span></div>
        <div class="stile"><span class="eyebrow">Proposals created</span><span class="t32 b">{{ myProposals.length }}</span><span class="muted t13">{{ localDrafts.length }} {{ localDrafts.length === 1 ? "draft" : "drafts" }} in this browser</span></div>
      </div>

      <div class="main">
        <div class="content fc g16">
          <div class="card w p20 fc">
            <div class="f jb ac" style="margin-bottom: 12px"><h3 class="t16 b">Needs your attention</h3><span class="tag">{{ attentionCount }} {{ attentionCount === 1 ? "item" : "items" }}</span></div>
            <p v-if="attentionCount === 0" class="muted t14">Nothing is waiting for you.</p>
            <div v-if="needsSetup" class="need">
              <span class="act-ic"><AppIcon name="scroll" :size="14" /></span>
              <div class="fc g4 fl1"><span class="b t14">{{ voter.constitution === "outdated" ? "The constitution changed" : "Your wallet is not set up to vote yet" }}</span><span class="muted t13">{{ voter.constitution === "outdated" ? "Sign the current version before your next vote." : "Activate voting and sign the constitution. It is also bundled into your first vote." }}</span></div>
            </div>
            <div v-for="view in needsVote" :key="view.record.address" class="need">
              <span class="act-ic"><AppIcon name="check" :size="14" /></span>
              <div class="fc g4 fl1"><span class="b t14">{{ formatProposalNumber(view.record.number) }} {{ view.record.account.name }}</span><span class="muted t13">{{ view.timeLabel }} {{ view.timeValue }}. You have not voted.</span></div>
              <RouterLink class="btn btn-sm btn-primary" :to="`/proposals/${view.record.address}`">Vote</RouterLink>
            </div>
            <div v-for="draft in localDrafts" :key="draft.id" class="need">
              <span class="act-ic"><AppIcon name="pencil" :size="14" /></span>
              <div class="fc g4 fl1"><span class="b t14">{{ draft.title || "Untitled draft" }} is still a draft</span><span class="muted t13">Saved in this browser. Submit it when you are ready.</span></div>
              <RouterLink class="btn btn-sm" :to="`/proposals/new?draft=${draft.id}`">Open draft</RouterLink>
            </div>
            <div v-for="view in unfinished" :key="view.record.address" class="need">
              <span class="act-ic"><AppIcon name="warning" :size="14" /></span>
              <div class="fc g4 fl1"><span class="b t14">{{ formatProposalNumber(view.record.number) }} was not fully submitted</span><span class="muted t13">{{ view.record.account.name }}. Finish submitting it or cancel it.</span></div>
              <RouterLink class="btn btn-sm" :to="`/proposals/${view.record.address}`">Open</RouterLink>
            </div>
            <div v-for="view in toComplete" :key="view.record.address" class="need">
              <span class="act-ic"><AppIcon name="doubleCheck" :size="14" /></span>
              <div class="fc g4 fl1"><span class="b t14">{{ formatProposalNumber(view.record.number) }} passed</span><span class="muted t13">{{ view.record.account.name }}. Mark it as completed once it is carried out.</span></div>
              <RouterLink class="btn btn-sm" :to="`/proposals/${view.record.address}`">Open</RouterLink>
            </div>
          </div>

          <div class="card w">
            <div class="tabs" role="tablist" style="padding: 0 16px">
              <button type="button" role="tab" :aria-selected="tab === 'votes'" :class="['tab', tab === 'votes' ? 'on' : '']" @click="setTab('votes')">My votes <span class="cnt">{{ myVotes.length }}</span></button>
              <button type="button" role="tab" :aria-selected="tab === 'proposals'" :class="['tab', tab === 'proposals' ? 'on' : '']" @click="setTab('proposals')">My proposals <span class="cnt">{{ myProposals.length }}</span></button>
            </div>
            <div v-if="rows.length === 0" class="em"><div class="b">{{ tab === "votes" ? "You have not voted yet" : "You have not created a proposal yet" }}</div></div>
            <div v-else style="overflow-x: auto">
              <table class="tbl" style="min-width: 620px">
                <thead><tr><th style="min-width: 220px">Proposal</th><th>My vote</th><th class="r">My power</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  <tr v-for="view in paged" :key="view.record.address">
                    <td><span class="b">{{ formatProposalNumber(view.record.number) }} {{ view.record.account.name }}</span></td>
                    <td><VoteBadge v-if="view.stage !== 'draft'" :choice="view.myVote?.choice ?? null" /></td>
                    <td class="r">{{ view.myVote ? `${formatAmount(view.myVote.weight, decimals, 0)} VP` : "" }}</td>
                    <td><StageChip :chip="view.chip" /></td>
                    <td><RouterLink class="btn btn-sm" :to="`/proposals/${view.record.address}`">{{ view.myVote && view.stage === "voting" ? "Change" : "View" }}</RouterLink></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="rows.length > PAGE_SIZE" class="f jb ac p16" style="border-top: 1px solid var(--border)">
              <span class="muted t13">Showing {{ paged.length }} of {{ formatCount(rows.length) }}</span>
              <div class="f g8"><button type="button" class="btn btn-sm" :disabled="page === 0" @click="page -= 1">Previous</button><button type="button" class="btn btn-sm" :disabled="(page + 1) * PAGE_SIZE >= rows.length" @click="page += 1">Next</button></div>
            </div>
          </div>
        </div>

        <aside class="side fc g16">
          <div class="card w p20 fc g16">
            <h3 class="t16 b">Your stake</h3>
            <template v-if="stakes.length === 0">
              <p class="muted t13 lh">This wallet has no staked {{ symbol }}, so it has 0 voting power. It can still create a proposal for the fee.</p>
              <a class="btn btn-dark btn-block" :href="config.links.stakingApp" target="_blank" rel="noopener noreferrer">Stake {{ symbol }}<AppIcon name="external" :size="14" /></a>
            </template>
            <template v-else-if="stakes.length === 1">
              <div class="sbar" role="img" :aria-label="`Counted stake age ${ageDays(stakes[0].countedAgeSeconds)} of ${fullAfterDays} days, multiplier ${formatMultiplier(multiplierBasisPoints)} of a possible ${formatMultiplier(maxMultiplier)}`"><i :style="{ width: `${Math.min(100, (ageDays(stakes[0].countedAgeSeconds) / fullAfterDays) * 100)}%` }"></i></div>
              <div class="fc">
                <div class="kv"><span>Staked</span><span class="b">{{ formatAmount(stakedAmount, decimals, 0) }} {{ symbol }}</span></div>
                <div class="kv"><span>Counted stake age</span><span class="b">{{ ageDays(stakes[0].countedAgeSeconds) }} days</span></div>
                <div class="kv"><span>Age multiplier</span><span class="b">{{ formatMultiplier(multiplierBasisPoints) }}</span></div>
                <div class="kv"><span>Voting power</span><span class="b">{{ formatAmount(votingPower, decimals, 0) }} VP</span></div>
                <div class="kv"><span>Stake Score in the staking app</span><span class="b">{{ formatCount(stakeScore(stakes[0].stakeStartTime)) }}</span></div>
              </div>
            </template>
            <template v-else>
              <p class="muted t13 lh">This wallet has {{ stakes.length }} stakes. The DAO adds them up.</p>
              <div v-for="(stake, index) in stakes" :key="stake.address" class="fc" style="border: 1px solid var(--border); border-radius: 8px; padding: 4px 12px">
                <div class="kv t13"><span>Stake {{ index + 1 }}</span><AddressText :value="stake.address" /></div>
                <div class="kv t13"><span>Staked</span><span class="b">{{ formatAmount(stake.amount, decimals, 0) }} {{ symbol }}</span></div>
                <div class="kv t13"><span>Counted age</span><span class="b">{{ ageDays(stake.countedAgeSeconds) }} days</span></div>
                <div class="kv t13"><span>Multiplier</span><span class="b">{{ formatMultiplier(stake.multiplierBasisPoints) }}</span></div>
                <div class="kv t13"><span>Voting power</span><span class="b">{{ formatAmount(stake.votingPower, decimals, 0) }} VP</span></div>
                <div class="kv t13"><span>Stake Score</span><span class="b">{{ formatCount(stakeScore(stake.stakeStartTime)) }}</span></div>
              </div>
            </template>
            <div v-if="stakes.length > 0" class="muted t13 lh">The multiplier grows from 1x to {{ formatMultiplier(maxMultiplier) }} over {{ fullAfterDays }} days. The DAO does not count stake age from before the age floor, so the counted age can be lower than the Stake Score suggests.</div>
            <RouterLink class="btn btn-block" to="/how-it-works">How voting power works</RouterLink>
          </div>

          <ConstitutionCard :dao="dao" :voter="voter" />

          <div class="card w p20 fc g12">
            <h3 class="t16 b">My proposals</h3>
            <p v-if="myProposals.length === 0 && localDrafts.length === 0" class="muted t13">None yet.</p>
            <div class="fc">
              <div v-for="draft in localDrafts" :key="draft.id" class="kv"><span><RouterLink :to="`/proposals/new?draft=${draft.id}`">{{ draft.title || "Untitled draft" }}</RouterLink></span><span class="chip chip-draft">Draft</span></div>
              <div v-for="view in myProposals.slice(0, 5)" :key="view.record.address" class="kv"><span><RouterLink :to="`/proposals/${view.record.address}`">{{ formatProposalNumber(view.record.number) }} {{ view.record.account.name }}</RouterLink></span><StageChip :chip="view.chip" /></div>
            </div>
          </div>
        </aside>
      </div>
    </template>
  </div>
</template>
