<script setup lang="ts">
import { computed } from "vue";
import { RouterLink } from "vue-router";

import AppIcon from "../components/AppIcon.vue";
import LoadError from "../components/LoadError.vue";
import LoadingRows from "../components/LoadingRows.vue";
import ProposalCard from "../components/ProposalCard.vue";
import StageChip from "../components/StageChip.vue";
import { useAllStakes, useTreasury } from "../composables/useDao";
import { useProposalViews } from "../composables/useProposalViews";
import { openConnectModal, useIsMobile } from "../composables/useUi";
import { useVotingPower } from "../composables/useVotingPower";
import { useAppConfig } from "../config";
import { walletState } from "../lib/chain/wallet";
import { getTokenSymbol } from "../lib/dao/actions";
import { draftStore } from "../lib/dao/drafts";
import { PROPOSAL_TYPE_LABELS } from "../lib/dao/proposals";
import { OPEN_VOTE_STAGES, PASSED_STAGES } from "../lib/dao/view";
import { getStakeVotingPowers, isVotingActivated, sumVotingPower } from "../lib/dao/voter";
import { formatAmount, formatCompactAmount, formatCount, formatIsoLocalDate, formatLongLocalDate, formatMultiplier, formatProposalNumber, formatSol, formatTimeAgo } from "../lib/format";

const RECENTLY_DECIDED_COUNT = 3;

const config = useAppConfig();
const isMobile = useIsMobile();
const { views, dao, now, isLoading, error, refetch } = useProposalViews();
const { data: treasury } = useTreasury();
const { data: allStakes } = useAllStakes();
const { voter, votingPower, stakedAmount, multiplierBasisPoints } = useVotingPower();
const symbol = config.governingToken.symbol;
const today = new Date();
const decimals = computed(() => dao.value?.governingMint.decimals ?? 0);

const active = computed(() => views.value.filter((view) => OPEN_VOTE_STAGES.includes(view.stage) || view.stage === "awaitingFinalize"));
const needsMyVote = computed(() =>
  votingPower.value > 0n
    ? views.value.filter(
        (view) => view.myVote === null && OPEN_VOTE_STAGES.includes(view.stage),
      )
    : [],
);
const otherActive = computed(() => active.value.filter((view) => !needsMyVote.value.includes(view)));
const ready = computed(() => views.value.filter((view) => view.stage === "readyToExecute" || view.stage === "executing"));
const decided = computed(() =>
  views.value
    .filter((view) => view.times.votingCompletedAt !== null)
    .sort((left, right) => Number(right.times.votingCompletedAt! - left.times.votingCompletedAt!)),
);
const passedCount = computed(() => decided.value.filter((view) => PASSED_STAGES.includes(view.stage)).length);

const totalVotingPower = computed(() =>
  dao.value && allStakes.value
    ? sumVotingPower(getStakeVotingPowers(allStakes.value, dao.value.registrar.config, now.value))
    : null,
);
const stakerCount = computed(() =>
  allStakes.value ? new Set(allStakes.value.map((stake) => stake.authority)).size : null,
);
const treasuryMain = computed(() => treasury.value?.tokens.find((token) => token.mint === config.dao.governingTokenMint) ?? null);
const treasuryOthers = computed(() => {
  if (!treasury.value) return "";
  return [
    `${formatSol(treasury.value.lamports, 2)} SOL`,
    ...treasury.value.tokens
      .filter((token) => token.mint !== config.dao.governingTokenMint && token.amount > 0n)
      .map((token) => `${formatCompactAmount(token.amount, token.decimals)} ${getTokenSymbol(config, token.mint)}`),
  ].join(", ");
});

const myOpenProposals = computed(() => views.value.filter((view) => view.isMine && (OPEN_VOTE_STAGES.includes(view.stage) || view.stage === "draft")));
const myVoteCount = computed(() => views.value.filter((view) => view.myVote !== null).length);
const myDraftCount = computed(() => draftStore.drafts.filter((draft) => draft.submission === null).length);
const hasStake = computed(() => stakedAmount.value > 0n);
</script>

<template>
  <div>
    <section class="desktop-only" style="background: var(--card); border-bottom: 1px solid var(--border)">
      <div class="wrap" style="padding-top: 40px; padding-bottom: 36px">
        <div class="fc g16" style="max-width: 720px">
          <h1 class="sr-only">Effect DAO</h1>
          <time class="t32 b tight" :datetime="formatIsoLocalDate(today)">{{ formatLongLocalDate(today) }}</time>
          <p v-if="!walletState.address" class="t16 muted lh">Govern the Effect DAO with the {{ symbol }} you stake. Stakers spend the treasury and change parameters by voting on proposals. Nothing to lock or deposit to vote. Browse proposals now, and connect a wallet with staked {{ symbol }} to vote.</p>
          <p v-else-if="hasStake" class="t16 muted lh">You have <b style="color: var(--fg)">{{ formatAmount(votingPower, decimals, 0) }} VP</b> and {{ needsMyVote.length }} {{ needsMyVote.length === 1 ? "proposal" : "proposals" }} waiting for your vote.</p>
          <p v-else class="t16 muted lh">This wallet is connected but has no staked {{ symbol }}, so it has 0 voting power and cannot vote yet. Stake {{ symbol }} to vote. Anyone can create a proposal for the fee.</p>
          <div class="f g12 wr" style="padding-top: 4px">
            <template v-if="!walletState.address">
              <button type="button" class="btn btn-primary btn-lg" :disabled="walletState.status === 'connecting'" @click="openConnectModal">{{ walletState.status === "connecting" ? "Connecting" : "Connect wallet" }}</button>
              <RouterLink class="btn btn-lg" to="/how-it-works">How it works</RouterLink>
            </template>
            <template v-else-if="hasStake">
              <RouterLink class="btn btn-primary btn-lg" to="/proposals">{{ needsMyVote.length > 0 ? "Vote now" : "View active proposals" }}<AppIcon name="arrowRight" /></RouterLink>
              <RouterLink class="btn btn-lg" to="/proposals/new">New proposal</RouterLink>
            </template>
            <template v-else>
              <a class="btn btn-primary btn-lg" :href="config.links.stakingApp" target="_blank" rel="noopener noreferrer">Stake {{ symbol }}</a>
              <RouterLink class="btn btn-lg" to="/how-it-works">How voting power works</RouterLink>
            </template>
          </div>
        </div>
      </div>
    </section>

    <section class="wrap sec desktop-only" style="padding-bottom: 8px">
      <div class="ga" style="grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr))">
        <div class="card w p20 fc g4">
          <span class="muted t13">Total voting power</span>
          <span class="t28 b tight" :title="totalVotingPower === null ? '' : `${formatAmount(totalVotingPower, decimals, 0)} voting power`">{{ totalVotingPower === null ? "…" : formatCompactAmount(totalVotingPower, decimals) }} <span class="t14 muted m5">VP</span></span>
          <span class="note">Live, across all stakers</span>
        </div>
        <div class="card w p20 fc g4"><span class="muted t13">Stakers</span><span class="t28 b tight">{{ stakerCount === null ? "…" : formatCount(stakerCount) }}</span><span class="note">Wallets with staked {{ symbol }}</span></div>
        <div class="card w p20 fc g4"><span class="muted t13">Active proposals</span><span class="t28 b tight">{{ active.length }}</span><span class="note">{{ walletState.address ? `${needsMyVote.length} need your vote` : "Open for voting now" }}</span></div>
        <div class="card w p20 fc g4">
          <span class="muted t13">Treasury</span>
          <span class="t28 b tight">{{ treasuryMain ? formatCompactAmount(treasuryMain.amount, treasuryMain.decimals) : treasury ? "0" : "…" }} <span class="t14 muted m5">{{ symbol }}</span></span>
          <span class="note">{{ treasury ? `and ${treasuryOthers}` : "Loading" }}</span>
        </div>
        <div class="card w p20 fc g4"><span class="muted t13">Passed to date</span><span class="t28 b tight">{{ passedCount }}</span><span class="note">Of {{ decided.length }} decided proposals</span></div>
      </div>
    </section>

    <div class="mobile-only fc g12" style="padding: 16px 16px 0">
      <div v-if="walletState.address" class="vpc">
        <span class="l">Your voting power</span>
        <span class="v">{{ formatAmount(votingPower, decimals, 0) }} VP</span>
        <span style="font-size: 13px; opacity: 0.8">{{ formatAmount(stakedAmount, decimals, 0) }} {{ symbol }} staked, {{ needsMyVote.length }} {{ needsMyVote.length === 1 ? "proposal needs" : "proposals need" }} your vote</span>
      </div>
      <div v-else class="vpc">
        <span class="l">Effect DAO</span>
        <span style="font-size: 14px; opacity: 0.85">Browse proposals now. Connect a wallet with staked {{ symbol }} to vote.</span>
        <button type="button" class="btn btn-primary" style="margin-top: 8px" @click="openConnectModal">Connect wallet</button>
      </div>
      <div class="mst">
        <div><span class="v">{{ active.length }}</span><span class="l">Active proposals</span></div>
        <div><span class="v">{{ ready.length }}</span><span class="l">Ready to execute</span></div>
        <div><span class="v">{{ treasuryMain ? formatCompactAmount(treasuryMain.amount, treasuryMain.decimals) : "0" }}</span><span class="l">{{ symbol }} in the treasury</span></div>
        <div><span class="v">{{ passedCount }}</span><span class="l">Passed to date</span></div>
      </div>
    </div>

    <div class="wrap sec">
      <LoadError v-if="error" title="Proposals could not be loaded" @retry="refetch()" />
      <LoadingRows v-else-if="isLoading || !dao" />
      <div v-else class="main">
        <div class="content fc g32">
          <section v-if="needsMyVote.length > 0">
            <div class="sh"><h2 class="t20 b f ac g8">Needs your vote <span class="pill-n">{{ needsMyVote.length }}</span></h2></div>
            <div v-if="isMobile" class="fc g12">
              <ProposalCard v-for="view in needsMyVote" :key="view.record.address" :view="view" :dao="dao" compact show-vote />
            </div>
            <div v-else class="card w" style="overflow: hidden">
              <div v-for="view in needsMyVote" :key="view.record.address" class="mini">
                <div class="fl1 fc g4">
                  <div class="f ac g8"><span class="muted t13 mono">{{ formatProposalNumber(view.record.number) }}</span><StageChip :chip="view.chip" /></div>
                  <RouterLink class="pc-t" :to="`/proposals/${view.record.address}`">{{ view.record.account.name }}</RouterLink>
                  <span class="muted t13 f ac g6"><AppIcon name="clock" :size="14" />{{ view.timeLabel }} {{ view.timeValue }}</span>
                </div>
                <RouterLink class="btn btn-dark" :to="`/proposals/${view.record.address}`">Review and vote<AppIcon name="arrowRight" /></RouterLink>
              </div>
            </div>
          </section>

          <section>
            <div class="sh"><h2 class="t20 b">{{ needsMyVote.length > 0 && isMobile ? "Also active" : "Active proposals" }}</h2><RouterLink class="lnk t14" to="/proposals">All proposals</RouterLink></div>
            <div v-if="(isMobile ? otherActive : active).length === 0" class="card w">
              <div class="em"><span class="ico"><AppIcon name="file" :size="24" /></span><div class="t16 b">No proposal is open for voting</div><p class="muted t14" style="max-width: 360px">Anyone can create one for the proposal fee.</p><RouterLink class="btn btn-dark" to="/proposals/new"><AppIcon name="plus" />New proposal</RouterLink></div>
            </div>
            <div v-else class="fc g16">
              <ProposalCard v-for="view in isMobile ? otherActive : active" :key="view.record.address" :view="view" :dao="dao" :compact="isMobile" :show-vote="walletState.address !== null" />
            </div>
          </section>

          <section v-if="ready.length > 0">
            <div class="sh"><h2 class="t20 b f ac g8">Ready to execute <span class="pill-n">{{ ready.length }}</span></h2></div>
            <div v-if="isMobile" class="fc g12">
              <ProposalCard v-for="view in ready" :key="view.record.address" :view="view" :dao="dao" compact />
            </div>
            <div v-else class="card w" style="overflow: hidden">
              <div v-for="view in ready" :key="view.record.address" class="mini">
                <div class="fl1 fc g4">
                  <div class="f ac g8"><span class="muted t13 mono">{{ formatProposalNumber(view.record.number) }}</span><span class="tag">{{ PROPOSAL_TYPE_LABELS[view.record.type] }}</span><StageChip :chip="view.chip" /></div>
                  <RouterLink class="pc-t" :to="`/proposals/${view.record.address}`">{{ view.record.account.name }}</RouterLink>
                  <span class="muted t13">{{ view.actionCounts.executed }} of {{ view.actionCounts.total }} transactions executed.</span>
                </div>
                <RouterLink class="btn btn-primary" :to="`/proposals/${view.record.address}`"><AppIcon name="play" />Execute</RouterLink>
              </div>
            </div>
          </section>

          <section v-if="decided.length > 0">
            <div class="sh"><h2 class="t20 b">Recently decided</h2><RouterLink class="lnk t14" to="/proposals">See all</RouterLink></div>
            <div v-if="isMobile" class="fc g12">
              <ProposalCard v-for="view in decided.slice(0, RECENTLY_DECIDED_COUNT)" :key="view.record.address" :view="view" :dao="dao" compact />
            </div>
            <div v-else class="card w" style="overflow: hidden">
              <div v-for="view in decided.slice(0, RECENTLY_DECIDED_COUNT)" :key="view.record.address" class="mini">
                <div class="fl1 fc g4">
                  <div class="f ac g8"><span class="muted t13 mono">{{ formatProposalNumber(view.record.number) }}</span><StageChip :chip="view.chip" /></div>
                  <RouterLink class="pc-t" :to="`/proposals/${view.record.address}`">{{ view.record.account.name }}</RouterLink>
                </div>
                <span class="muted t13 r">Decided {{ formatTimeAgo(view.times.votingCompletedAt!, now) }}<br />Yes {{ formatCompactAmount(view.tally.yesWeight, decimals) }}, No {{ formatCompactAmount(view.tally.noWeight, decimals) }}</span>
              </div>
            </div>
          </section>
        </div>

        <aside class="side desktop-only">
          <div v-if="walletState.address && voter" class="card w p24 fc g16 sticky">
            <div class="f jb ac">
              <h2 class="t16 b">My governance</h2>
              <span v-if="isVotingActivated(voter) && voter.constitution === 'signed'" class="chip chip-completed"><AppIcon name="check" :size="12" />Voting active</span>
              <span v-else class="chip chip-draft">Not activated</span>
            </div>
            <div class="fc g4">
              <span class="muted t13">Voting power</span>
              <span class="t32 b tight">{{ formatAmount(votingPower, decimals, 0) }} <span class="t14 muted m5">VP</span></span>
              <span class="note">{{ formatAmount(stakedAmount, decimals, 0) }} {{ symbol }} staked, {{ formatMultiplier(multiplierBasisPoints) }} age multiplier</span>
            </div>
            <div class="hr"></div>
            <div class="fc">
              <div class="kv"><span>Votes cast</span><span class="b">{{ myVoteCount }}</span></div>
              <div class="kv"><span>Open proposals I created</span><span class="b">{{ myOpenProposals.length }}</span></div>
              <div class="kv"><span>Drafts in this browser</span><span class="b">{{ myDraftCount }}</span></div>
            </div>
            <RouterLink class="btn btn-block" to="/me">Open My governance</RouterLink>
            <a class="btn btn-ghost btn-block" :href="config.links.stakingApp" target="_blank" rel="noopener noreferrer">Stake more {{ symbol }}<AppIcon name="external" :size="14" /></a>
          </div>
          <div v-else class="card w p24 fc g12 sticky">
            <h2 class="t16 b">My governance</h2>
            <p class="muted t14">Connect a wallet to see your voting power, your votes and your proposals.</p>
            <button type="button" class="btn btn-primary btn-block" @click="openConnectModal"><AppIcon name="wallet" />Connect wallet</button>
          </div>
        </aside>
      </div>
    </div>
  </div>
</template>
