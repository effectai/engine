<script setup lang="ts">
import {
  MAX_DEPOSIT_EXEMPT_PROPOSAL_COUNT,
  PROPOSAL_DEPOSIT_BASE_LAMPORTS,
} from "@effectai/stake-voter";
import { computed } from "vue";
import { RouterLink } from "vue-router";

import AddressText from "../components/AddressText.vue";
import AppIcon from "../components/AppIcon.vue";
import LoadingRows from "../components/LoadingRows.vue";
import MultiplierChart from "../components/MultiplierChart.vue";
import { useProposalViews } from "../composables/useProposalViews";
import { useVotingPower } from "../composables/useVotingPower";
import { useAppConfig } from "../config";
import { summarizeAction } from "../lib/dao/actions";
import { formatAmount, formatDateTimeUtc, formatDateUtc, formatMultiplier, formatPeriod, formatProposalNumber, formatSol, toHex } from "../lib/format";

const SECONDS_PER_DAY = 86_400n;
const BASIS_POINTS = 10_000;

const config = useAppConfig();
const { views, dao } = useProposalViews();
const { stakes, multiplierBasisPoints } = useVotingPower();
const symbol = config.governingToken.symbol;

const governanceConfig = computed(() => dao.value?.governance.config);
const registrarConfig = computed(() => dao.value?.registrar.config);
const decimals = computed(() => dao.value?.governingMint.decimals ?? 0);
const percentOf = (threshold: { __kind: string; fields?: readonly number[] } | undefined) =>
  threshold && threshold.__kind === "YesVotePercentage" && threshold.fields ? threshold.fields[0] : null;
const yesPercent = computed(() => percentOf(governanceConfig.value?.communityVoteThreshold));
const vetoPercent = computed(() => percentOf(governanceConfig.value?.councilVetoVoteThreshold));
const thresholdWeight = computed(() =>
  dao.value && yesPercent.value !== null
    ? (dao.value.configuredMaxVoterWeight * BigInt(yesPercent.value) + 99n) / 100n
    : null,
);
const depositBase = `${formatSol(PROPOSAL_DEPOSIT_BASE_LAMPORTS)} SOL`;
const depositExemptCount = computed(() => governanceConfig.value?.depositExemptProposalCount ?? 0);
const isDepositOff = computed(() => depositExemptCount.value >= MAX_DEPOSIT_EXEMPT_PROPOSAL_COUNT);
const depositText = computed(() =>
  isDepositOff.value
    ? "None"
    : depositExemptCount.value === 0
      ? `${depositBase} for each open proposal`
      : `None for the first ${depositExemptCount.value} open proposals`,
);
const depositMeaning = computed(() =>
  isDepositOff.value
    ? `Switched off. The governance program can ask ${depositBase} for each open proposal above a free count. The DAO set that count to ${depositExemptCount.value}, the highest the program accepts.`
    : `Built into the governance program: ${depositBase} for each open proposal above the free count, returned once the vote is decided.`,
);
const curve = computed(() => ({
  maxAgeBonusBasisPoints: registrarConfig.value?.maxAgeBonusBasisPoints ?? 0,
  fullAfterDays: registrarConfig.value?.ageBonusFullAfterDays ?? 1,
}));
const myAgeDays = computed(() => (stakes.value[0] ? Number(stakes.value[0].countedAgeSeconds / SECONDS_PER_DAY) : null));

/** Executed config changes, newest first. The chain keeps no other history. */
const history = computed(() =>
  dao.value
    ? views.value
        .filter((view) => view.record.type === "config" && view.record.actions.some((action) => action.executedAt !== null))
        .map((view) => ({
          view,
          executedAt: view.record.actions.reduce((latest, action) => (action.executedAt !== null && action.executedAt > latest ? action.executedAt : latest), 0n),
          titles: view.record.actions.map((action) => summarizeAction(action, dao.value!, config, true).title),
        }))
        .sort((left, right) => Number(right.executedAt - left.executedAt))
    : [],
);
</script>

<template>
  <div class="wrap" style="max-width: 1180px; padding-top: 32px; padding-bottom: 56px">
    <div class="f jb ac wr g12" style="margin-bottom: 24px">
      <div class="fc g4"><h1 class="t32 b tight">Parameters</h1><p class="muted t14">The rules every proposal follows. They change only through a passed Config change proposal.</p></div>
      <RouterLink class="btn btn-primary" to="/proposals/new?type=config">Propose a change</RouterLink>
    </div>

    <LoadingRows v-if="!dao || !governanceConfig || !registrarConfig" :rows="5" />
    <div v-else class="main">
      <div class="content fc g16">
        <div class="card w">
          <div class="f jb ac wr g8 p16" style="border-bottom: 1px solid var(--border)"><h3 class="t16 b">Voting rules</h3><span v-if="history[0]" class="muted t13">Last changed by {{ formatProposalNumber(history[0].view.record.number) }} on {{ formatDateUtc(history[0].executedAt) }}</span></div>
          <div style="overflow-x: auto">
            <table class="tbl">
              <thead><tr><th>Parameter</th><th>Value</th><th>What it means</th></tr></thead>
              <tbody>
                <tr><td class="b">Minimum stake to vote</td><td class="b" style="white-space: nowrap">{{ formatAmount(registrarConfig.minStakeToVoteAmount, decimals) }} {{ symbol }}</td><td class="muted">{{ registrarConfig.minStakeToVoteAmount === 0n ? "Any stake can vote." : "A wallet needs this much staked to vote, counted before the age bonus and summed over its stakes. Liquid tokens do not count." }}</td></tr>
                <tr><td class="b">Voting time</td><td class="b" style="white-space: nowrap">{{ formatPeriod(governanceConfig.votingBaseTime) }}</td><td class="muted">How long stakers can vote Yes or No.</td></tr>
                <tr><td class="b">Hold-up</td><td class="b" style="white-space: nowrap">{{ formatPeriod(governanceConfig.minTransactionHoldUpTime) }}</td><td class="muted">A waiting period before execution, counted from the end of voting. A passed proposal cannot be stopped during it.</td></tr>
                <tr><td class="b">Yes threshold</td><td class="b" style="white-space: nowrap">{{ yesPercent === null ? "Disabled" : `${yesPercent}%` }}<template v-if="thresholdWeight !== null"> ({{ formatAmount(thresholdWeight, decimals, 0) }} VP)</template></td><td class="muted">Yes votes needed to pass, as a share of the max voter weight. Yes must also beat No.</td></tr>
                <tr><td class="b">Max voter weight</td><td class="b" style="white-space: nowrap">{{ formatAmount(dao.configuredMaxVoterWeight, decimals, 0) }} VP</td><td class="muted">The base of the threshold. It caps nobody's voting power. If more votes are cast than this, the votes cast become the base.</td></tr>
                <tr><td class="b">Council veto</td><td class="b" style="white-space: nowrap">{{ vetoPercent === null ? "Disabled" : `${vetoPercent}% of ${dao.councilMintSupply} seats` }}</td><td class="muted">The share of council seats that stops a proposal while voting runs. The council cannot propose or approve.</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card w">
          <div class="f jb ac p16" style="border-bottom: 1px solid var(--border)"><h3 class="t16 b">Proposal rules</h3></div>
          <div style="overflow-x: auto">
            <table class="tbl">
              <thead><tr><th>Parameter</th><th>Value</th><th>What it means</th></tr></thead>
              <tbody>
                <tr><td class="b">Who can propose</td><td class="b">Anyone</td><td class="muted">No minimum stake. The wallet signs the constitution and pays the fee.</td></tr>
                <tr><td class="b">Proposal fee</td><td class="b" style="white-space: nowrap">{{ formatAmount(registrarConfig.proposalFeeAmount, decimals) }} {{ symbol }}</td><td class="muted">Paid to the DAO treasury when a proposal is created. Not refundable, also when the proposal is cancelled, defeated or vetoed.</td></tr>
                <tr><td class="b">SOL deposit</td><td class="b">{{ depositText }}</td><td class="muted">{{ depositMeaning }}</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card w p24 fc g16">
          <div class="f jb ac wr g8"><h3 class="t16 b">Voting power formula</h3><span class="tag">{{ curve.maxAgeBonusBasisPoints === 0 ? "Plain stake" : "Linear age bonus" }}</span></div>
          <p v-if="curve.maxAgeBonusBasisPoints === 0" class="muted t14 lh">Voting power equals your staked {{ symbol }}. Stake age does not add power.</p>
          <p v-else class="muted t14 lh">Voting power is your stake times a multiplier. The multiplier starts at 1x and grows with the age of your stake, up to {{ formatMultiplier(BASIS_POINTS + curve.maxAgeBonusBasisPoints) }} at {{ curve.fullAfterDays }} days.</p>
          <div class="code">VP = stake x (1 + {{ (curve.maxAgeBonusBasisPoints / BASIS_POINTS).toFixed(2).replace(/\.?0+$/, "") || "0" }} x counted age in days / {{ curve.fullAfterDays }})</div>
          <MultiplierChart :curve="curve" :mark-days="myAgeDays" :mark-label="myAgeDays === null ? '' : `Your stake: ${formatMultiplier(multiplierBasisPoints)} at ${myAgeDays} days`" />
          <div>
            <div class="kv"><span>Age counts from</span><span class="b">{{ formatDateTimeUtc(registrarConfig.ageFloorTimestamp) }}</span></div>
            <div class="kv"><span>Unstake delay the DAO relies on</span><span class="b">{{ formatPeriod(registrarConfig.unstakeDelaySeconds) }}</span></div>
            <div class="kv"><span>Constitution hash</span><span class="addr break" style="max-width: 60%">{{ toHex(registrarConfig.constitutionHash) }}</span></div>
          </div>
        </div>
      </div>

      <aside class="side fc g16">
        <div class="card w p20 fc g12">
          <h3 class="t16 b">Change history</h3>
          <p v-if="history.length === 0" class="muted t13">No config change has been executed yet.</p>
          <div v-else class="fc">
            <div v-for="entry in history" :key="entry.view.record.address" class="kv">
              <span><RouterLink class="b" :to="`/proposals/${entry.view.record.address}`">{{ formatProposalNumber(entry.view.record.number) }}</RouterLink> {{ entry.titles.join(", ") }}</span>
              <span class="muted" style="white-space: nowrap">{{ formatDateUtc(entry.executedAt) }}</span>
            </div>
          </div>
        </div>
        <div class="alert al-info t13"><AppIcon name="info" /><div>Voting time is {{ formatPeriod(governanceConfig.votingBaseTime) }}. It must stay under the unstake delay of {{ formatPeriod(registrarConfig.unstakeDelaySeconds) }}. The proposal builder blocks a change that breaks this, and the plugin refuses votes if it is broken.</div></div>
        <div class="card w p20 fc g8">
          <h3 class="t16 b">Where these live</h3>
          <p class="muted t13 lh">The parameters are stored on-chain in three accounts.</p>
          <div class="kv t13"><span>Governance</span><AddressText :value="dao.governanceAddress" copy link /></div>
          <div class="kv t13"><span>Realm</span><AddressText :value="dao.addresses.realm" copy link /></div>
          <div class="kv t13"><span>Plugin Registrar</span><AddressText :value="dao.registrarAddress" copy link /></div>
        </div>
      </aside>
    </div>
  </div>
</template>
