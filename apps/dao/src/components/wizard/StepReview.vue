<script setup lang="ts">
import { useQuery } from "@tanstack/vue-query";
import { computed } from "vue";

import { useChainNow } from "../../composables/useClock";
import { useDaoState, useProposals, useRentCosts, useRpc, useTreasury, useVoter } from "../../composables/useDao";
import { useEligibility, useWizard } from "../../composables/useWizard";
import { useAppConfig } from "../../config";
import { walletSigner, walletState } from "../../lib/chain/wallet";
import { getTokenSymbol, getTransferAmount, getTreasuryHolding, SOL_TOKEN } from "../../lib/dao/actions";
import { NETWORK_FEE_LAMPORTS_PER_SIGNATURE } from "../../lib/dao/costs";
import { getProposalAddress, getSubmissionProgress, getSubmitSteps, newProposalSeed } from "../../lib/dao/flows";
import { formatAmount, formatDateTimeUtc, formatPeriod, formatProposalNumber, formatSol, shortenAddress } from "../../lib/format";
import AppIcon from "../AppIcon.vue";
import MarkdownContent from "../MarkdownContent.vue";

const emit = defineEmits<{ submit: []; saveDraft: []; deleteDraft: []; goToStep: [step: number] }>();

const config = useAppConfig();
const rpc = useRpc();
const now = useChainNow();
const { draft, configPlan, areDetailsValid, areActionsValid, buildActions } = useWizard();
const { data: dao } = useDaoState();
const { data: voter } = useVoter();
const { data: treasury } = useTreasury();
const { data: proposals } = useProposals();
const { data: rentCosts } = useRentCosts();
const { fee, deposit, isEligible } = useEligibility();
const symbol = config.governingToken.symbol;
const decimals = computed(() => dao.value?.governingMint.decimals ?? 0);

const TYPE_LABELS = { text: "Text", transfer: "Treasury transfer", config: "Config change" };
const nextNumber = computed(() => (proposals.value?.length ?? 0) + 1);
const governanceConfig = computed(() => dao.value?.governance.config);
const isValid = computed(() => areDetailsValid.value && areActionsValid.value && draft.value.type !== null);

const transfers = computed(() =>
  treasury.value
    ? draft.value.transfers.map((transfer) => {
        const holding = getTreasuryHolding(treasury.value!, transfer.token);
        const amount = getTransferAmount(transfer, treasury.value!);
        return {
          id: transfer.id,
          title: `Send ${amount !== null && holding ? formatAmount(amount, holding.decimals, holding.decimals) : transfer.amount} ${getTokenSymbol(config, transfer.token)}`,
          detail:
            transfer.token === SOL_TOKEN
              ? `From the treasury to ${shortenAddress(transfer.recipient.trim())}. Native SOL transfer.`
              : `From the treasury to ${shortenAddress(transfer.recipient.trim())}. Their token account is created if it does not exist yet.`,
        };
      })
    : [],
);
const actionCount = computed(() =>
  draft.value.type === "transfer"
    ? draft.value.transfers.length
    : draft.value.type === "config" && configPlan.value
      ? [configPlan.value.governanceConfig, configPlan.value.maxVoterWeight, configPlan.value.registrarConfig].filter((part) => part !== null).length
      : 0,
);

const schedule = computed(() => {
  if (!governanceConfig.value) return null;
  const votingEndsAt = now.value + BigInt(governanceConfig.value.votingBaseTime);
  return { votingEndsAt, holdUpEndsAt: votingEndsAt + BigInt(governanceConfig.value.minTransactionHoldUpTime) };
});
const thresholdWeight = computed(() => {
  const threshold = governanceConfig.value?.communityVoteThreshold;
  return dao.value && threshold?.__kind === "YesVotePercentage"
    ? (dao.value.configuredMaxVoterWeight * BigInt(threshold.fields[0]) + 99n) / 100n
    : null;
});

/** The wallet approvals a submission takes, worked out from the real instructions. */
const { data: approvals } = useQuery({
  queryKey: ["submit-plan", computed(() => draft.value.updatedAt), computed(() => walletState.address), isValid],
  queryFn: async () => {
    const signer = walletSigner.value;
    if (!dao.value || !voter.value || !signer) return null;
    const actions = await buildActions();
    const proposalSeed = await newProposalSeed();
    const steps = await getSubmitSteps({
      dao: dao.value,
      voter: voter.value,
      signer,
      proposalSeed,
      title: draft.value.title.trim(),
      // A placeholder of the length a stored link has, to measure the transactions.
      descriptionLink: `ipfs://${"x".repeat(59)}`,
      actions,
      progress: await getSubmissionProgress(rpc, dao.value, await getProposalAddress(dao.value, proposalSeed), 0),
    });
    return steps.map((step) => step.label);
  },
  enabled: computed(() => isValid.value && dao.value !== undefined && voter.value !== undefined && treasury.value !== undefined && walletSigner.value !== null),
});
const networkFees = computed(() => NETWORK_FEE_LAMPORTS_PER_SIGNATURE * BigInt(approvals.value?.length ?? 1));
const rent = computed(() => (rentCosts.value ? rentCosts.value.proposal + rentCosts.value.proposalAction * BigInt(actionCount.value) : null));
const canSubmit = computed(() => isValid.value && isEligible.value && approvals.value != null);
</script>

<template>
  <div>
    <div class="fc g4" style="margin-bottom: 20px"><h2 class="t24 b tight">Review</h2><p class="muted t14">This is what voters will see. Nothing is on-chain yet. Check each part, then submit.</p></div>
    <div class="main">
      <div class="content fc g16">
        <div class="card w fc">
          <div class="rv-h"><span class="b t14">Voter view</span><button type="button" class="edit" @click="emit('goToStep', 3)">Edit details</button></div>
          <div class="p20">
            <div class="pv"><div class="pv-in fc g12">
              <div class="f g8 wr ac"><span class="mono muted t13 b" title="The number it gets if no other proposal is created first">{{ formatProposalNumber(nextNumber) }}</span><span class="chip chip-draft">Draft</span><span v-if="draft.type" class="tag">{{ TYPE_LABELS[draft.type] }}</span></div>
              <h3 class="t24 b tight break">{{ draft.title || "Untitled" }}</h3>
              <p v-if="draft.summary" class="muted t14">{{ draft.summary }}</p>
              <p class="t14 lh muted">Proposed by <span class="addr">{{ walletState.address ? shortenAddress(walletState.address) : "your wallet" }}</span> (you)</p>
              <MarkdownContent v-if="draft.description.trim()" :source="draft.description" />
              <p v-else class="muted t13">No description.</p>
            </div></div>
          </div>
        </div>

        <div class="card w fc">
          <div class="rv-h"><span class="b t14">What will happen if this passes</span><button type="button" class="edit" @click="emit('goToStep', 4)">Edit transactions</button></div>
          <div class="p20">
            <template v-if="draft.type === 'transfer'">
              <div v-for="(transfer, index) in transfers" :key="transfer.id" class="ra"><span class="n">{{ index + 1 }}</span><div class="fc g4 fl1"><span class="b t14">{{ transfer.title }}</span><span class="muted t13">{{ transfer.detail }}</span></div></div>
            </template>
            <template v-else-if="draft.type === 'config' && configPlan">
              <div v-for="(change, index) in configPlan.changes" :key="change.label" class="ra"><span class="n">{{ index + 1 }}</span><div class="fc g4 fl1"><span class="b t14">{{ change.label }}</span><div class="diff"><span class="o break">{{ change.from }}</span><AppIcon name="arrowRight" :size="12" class="muted" /><span class="nw break">{{ change.to }}</span></div></div></div>
              <p class="note" style="margin-top: 12px">Stored as {{ actionCount }} {{ actionCount === 1 ? "transaction" : "transactions" }}. The changes apply to open proposals at once when executed.</p>
            </template>
            <template v-else>
              <p class="t14 lh">Nothing runs on-chain. {{ draft.offChainExecutor.trim() ? `Carried out by ${draft.offChainExecutor.trim()}.` : "" }}</p>
              <p v-if="draft.offChainOutcome.trim()" class="muted t14 lh" style="margin-top: 8px">{{ draft.offChainOutcome }}</p>
            </template>
          </div>
        </div>

        <div v-if="schedule && governanceConfig" class="card w fc">
          <div class="rv-h"><span class="b t14">Schedule</span><span class="muted t13">Based on submitting now</span></div>
          <div class="p20">
            <div class="sc"><span class="muted">Voting opens</span><span class="b">When your last wallet approval confirms, about {{ formatDateTimeUtc(now) }}</span></div>
            <div class="sc"><span class="muted">Voting ends</span><span class="b">{{ formatDateTimeUtc(schedule.votingEndsAt) }} ({{ formatPeriod(governanceConfig.votingBaseTime) }})</span></div>
            <div v-if="actionCount > 0" class="sc"><span class="muted">Hold-up</span><span class="b">{{ formatDateTimeUtc(schedule.holdUpEndsAt) }} ({{ formatPeriod(governanceConfig.minTransactionHoldUpTime) }}). Transactions can be executed after this.</span></div>
            <div v-if="thresholdWeight !== null" class="sc"><span class="muted">Needed to pass</span><span class="b">At least {{ formatAmount(thresholdWeight, decimals, 0) }} VP of Yes, and more Yes than No</span></div>
          </div>
        </div>

        <div class="alert al-warn"><AppIcon name="warning" /><div><b>You cannot edit this after you submit.</b> The title, description and transactions are locked from then on. You can only cancel the proposal, until voting ends. The proposal fee is not returned, also after a cancel.</div></div>
      </div>

      <aside class="side">
        <div class="card w p20 fc g16 sticky">
          <h3 class="t16 b">Cost and steps</h3>
          <div class="fc">
            <div class="kv"><span>Proposal fee (not refundable)</span><span class="b">{{ formatAmount(fee, decimals) }} {{ symbol }}</span></div>
            <div v-if="deposit > 0n" class="kv"><span>Deposit (refundable)</span><span class="b">{{ formatSol(deposit) }} SOL</span></div>
            <div class="kv"><span>Network fees</span><span class="b">about {{ formatSol(networkFees, 6) }} SOL</span></div>
            <div v-if="rent !== null" class="kv"><span>Rent for the proposal's accounts</span><span class="b">about {{ formatSol(rent, 4) }} SOL</span></div>
            <div v-if="voter" class="kv"><span>Your balances</span><span class="b">{{ formatAmount(voter.tokenBalance, decimals, 2) }} {{ symbol }}, {{ formatSol(voter.lamports, 3) }} SOL</span></div>
          </div>
          <div v-if="deposit > 0n" class="alert al-info t13"><AppIcon name="info" /><div>The deposit comes back once the vote is decided, or after a cancel or a veto.</div></div>
          <div v-if="approvals" class="fc g8">
            <span class="eyebrow">{{ approvals.length }} wallet {{ approvals.length === 1 ? "approval" : "approvals" }}</span>
            <ol class="t13 muted lh" style="margin: 0; padding-left: 18px"><li v-for="approval in approvals" :key="approval">{{ approval }}</li></ol>
          </div>
          <div v-if="!isEligible" class="alert al-err t13" role="alert"><AppIcon name="warning" /><div>{{ walletState.address ? "Your wallet cannot submit yet." : "Connect a wallet to submit." }} <button type="button" class="edit" @click="emit('goToStep', 1)">Check eligibility</button></div></div>
          <div v-else-if="!isValid" class="alert al-err t13" role="alert"><AppIcon name="warning" /><div>Some details or transactions are not complete. Go back and check them.</div></div>
          <div class="fc g8">
            <button type="button" class="btn btn-primary btn-lg btn-block" :disabled="!canSubmit" @click="emit('submit')">Submit proposal</button>
            <button type="button" class="btn btn-block" @click="emit('saveDraft')">Save as draft</button>
            <button type="button" class="btn btn-ghost btn-sm" @click="emit('deleteDraft')">Delete this draft</button>
          </div>
          <span class="note">Saved drafts stay in this browser. Only you can see them, and you can edit everything until you submit.</span>
        </div>
      </aside>
    </div>
  </div>
</template>
