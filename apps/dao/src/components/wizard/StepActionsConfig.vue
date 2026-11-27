<script setup lang="ts">
import { computed } from "vue";

import { useDaoState } from "../../composables/useDao";
import { useProposalViews } from "../../composables/useProposalViews";
import { useWizard } from "../../composables/useWizard";
import { useAppConfig } from "../../config";
import { toUtcDateTimeInput } from "../../lib/dao/actions";
import type { ConfigDraft } from "../../lib/dao/drafts";
import { OPEN_VOTE_STAGES } from "../../lib/dao/view";
import { formatAmount, formatDateTimeUtc, formatMultiplier, formatPeriod, formatProposalNumber, toHex } from "../../lib/format";
import AppIcon from "../AppIcon.vue";
import MultiplierChart from "../MultiplierChart.vue";

const SECONDS_PER_DAY = 86_400;
const BASIS_POINTS = 10_000;
const VOTING_DAY_OPTIONS = [3, 4, 5, 6, 7];
const EXAMPLE_STAKE = 100_000;
const EXAMPLE_AGE_DAYS = 365;

const config = useAppConfig();
const { draft, configPlan } = useWizard();
const { data: dao } = useDaoState();
const { views } = useProposalViews();
const symbol = config.governingToken.symbol;

const governanceConfig = computed(() => dao.value?.governance.config);
const registrarConfig = computed(() => dao.value?.registrar.config);
const decimals = computed(() => dao.value?.governingMint.decimals ?? 0);
const percentOf = (threshold: { __kind: string; fields?: readonly number[] } | undefined) =>
  threshold && threshold.__kind === "YesVotePercentage" && threshold.fields ? String(threshold.fields[0]) : "";

/** A text field of the draft that shows the current setting until it is edited. */
const field = (key: "holdUpTimeDays" | "yesThresholdPercent" | "maxVoterWeight" | "councilVetoThresholdPercent" | "proposalFee" | "minStakeToVote" | "constitutionHash" | "ageFloor", current: () => string) =>
  computed({
    get: () => draft.value.config[key] ?? current(),
    set: (value: string) => {
      draft.value.config[key] = value === current() ? null : value;
    },
  });
const plain = (amount: bigint) => formatAmount(amount, decimals.value, decimals.value).replace(/,/g, "");
const holdUpDays = field("holdUpTimeDays", () => String((governanceConfig.value?.minTransactionHoldUpTime ?? 0) / SECONDS_PER_DAY));
const yesThreshold = field("yesThresholdPercent", () => percentOf(governanceConfig.value?.communityVoteThreshold));
const vetoThreshold = field("councilVetoThresholdPercent", () => percentOf(governanceConfig.value?.councilVetoVoteThreshold));
const maxVoterWeight = field("maxVoterWeight", () => plain(dao.value?.configuredMaxVoterWeight ?? 0n));
const proposalFee = field("proposalFee", () => plain(registrarConfig.value?.proposalFeeAmount ?? 0n));
const minStakeToVote = field("minStakeToVote", () => plain(registrarConfig.value?.minStakeToVoteAmount ?? 0n));
const constitutionHash = field("constitutionHash", () => toHex(registrarConfig.value?.constitutionHash ?? []));
const ageFloor = field("ageFloor", () => toUtcDateTimeInput(registrarConfig.value?.ageFloorTimestamp ?? 0n));

const currentDays = (seconds: number | undefined) =>
  seconds !== undefined && seconds % SECONDS_PER_DAY === 0 ? seconds / SECONDS_PER_DAY : null;
const votingDays = computed(() => draft.value.config.votingTimeDays ?? currentDays(governanceConfig.value?.votingBaseTime));
const pickVotingDays = (days: number) => {
  draft.value.config.votingTimeDays = currentDays(governanceConfig.value?.votingBaseTime) === days ? null : days;
};

const currentBonus = computed(() => registrarConfig.value?.maxAgeBonusBasisPoints ?? 0);
const bonus = computed(() => draft.value.config.maxAgeBonusBasisPoints ?? currentBonus.value);
const setBonus = (basisPoints: number) => {
  draft.value.config.maxAgeBonusBasisPoints = basisPoints === currentBonus.value ? null : basisPoints;
};
const fullAfterDays = computed(() => registrarConfig.value?.ageBonusFullAfterDays ?? 1);
const exampleMultiplier = computed(() => 1 + (bonus.value / BASIS_POINTS) * (Math.min(EXAMPLE_AGE_DAYS, fullAfterDays.value) / fullAfterDays.value));

const isBlocked = computed(() => configPlan.value?.problems.votingWindow !== undefined);
const problems = computed((): Partial<Record<keyof ConfigDraft | "votingWindow", string>> => configPlan.value?.problems ?? {});
const openProposals = computed(() => views.value.filter((view) => OPEN_VOTE_STAGES.includes(view.stage)));
</script>

<template>
  <div>
    <div class="f jb ac wr g8" style="margin-bottom: 8px"><div class="fc g4"><h2 class="t24 b tight">Transactions: Config change</h2><p class="muted t14">Change how the DAO decides. Edit the values you want to change and leave the rest.</p></div><span class="tag">Config change</span></div>
    <div class="alert al-warn" style="margin-bottom: 20px"><AppIcon name="warning" /><div><b>Changes apply to open proposals at once</b>, from the moment this proposal is executed. They do not wait for open votes to end.<template v-if="openProposals.length > 0"> Open now: {{ openProposals.map((view) => formatProposalNumber(view.record.number)).join(", ") }}.</template></div></div>

    <div v-if="!dao || !governanceConfig || !registrarConfig || !configPlan" class="card w p24 fc g12" aria-busy="true"><div class="sk" style="height: 40px"></div><div class="sk" style="height: 160px"></div></div>
    <div v-else class="main">
      <div class="content fc g16">
        <div class="card w" style="overflow: hidden">
          <div class="p20" style="border-bottom: 1px solid var(--border)"><h3 class="t16 b">Voting rules</h3></div>
          <div class="rw">
            <div class="fc"><span class="b t14">Voting time</span><span class="cur">Current: {{ formatPeriod(governanceConfig.votingBaseTime) }}. How long stakers can vote Yes or No.</span></div>
            <div class="f ac g8"><div class="seg"><button v-for="days in VOTING_DAY_OPTIONS" :key="days" type="button" :class="votingDays === days ? 'on' : ''" @click="pickVotingDays(days)">{{ days }}</button></div><span class="t13 muted">days</span></div>
          </div>
          <div style="padding: 16px 20px; border-bottom: 1px solid var(--border)">
            <div v-if="isBlocked" class="alert al-err" role="alert"><AppIcon name="warning" /><div><b>Blocked: {{ problems.votingWindow }}</b> Unstaked {{ symbol }} unlocks after {{ formatPeriod(registrarConfig.unstakeDelaySeconds) }}. If voting ran that long or longer, the same tokens could vote, unstake, and vote again from another wallet.</div></div>
            <div v-else class="alert al-ok"><AppIcon name="checkCircle" /><div>Voting time is {{ formatPeriod(configPlan.votingWindowSeconds) }}, under the {{ formatPeriod(registrarConfig.unstakeDelaySeconds) }} unstaking lock.</div></div>
          </div>
          <div class="rw">
            <div class="fc"><span class="b t14">Hold-up time</span><span class="cur">Current: {{ formatPeriod(governanceConfig.minTransactionHoldUpTime) }}. Minimum wait before execution. It applies to proposals created after the change.</span><span v-if="problems.holdUpTimeDays" class="hint err">{{ problems.holdUpTimeDays }}</span></div>
            <div class="inp-wrap" style="width: 150px"><input v-model="holdUpDays" :class="['input', problems.holdUpTimeDays ? 'err' : '']" aria-label="Hold-up days" inputmode="decimal" /><span class="suf">days</span></div>
          </div>
          <div class="rw">
            <div class="fc"><span class="b t14">Yes threshold</span><span class="cur">Current: {{ percentOf(governanceConfig.communityVoteThreshold) }}%. Share of max voter weight Yes must reach. Whole percent.</span><span v-if="problems.yesThresholdPercent" class="hint err">{{ problems.yesThresholdPercent }}</span></div>
            <div class="inp-wrap" style="width: 150px"><input v-model="yesThreshold" :class="['input', problems.yesThresholdPercent ? 'err' : '']" aria-label="Yes threshold" inputmode="numeric" /><span class="suf">%</span></div>
          </div>
          <div class="rw">
            <div class="fc"><span class="b t14">Max voter weight</span><span class="cur">Current: {{ formatAmount(dao.configuredMaxVoterWeight, decimals, 0) }} VP. The threshold is measured against it. It caps nobody's voting power.</span><span v-if="problems.maxVoterWeight" class="hint err">{{ problems.maxVoterWeight }}</span></div>
            <div class="inp-wrap" style="width: 190px"><input v-model="maxVoterWeight" :class="['input', problems.maxVoterWeight ? 'err' : '']" aria-label="Max voter weight" inputmode="decimal" /><span class="suf">VP</span></div>
          </div>
          <div class="rw">
            <div class="fc"><span class="b t14">Minimum stake to vote</span><span class="cur">Current: {{ formatAmount(registrarConfig.minStakeToVoteAmount, decimals) }} {{ symbol }}. A wallet needs this much staked to vote, counted before the age bonus. 0 lets any stake vote.</span><span v-if="problems.minStakeToVote" class="hint err">{{ problems.minStakeToVote }}</span></div>
            <div class="inp-wrap" style="width: 190px"><input v-model="minStakeToVote" :class="['input', problems.minStakeToVote ? 'err' : '']" style="padding-right: 70px" aria-label="Minimum stake to vote" inputmode="decimal" /><span class="suf">{{ symbol }}</span></div>
          </div>
          <div class="rw">
            <div class="fc"><span class="b t14">Council veto threshold</span><span class="cur">Current: {{ percentOf(governanceConfig.councilVetoVoteThreshold) || "disabled" }}{{ percentOf(governanceConfig.councilVetoVoteThreshold) ? "%" : "" }} of {{ dao.councilMintSupply }} council seats.</span><span v-if="problems.councilVetoThresholdPercent" class="hint err">{{ problems.councilVetoThresholdPercent }}</span></div>
            <div class="inp-wrap" style="width: 150px"><input v-model="vetoThreshold" :class="['input', problems.councilVetoThresholdPercent ? 'err' : '']" aria-label="Council veto threshold" inputmode="numeric" /><span class="suf">%</span></div>
          </div>
        </div>

        <div class="card w" style="overflow: hidden">
          <div class="p20" style="border-bottom: 1px solid var(--border)"><h3 class="t16 b">Voting power formula</h3><p class="muted t13" style="margin-top: 2px">Voting power is staked amount times a multiplier based on stake age, capped at {{ fullAfterDays }} days.</p></div>
          <div class="p20 fc g16">
            <div class="seg" style="align-self: flex-start">
              <button type="button" :class="bonus === 0 ? 'on' : ''" @click="setBonus(0)">Plain stake</button>
              <button type="button" :class="bonus > 0 ? 'on' : ''" @click="setBonus(bonus > 0 ? bonus : currentBonus > 0 ? currentBonus : BASIS_POINTS)">Linear age bonus</button>
            </div>
            <div v-if="bonus > 0" class="field" style="max-width: 320px">
              <div class="f jb"><label class="lbl" for="max-bonus" style="margin: 0 0 6px">Max bonus at {{ fullAfterDays }} days</label><span class="b t13">+{{ (bonus / BASIS_POINTS).toFixed(1) }}x</span></div>
              <input id="max-bonus" type="range" min="1000" max="30000" step="1000" :value="bonus" @input="setBonus(Number(($event.target as HTMLInputElement).value))" />
              <span class="hint">Multiplier ends at {{ formatMultiplier(BASIS_POINTS + bonus) }}.</span>
            </div>
            <div v-else class="alert al-info"><AppIcon name="info" /><div>Plain stake: the multiplier is exactly 1.00 at every age. Voting power equals staked {{ symbol }}.</div></div>
            <div style="border: 1px solid var(--border); border-radius: 8px; background: #fff; padding: 12px">
              <div class="f jb ac wr g8" style="margin-bottom: 6px"><span class="b t13">Multiplier by stake age</span><span class="f ac g12 t12 muted"><span class="f ac g6"><svg width="24" height="8" aria-hidden="true"><line x1="0" y1="4" x2="24" y2="4" stroke="#141414" stroke-width="3" /></svg>New formula</span><span class="f ac g6"><svg width="24" height="8" aria-hidden="true"><line x1="0" y1="4" x2="24" y2="4" stroke="#8a8a8a" stroke-width="2" stroke-dasharray="4 3" /></svg>Current formula</span></span></div>
              <MultiplierChart :curve="{ maxAgeBonusBasisPoints: bonus, fullAfterDays }" :comparison="{ maxAgeBonusBasisPoints: currentBonus, fullAfterDays }" :mark-days="EXAMPLE_AGE_DAYS" />
            </div>
            <div class="alert al-neutral"><AppIcon name="info" /><div><b>Example.</b> A {{ EXAMPLE_STAKE.toLocaleString("en-US") }} {{ symbol }} stake aged 1 year ({{ EXAMPLE_AGE_DAYS }} days, the dot on the chart) would have <b>{{ Math.round(EXAMPLE_STAKE * exampleMultiplier).toLocaleString("en-US") }} VP</b>, a multiplier of {{ exampleMultiplier.toFixed(2) }}x.</div></div>
          </div>
          <div class="rw" style="border-top: 1px solid var(--border)">
            <div class="fc"><span class="b t14">Age floor</span><span class="cur">Current: {{ formatDateTimeUtc(registrarConfig.ageFloorTimestamp) }}. Stake age before this moment does not count. Enter UTC.</span><span v-if="problems.ageFloor" class="hint err">{{ problems.ageFloor }}</span></div>
            <input v-model="ageFloor" type="datetime-local" :class="['input', problems.ageFloor ? 'err' : '']" style="width: 220px" aria-label="Age floor, UTC" />
          </div>
        </div>

        <div class="card w" style="overflow: hidden">
          <div class="p20" style="border-bottom: 1px solid var(--border)"><h3 class="t16 b">Proposals and constitution</h3></div>
          <div class="rw">
            <div class="fc"><span class="b t14">Proposal fee</span><span class="cur">Current: {{ formatAmount(registrarConfig.proposalFeeAmount, decimals) }} {{ symbol }}. Paid to the treasury for every proposal, not refundable.</span><span v-if="problems.proposalFee" class="hint err">{{ problems.proposalFee }}</span></div>
            <div class="inp-wrap" style="width: 190px"><input v-model="proposalFee" :class="['input', problems.proposalFee ? 'err' : '']" style="padding-right: 70px" aria-label="Proposal fee" inputmode="decimal" /><span class="suf">{{ symbol }}</span></div>
          </div>
          <div class="rw" style="grid-template-columns: minmax(0, 1fr)">
            <div class="fc"><span class="b t14">Constitution hash</span><span class="cur">The SHA-256 fingerprint of the new constitution text, as 64 hex characters. Every wallet signs the new version before its next vote or proposal.</span></div>
            <input v-model="constitutionHash" :class="['input', 'mono', problems.constitutionHash ? 'err' : '']" style="font-size: 13px" aria-label="Constitution hash" spellcheck="false" />
            <span v-if="problems.constitutionHash" class="hint err">{{ problems.constitutionHash }}</span>
          </div>
        </div>
      </div>

      <aside class="side">
        <div class="card w p20 fc g12 sticky">
          <h3 class="t16 b">Changes in this proposal</h3>
          <p v-if="configPlan.changes.length === 0" class="muted t13">Nothing changed yet. Edit a value to see it here.</p>
          <div v-for="change in configPlan.changes" :key="change.label" class="chg">
            <span class="b t14">{{ change.label }}</span>
            <div class="diff"><span class="o break">{{ change.from }}</span><AppIcon name="arrowRight" :size="12" class="muted" /><span class="nw break">{{ change.to }}</span></div>
          </div>
          <span v-if="isBlocked" class="hint err">Fix the voting time guardrail to continue.</span>
          <button v-if="configPlan.changes.length > 0" type="button" class="btn btn-sm" style="align-self: flex-start" @click="Object.keys(draft.config).forEach((key) => (draft.config[key as keyof ConfigDraft] = null as never))">Reset all</button>
        </div>
      </aside>
    </div>
  </div>
</template>
