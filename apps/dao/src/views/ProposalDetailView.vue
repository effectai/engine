<script setup lang="ts">
import { governance as governanceClient } from "@effectai/stake-voter";
import { useQuery } from "@tanstack/vue-query";
import { computed, ref } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";

import ActionCard, { type ActionState } from "../components/ActionCard.vue";
import AddressText from "../components/AddressText.vue";
import AppIcon from "../components/AppIcon.vue";
import BaseModal from "../components/BaseModal.vue";
import ConfirmModal from "../components/ConfirmModal.vue";
import LifecycleTimeline from "../components/LifecycleTimeline.vue";
import LoadError from "../components/LoadError.vue";
import LoadingRows from "../components/LoadingRows.vue";
import MarkdownContent from "../components/MarkdownContent.vue";
import ResultsBar from "../components/ResultsBar.vue";
import StageChip from "../components/StageChip.vue";
import VoteBadge from "../components/VoteBadge.vue";
import VotePanel from "../components/VotePanel.vue";
import { useActions } from "../composables/useActions";
import { useProposalDocument, useRpc } from "../composables/useDao";
import { useProposalViews } from "../composables/useProposalViews";
import { showToast } from "../composables/useToasts";
import { copyText } from "../composables/useUi";
import { useVotingPower } from "../composables/useVotingPower";
import { getExplorerUrl, useAppConfig } from "../config";
import { walletSigner, walletState } from "../lib/chain/wallet";
import { summarizeAction } from "../lib/dao/actions";
import { isWebUrl, resolveContentUrl } from "../lib/dao/document";
import { findDraftOfProposal } from "../lib/dao/drafts";
import {
  findProposalDeposit,
  getCancelSteps,
  getCompleteSteps,
  getExecuteSteps,
  getFinalizeSteps,
  getFlagErrorSteps,
  getRefundDepositSteps,
  getVetoSteps,
} from "../lib/dao/flows";
import { fetchExecutionSignature, PROPOSAL_TYPE_LABELS, type ProposalAction } from "../lib/dao/proposals";
import { OPEN_VOTE_STAGES, PASSED_STAGES, SETTLED_STAGES } from "../lib/dao/view";
import {
  formatAmount,
  formatCount,
  formatVoterCount,
  formatDateTimeUtc,
  formatDuration,
  formatPercent,
  formatPeriod,
  formatProposalNumber,
  formatSol,
  formatTimeAgo,
  getAddressInitials,
  getAvatarColorIndex,
  shortenAddress,
} from "../lib/format";

const VOTERS_SHOWN_AT_FIRST = 10;

const config = useAppConfig();
const route = useRoute();
const router = useRouter();
const rpc = useRpc();
const { run } = useActions();
const { views, dao, now, isLoading, error, refetch } = useProposalViews();
const { voter } = useVotingPower();

const view = computed(() => views.value.find((entry) => entry.record.address === route.params.address) ?? null);
const record = computed(() => view.value?.record ?? null);
const decimals = computed(() => dao.value?.governingMint.decimals ?? 0);
const symbol = config.governingToken.symbol;
const label = computed(() => (record.value ? formatProposalNumber(record.value.number) : ""));
const power = (weight: bigint) => formatAmount(weight, decimals.value, 0);

const { data: document, isLoading: isDocumentLoading, error: documentError } = useProposalDocument(
  () => record.value?.account.descriptionLink ?? null,
);
const descriptionUrl = computed(() =>
  record.value ? resolveContentUrl(record.value.account.descriptionLink, config) : null,
);
const discussionUrl = computed(() =>
  document.value && isWebUrl(document.value.discussionUrl) ? document.value.discussionUrl : config.links.discord,
);

/*
 * Results
 */
const stage = computed(() => view.value?.stage ?? "draft");
const hasResults = computed(() => stage.value !== "draft" && !(stage.value === "cancelled" && view.value?.times.votingStartedAt === null));
const hasPassed = computed(() => PASSED_STAGES.includes(stage.value));
const share = (weight: bigint) => {
  const maxVoterWeight = view.value?.tally.maxVoterWeight ?? 0n;
  return maxVoterWeight === 0n ? "0%" : formatPercent(Number(weight) / Number(maxVoterWeight));
};
const moreYesNeeded = computed(() => {
  const tally = view.value?.tally;
  return tally && tally.thresholdWeight !== null && tally.yesWeight < tally.thresholdWeight
    ? tally.thresholdWeight - tally.yesWeight
    : 0n;
});

/*
 * Actions
 */
const isSettled = computed(() => SETTLED_STAGES.includes(stage.value));
const actionSummaries = computed(() =>
  record.value && dao.value
    ? record.value.actions.map((action) => summarizeAction(action, dao.value!, config, isSettled.value || action.executedAt !== null))
    : [],
);
const executableAtOf = (action: ProposalAction) => {
  const completedAt = view.value?.times.votingCompletedAt ?? null;
  return completedAt === null ? null : completedAt + BigInt(action.holdUpTime);
};
const actionState = (action: ProposalAction): ActionState => {
  if (action.executedAt !== null) return "executed";
  if (stage.value === "draft") return "draft";
  if (["voting", "awaitingFinalize"].includes(stage.value)) return "pending";
  if (!hasPassed.value) return "void";
  const executableAt = executableAtOf(action);
  if (executableAt === null || now.value <= executableAt) return "holdUp";
  return action.status === governanceClient.TransactionExecutionStatus.Error ? "failed" : "ready";
};
const actionsNote = computed(() => {
  if (stage.value === "draft") return "Stored on-chain. They cannot be edited here";
  if (["defeated", "vetoed", "cancelled"].includes(stage.value)) return "These will not execute";
  return "Transactions can be executed in any order";
});
const { data: executionSignatures } = useQuery({
  queryKey: ["dao", "execution-signatures", computed(() => record.value?.address), computed(() => view.value?.actionCounts.executed)],
  queryFn: async () => {
    const actions = record.value?.actions ?? [];
    const signatures = await Promise.all(actions.map((action) => fetchExecutionSignature(rpc, action)));
    return Object.fromEntries(actions.map((action, index) => [action.address, signatures[index]]));
  },
  enabled: computed(() => (view.value?.actionCounts.executed ?? 0) > 0),
});
const openProposalsAffected = computed(() =>
  record.value?.type === "config" && !isSettled.value
    ? views.value.filter((entry) => OPEN_VOTE_STAGES.includes(entry.stage) && entry.record.address !== record.value?.address)
    : [],
);

/*
 * Voters
 */
const voterSearch = ref("");
const showAllVoters = ref(false);
const sortedVotes = computed(() =>
  [...(record.value?.votes ?? [])]
    .filter((vote) => vote.voter.toLowerCase().includes(voterSearch.value.trim().toLowerCase()))
    .sort((left, right) => {
      // Council vetoes weigh one token each, so they are listed first.
      if ((left.choice === "veto") !== (right.choice === "veto")) return left.choice === "veto" ? -1 : 1;
      return left.weight < right.weight ? 1 : left.weight > right.weight ? -1 : 0;
    }),
);
const shownVotes = computed(() => (showAllVoters.value ? sortedVotes.value : sortedVotes.value.slice(0, VOTERS_SHOWN_AT_FIRST)));

/*
 * Controls
 */
const isAuthor = computed(() => view.value?.isMine ?? false);
const localDraft = computed(() => (record.value ? findDraftOfProposal(record.value.address) : null));
const isCouncilMember = computed(() => (voter.value?.councilWeight ?? 0n) > 0n);
const myVeto = computed(() => record.value?.votes.find((vote) => vote.choice === "veto" && vote.voter === walletState.address) ?? null);
const canVeto = computed(() => isCouncilMember.value && OPEN_VOTE_STAGES.includes(stage.value) && !myVeto.value && view.value?.veto.thresholdWeight !== null);
const confirming = ref<"cancel" | "veto" | null>(null);
const isReading = ref(false);

const { data: deposit } = useQuery({
  queryKey: ["dao", "deposit", computed(() => record.value?.address)],
  queryFn: () => {
    if (!dao.value || !record.value?.author) return null;
    return findProposalDeposit(rpc, dao.value, record.value.address, record.value.author);
  },
  enabled: computed(() => dao.value !== undefined && record.value?.author != null),
});
const canReclaimDeposit = computed(() => !["draft", "voting", "awaitingFinalize"].includes(stage.value));

const requireSigner = () => walletSigner.value;
const finalize = () => {
  if (!dao.value || !record.value) return;
  void run({
    title: "Recording the result",
    subtitle: `Finalize ${label.value}`,
    steps: getFinalizeSteps(dao.value, record.value),
    doneTitle: "Result recorded",
    doneMessage: `The result of ${label.value} is now on-chain.`,
  });
};
const execute = (action: ProposalAction, title: string) => {
  const signer = requireSigner();
  if (!dao.value || !record.value) return;
  void run({
    title: "Execute transaction",
    subtitle: `${title} for ${label.value}`,
    steps: signer ? getExecuteSteps({ rpc, dao: dao.value, signer, proposal: record.value, action }) : [],
    doneTitle: "Transaction executed",
    doneMessage: `${title}. Transaction ${action.index + 1} of ${label.value} has run.`,
  });
};
const flag = (action: ProposalAction) => {
  const signer = requireSigner();
  if (!dao.value || !record.value) return;
  void run({
    title: "Flag transaction as failed",
    subtitle: `Transaction ${action.index + 1} of ${label.value}`,
    steps: signer ? getFlagErrorSteps(dao.value, signer, record.value, action) : [],
    doneTitle: "Transaction flagged",
    doneMessage: "The proposal now shows an execution error. The transaction can still be tried again.",
  });
};
const complete = () => {
  const signer = requireSigner();
  if (!dao.value || !record.value) return;
  void run({
    title: "Mark as completed",
    subtitle: label.value,
    steps: signer ? getCompleteSteps(dao.value, signer, record.value) : [],
    doneTitle: "Marked as completed",
    doneMessage: `${label.value} is completed.`,
  });
};
const reclaim = () => {
  if (!dao.value || !record.value?.author || !deposit.value) return;
  void run({
    title: "Reclaim the deposit",
    subtitle: `${formatSol(deposit.value.lamports)} SOL for ${label.value}`,
    steps: getRefundDepositSteps(dao.value, record.value, record.value.author),
    doneTitle: "Deposit returned",
    doneMessage: `${formatSol(deposit.value.lamports)} SOL went back to ${shortenAddress(record.value.author)}.`,
  });
};
const confirmAction = async () => {
  const signer = requireSigner();
  const action = confirming.value;
  confirming.value = null;
  if (!dao.value || !record.value || !action) return;
  if (action === "cancel") {
    await run({
      title: "Cancel the proposal",
      subtitle: label.value,
      steps: signer ? getCancelSteps(dao.value, signer, record.value.address) : [],
      doneTitle: "Proposal cancelled",
      doneMessage: `${label.value} is cancelled. Its text stays visible.`,
    });
  } else if (action === "veto") {
    await run({
      title: "Cast a council veto",
      subtitle: label.value,
      steps: signer ? getVetoSteps({ dao: dao.value, signer, proposal: record.value }) : [],
      doneTitle: "Veto recorded",
      doneMessage: `Your veto on ${label.value} is counted.`,
    });
  }
};
const share_ = async () => {
  if (await copyText(location.href)) showToast("success", "Link copied");
};
</script>

<template>
  <div class="wrap" style="padding-top: 20px; padding-bottom: 48px">
    <LoadError v-if="error" title="The proposal could not be loaded" @retry="refetch()" />
    <LoadingRows v-else-if="isLoading || !dao" />
    <div v-else-if="!view || !record" class="sys">
      <span class="ib"><AppIcon name="file" :size="24" /></span>
      <h2 class="t20 b">Proposal not found</h2>
      <p class="muted t14 lh" style="max-width: 360px">There is no proposal with this address on this network. If you expected one, check that the app is set to the right network.</p>
      <RouterLink class="btn btn-primary" to="/proposals">Browse proposals</RouterLink>
    </div>

    <template v-else>
      <nav aria-label="Breadcrumb" class="f ac g6 t13 muted">
        <RouterLink to="/proposals" class="plain">Proposals</RouterLink><AppIcon name="chevronRight" :size="12" /><span class="mono">{{ label }}</span>
      </nav>

      <div class="f jb as wr g16" style="margin: 16px 0 20px">
        <div class="fc g12 fl1" style="min-width: min(320px, 100%)">
          <div class="f ac g8 wr">
            <span class="mono muted t14">{{ label }}</span>
            <span :class="['tag', record.type === 'other' ? 'tag-warn' : '']">{{ PROPOSAL_TYPE_LABELS[record.type] }}</span>
            <span v-if="stage === 'holdUp' || stage === 'readyToExecute'" class="chip chip-succeeded"><AppIcon name="checkCircle" :size="12" />Succeeded</span>
            <StageChip :chip="view.chip" />
          </div>
          <h1 class="t32 bb tight break">{{ record.account.name }}</h1>
          <p v-if="document?.summary" class="muted t16">{{ document.summary }}</p>
          <div class="f ac g16 wr t13 muted">
            <span v-if="record.author" class="f ac g8">
              <span :class="['av', `av${getAvatarColorIndex(record.author)}`]">{{ getAddressInitials(record.author) }}</span>
              <AddressText :value="record.author" link style="color: var(--fg)" />
              <span v-if="isAuthor" class="tag" style="height: 18px; font-size: 11px">You, author</span>
            </span>
            <span :title="formatDateTimeUtc(view.times.createdAt)">Created {{ formatTimeAgo(view.times.createdAt, now) }}</span>
          </div>
        </div>
        <div class="f g8">
          <button type="button" class="btn" @click="share_"><AppIcon name="share" />Share link</button>
          <a class="btn btn-icon" style="width: 36px; height: 36px" aria-label="Open on explorer" :href="getExplorerUrl(config, 'address', record.address)" target="_blank" rel="noopener noreferrer"><AppIcon name="external" /></a>
        </div>
      </div>

      <section class="card w p24" style="margin-bottom: 24px" aria-label="Lifecycle">
        <div class="f jb ac wr g8" style="margin-bottom: 20px">
          <h2 class="t16 b">Lifecycle</h2>
          <span class="t14 b f ac g6"><AppIcon name="clock" :size="14" />{{ view.timeLabel }} {{ view.timeValue }}</span>
        </div>
        <LifecycleTimeline :view="view" :dao="dao" :now="now" />
      </section>

      <div class="main">
        <div class="content fc g24">
          <section class="card w p24 fc g16" aria-label="Results">
            <div class="sh" style="margin: 0"><h2 class="t18 b">Results</h2><span class="note">Yes must reach the threshold and beat No. A tie is defeated</span></div>
            <div v-if="stage === 'draft'" class="alert al-neutral"><AppIcon name="info" /><div>Voting has not started. This draft is on-chain and anyone can read it. Only its author can submit or cancel it.</div></div>
            <div v-else-if="!hasResults" class="alert al-neutral"><AppIcon name="ban" /><div>Cancelled by the author before voting started. No votes were cast.</div></div>
            <div v-else-if="stage === 'cancelled'" class="alert al-neutral"><AppIcon name="ban" /><div>Cancelled by the author while voting was open. Nothing will execute.</div></div>
            <div v-else-if="stage === 'awaitingFinalize'" class="alert al-info"><AppIcon name="info" /><div><b>Voting time has ended.</b> The result is not recorded yet. Anyone can finalize it.</div></div>
            <div v-else-if="hasPassed" class="alert al-ok"><AppIcon name="checkCircle" /><div><b>Succeeded.</b> Yes {{ power(view.tally.yesWeight) }} VP reached the threshold of {{ power(view.tally.thresholdWeight ?? 0n) }} VP and is greater than No {{ power(view.tally.noWeight) }} VP.</div></div>
            <div v-else-if="stage === 'defeated'" class="alert al-err"><AppIcon name="xCircle" /><div><b>Defeated.</b> {{ view.tally.isThresholdMet ? `No ${power(view.tally.noWeight)} VP is not smaller than Yes ${power(view.tally.yesWeight)} VP.` : `Yes ${power(view.tally.yesWeight)} VP did not reach the threshold of ${power(view.tally.thresholdWeight ?? 0n)} VP.` }} Nothing will execute.</div></div>
            <div v-else-if="stage === 'vetoed'" class="alert al-err"><AppIcon name="shieldOff" /><div><b>Vetoed by the council.</b> {{ record.voteCounts.veto }} council {{ record.voteCounts.veto === 1 ? "member" : "members" }} vetoed this proposal. Nothing will execute.</div></div>

            <template v-if="hasResults">
              <div class="ga" style="grid-template-columns: repeat(2, minmax(0, 1fr))">
                <div class="fc g4">
                  <span class="lg-yes t14"><AppIcon name="check" />Yes</span>
                  <span class="stat-n">{{ power(view.tally.yesWeight) }} <span class="t13 muted m5">VP</span></span>
                  <span class="muted t13">{{ share(view.tally.yesWeight) }} of max voter weight, {{ formatVoterCount(record.voteCounts.yes) }}</span>
                </div>
                <div class="fc g4 r ae">
                  <span class="lg-no t14"><AppIcon name="x" />No</span>
                  <span class="stat-n">{{ power(view.tally.noWeight) }} <span class="t13 muted m5">VP</span></span>
                  <span class="muted t13">{{ share(view.tally.noWeight) }} of max voter weight, {{ formatVoterCount(record.voteCounts.no) }}</span>
                </div>
              </div>
              <div style="padding-top: 8px">
                <ResultsBar :tally="view.tally" :decimals="decimals" large />
                <div v-if="view.tally.thresholdWeight !== null" class="bar-legend" style="margin-top: 10px"><span>0</span><span style="margin-left: auto; margin-right: calc(25% - 40px)" class="b">Threshold {{ power(view.tally.thresholdWeight) }} VP</span></div>
              </div>
              <div class="f jb ac wr g8">
                <span v-if="view.tally.isThresholdMet" class="t14 b f ac g6" style="color: var(--green-d)"><AppIcon name="check" />Threshold reached</span>
                <span v-else class="t14 b">Needs {{ power(moreYesNeeded) }} VP more Yes to pass</span>
                <span class="muted t13">Max voter weight {{ power(view.tally.maxVoterWeight) }} VP. Threshold is {{ view.tally.thresholdPercent }}% of it.</span>
              </div>
              <div v-if="view.veto.thresholdWeight !== null && (view.veto.vetoWeight > 0n || isCouncilMember)" class="kv t13" style="border-top: 1px solid var(--border); border-bottom: 0">
                <span>Council vetoes</span><span class="b">{{ view.veto.vetoWeight }} of {{ view.veto.thresholdWeight }} needed to veto</span>
              </div>
            </template>
          </section>

          <section class="card w p24" aria-label="Description">
            <div class="sh">
              <h2 class="t18 b">Description</h2>
              <div class="f ac g16">
                <button v-if="document?.description.trim()" type="button" class="btn btn-sm" @click="isReading = true"><AppIcon name="maximize" :size="14" />Full screen</button>
                <a v-if="descriptionUrl" class="lnk t13 f ac g4" :href="descriptionUrl" target="_blank" rel="noopener noreferrer">Raw text<AppIcon name="external" :size="12" /></a>
              </div>
            </div>
            <div v-if="isDocumentLoading" class="fc g8" aria-busy="true"><div class="sk" style="width: 40%; height: 18px"></div><div class="sk"></div><div class="sk" style="width: 80%"></div></div>
            <div v-else-if="documentError || !document" class="alert al-neutral"><AppIcon name="info" /><div class="break"><b>The description could not be loaded.</b> It is stored at {{ record.account.descriptionLink || "no link" }}.</div></div>
            <template v-else>
              <MarkdownContent v-if="document.description.trim()" :source="document.description" />
              <p v-else class="muted t14">The author wrote no description.</p>
              <div v-if="document.offChain && (document.offChain.executor || document.offChain.outcome)" class="card p16 fc g8" style="margin-top: 16px">
                <span class="eyebrow">Carried out off-chain</span>
                <div v-if="document.offChain.executor" class="kv t14"><span>Who carries it out</span><span class="b">{{ document.offChain.executor }}</span></div>
                <p v-if="document.offChain.outcome" class="t14 lh">{{ document.offChain.outcome }}</p>
              </div>
            </template>
            <div class="f ac g8 note break" style="margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--border)"><AppIcon name="link" :size="14" />Stored off-chain at <span class="addr">{{ record.account.descriptionLink }}</span></div>
          </section>

          <section aria-label="Transactions">
            <div class="sh"><h2 class="t18 b">Transactions <span class="cnt" style="margin-left: 6px">{{ record.actions.length }}</span></h2><span class="note">{{ actionsNote }}</span></div>
            <div v-if="openProposalsAffected.length > 0" class="alert al-warn" style="margin-bottom: 12px"><AppIcon name="warning" /><div><b>A config change applies to open proposals at once.</b> If this executes while they are open, it also changes the rules for {{ openProposalsAffected.map((entry) => formatProposalNumber(entry.record.number)).join(", ") }}.</div></div>
            <div v-if="record.actions.length === 0" class="card w p24 fc ac g8 ctr">
              <span class="act-ic"><AppIcon name="file" :size="18" /></span>
              <div class="b">No on-chain transactions</div>
              <div class="muted t13" style="max-width: 420px">Nothing executes on Solana if this passes. The outcome is carried out off-chain.</div>
            </div>
            <div v-else class="fc g12">
              <ActionCard v-for="(action, index) in record.actions" :key="action.address" :action="action" :summary="actionSummaries[index]" :state="actionState(action)" :total="record.actions.length" :executable-at="executableAtOf(action)" :now="now" :signature="executionSignatures?.[action.address] ?? null" :can-flag="isAuthor" @execute="execute(action, actionSummaries[index].title)" @flag="flag(action)" />
            </div>
          </section>

          <section class="card w" aria-label="Voters" style="overflow: hidden">
            <div class="p20 f jb ac wr g12">
              <h2 class="t18 b">Voters <span class="cnt" style="margin-left: 6px">{{ formatCount(record.votes.length) }}</span></h2>
              <div class="inp-wrap" style="width: 220px"><input v-model="voterSearch" class="input" style="height: 34px; padding-left: 34px" placeholder="Search wallet" aria-label="Search voters" /><AppIcon name="search" class="muted" style="position: absolute; left: 10px" /></div>
            </div>
            <template v-if="sortedVotes.length > 0">
              <div class="vh"><span>Wallet</span><span>Vote</span><span>Voting power</span></div>
              <div v-for="vote in shownVotes" :key="vote.voter + vote.choice" class="vrow">
                <span class="f ac g8"><span :class="['av', `av${getAvatarColorIndex(vote.voter)}`]">{{ getAddressInitials(vote.voter) }}</span><AddressText :value="vote.voter" link /><span v-if="vote.voter === walletState.address" class="muted t12">(you)</span></span>
                <span><VoteBadge :choice="vote.choice" /></span>
                <span class="b">{{ vote.choice === "veto" ? `${vote.weight} council` : power(vote.weight) }} <span v-if="vote.choice !== 'veto'" class="muted m5 t12">VP</span></span>
              </div>
              <div v-if="sortedVotes.length > VOTERS_SHOWN_AT_FIRST && !showAllVoters" class="p16 ctr" style="border-top: 1px solid var(--border)"><button type="button" class="btn btn-sm" @click="showAllVoters = true">Show all {{ formatCount(sortedVotes.length) }} voters</button></div>
            </template>
            <div v-else class="ctr fc ac g8" style="padding: 40px 20px; border-top: 1px solid var(--border)">
              <AppIcon name="users" :size="24" class="muted" />
              <div class="b">{{ record.votes.length === 0 ? "No votes yet" : "No voter matches" }}</div>
              <div class="muted t13">{{ record.votes.length === 0 ? "Voters appear here once voting opens." : "Try another address." }}</div>
            </div>
          </section>

          <section aria-label="Discussion" class="fc g16">
            <h2 class="t18 b">Discussion</h2>
            <a class="card w p20 f ac g16 wr plain" :href="discussionUrl" target="_blank" rel="noopener noreferrer">
              <span class="act-ic lime-bg"><AppIcon name="message" :size="20" /></span>
              <span class="fl1 fc" style="min-width: 180px"><span class="b t16">Join the discussion</span><span class="muted t13 break">{{ document && isWebUrl(document.discussionUrl) ? "Link set by the author." : "No link was set for this proposal. This opens the Effect Discord." }}</span></span>
              <span class="btn">Open<AppIcon name="external" :size="14" /></span>
            </a>
          </section>
        </div>

        <aside class="side fc g16">
          <VotePanel :view="view" :dao="dao" />

          <div v-if="canVeto || myVeto" class="card w p24 fc g12">
            <h2 class="t16 b f ac g8"><AppIcon name="shieldOff" />Council veto</h2>
            <p class="muted t14">You hold a council seat. {{ view.veto.vetoWeight }} of {{ view.veto.thresholdWeight }} vetoes needed are cast. A veto only works while voting runs.</p>
            <span v-if="myVeto" class="chip chip-vetoed" style="align-self: flex-start">You vetoed</span>
            <button v-else type="button" class="btn btn-danger btn-block" @click="confirming = 'veto'">Veto this proposal</button>
          </div>

          <div v-if="stage === 'draft'" class="card w p24 fc g12">
            <h2 class="t16 b">{{ isAuthor ? "Submission not finished" : "Draft" }}</h2>
            <template v-if="isAuthor">
              <p class="muted t14">This proposal was created but not signed off. Its title and description are on-chain and can no longer change. You can finish submitting it or cancel it.</p>
              <button v-if="localDraft" type="button" class="btn btn-primary btn-block btn-lg" @click="router.push(`/proposals/new?draft=${localDraft.id}`)"><AppIcon name="arrowRight" />Continue submitting</button>
              <p v-else class="note">The draft it came from is not in this browser. Open the app where you started it to continue, or cancel it here.</p>
              <button type="button" class="btn btn-block" @click="confirming = 'cancel'">Cancel proposal</button>
            </template>
            <p v-else class="muted t14">Drafts are public on-chain. Only the author can submit or cancel this one.</p>
          </div>
          <div v-else-if="stage === 'voting'" class="card w p24 fc g12">
            <h2 class="t16 b f ac g8"><AppIcon name="lock" />Locked for voting</h2>
            <p class="muted t14">The text and transactions can no longer be edited. The author can still cancel until voting ends.</p>
            <button type="button" class="btn btn-block dis" disabled>Finalize result</button>
            <p class="note">Available after voting ends, {{ view.times.votingEndsAt ? formatDateTimeUtc(view.times.votingEndsAt) : "" }}. Anyone can press it.</p>
            <button v-if="isAuthor" type="button" class="btn btn-block" @click="confirming = 'cancel'">Cancel proposal</button>
          </div>
          <div v-else-if="stage === 'awaitingFinalize'" class="card w p24 fc g16">
            <h2 class="t16 b">Record the result</h2>
            <p class="muted t14">Voting is over. Anyone can record the result on-chain. The hold-up of a passed proposal counts from the end of voting, not from this moment.</p>
            <button type="button" class="btn btn-primary btn-block btn-lg" @click="finalize"><AppIcon name="check" />Finalize result</button>
            <p class="note">No voting power needed.</p>
          </div>
          <div v-else-if="stage === 'holdUp'" class="card w p24 fc g12">
            <h2 class="t16 b">Hold-up</h2>
            <div class="t32 b tight f ac g8"><AppIcon name="hourglass" :size="24" />{{ view.executableAt ? formatDuration(view.executableAt - now) : "" }}</div>
            <p class="muted t14">A waiting period before execution. A passed proposal cannot be stopped during it.</p>
            <span v-if="view.executableAt" class="note">Earliest execution {{ formatDateTimeUtc(view.executableAt) }}</span>
          </div>
          <div v-else-if="['readyToExecute', 'executing', 'executionError'].includes(stage)" class="card w p24 fc g12">
            <h2 class="t16 b">Execution</h2>
            <p class="muted t14">{{ view.actionCounts.executed }} of {{ view.actionCounts.total }} transactions executed.{{ stage === "executionError" ? " A transaction is flagged as failed. It can be retried from its card." : "" }}</p>
            <p class="note">Anyone can execute. No voting power needed. Each transaction needs its own wallet approval.</p>
          </div>
          <div v-else-if="stage === 'succeeded'" class="card w p24 fc g12">
            <h2 class="t16 b">Passed</h2>
            <p class="muted t14">This proposal has no on-chain transactions. It stays Succeeded until its author marks it as completed.</p>
            <button v-if="isAuthor" type="button" class="btn btn-primary btn-block" @click="complete"><AppIcon name="doubleCheck" />Mark as completed</button>
          </div>
          <div v-else-if="stage === 'completed'" class="card w p24 fc g12"><h2 class="t16 b">All done</h2><p class="muted t14">{{ view.actionCounts.total > 0 ? `All ${view.actionCounts.total} transactions executed. The proposal is complete.` : "The author marked this proposal as completed." }}</p></div>
          <div v-else class="card w p24 fc g12"><h2 class="t16 b">Closed</h2><p class="muted t14">{{ stage === "cancelled" ? "The author cancelled this proposal. Its text stays visible." : stage === "vetoed" ? "The council vetoed this proposal. No transactions will run." : "The proposal was defeated. No transactions will run." }} The proposal fee is not returned.</p></div>

          <div v-if="deposit" class="card w p24 fc g12">
            <h2 class="t16 b">Proposal deposit</h2>
            <div class="f ac jb">
              <span class="t24 b tight">{{ formatSol(deposit.lamports) }} <span class="t14 muted m5">SOL</span></span>
              <span v-if="canReclaimDeposit" class="chip chip-succeeded">Ready to reclaim</span>
              <span v-else class="chip chip-holdup"><AppIcon name="lock" :size="12" />Held</span>
            </div>
            <button v-if="canReclaimDeposit" type="button" class="btn btn-dark btn-block" @click="reclaim">Reclaim {{ formatSol(deposit.lamports) }} SOL</button>
            <p class="muted t13">{{ canReclaimDeposit ? "Anyone can press this. It always goes back to the wallet that paid." : "Returned to the author once the vote is decided, or after a cancel or a veto." }}</p>
          </div>

          <div class="card p20 fc g8">
            <span class="eyebrow">Proposal details</span>
            <div class="kv t13"><span>Proposal address</span><AddressText :value="record.address" copy link /></div>
            <div class="kv t13"><span>Governance</span><AddressText :value="dao.governanceAddress" link /></div>
            <div class="kv t13"><span>Voting time</span><span class="b">{{ formatPeriod(dao.governance.config.votingBaseTime) }}</span></div>
            <div class="kv t13"><span>Hold-up</span><span class="b">{{ formatPeriod(dao.governance.config.minTransactionHoldUpTime) }} minimum</span></div>
            <div class="kv t13"><span>Proposal fee paid</span><span class="b">Not refundable</span></div>
          </div>
        </aside>
      </div>

      <BaseModal v-if="isReading && document" :label="`${label} ${record.account.name}`" full @close="isReading = false">
        <div class="reader-h">
          <div class="f ac g8" style="min-width: 0"><span class="mono muted t14">{{ label }}</span><span class="b t14" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap">{{ record.account.name }}</span></div>
          <button type="button" class="btn btn-sm" @click="isReading = false"><AppIcon name="x" :size="14" />Close</button>
        </div>
        <article class="reader-b fc g16">
          <h1 class="t32 bb tight break">{{ record.account.name }}</h1>
          <p v-if="document.summary" class="muted t16">{{ document.summary }}</p>
          <MarkdownContent :source="document.description" />
        </article>
      </BaseModal>

      <ConfirmModal v-if="confirming === 'cancel'" title="Cancel this proposal?" :subtitle="`${label} ${record.account.name}`" confirm-label="Cancel proposal" danger @close="confirming = null" @confirm="confirmAction">
        <div class="alert al-warn"><AppIcon name="warning" /><div><b>This cannot be undone.</b> Voting stops and nothing will execute. The proposal fee of {{ formatAmount(dao.registrar.config.proposalFeeAmount, decimals) }} {{ symbol }} is not returned.</div></div>
      </ConfirmModal>
      <ConfirmModal v-if="confirming === 'veto'" title="Veto this proposal?" :subtitle="`${label} ${record.account.name}`" confirm-label="Cast veto" danger @close="confirming = null" @confirm="confirmAction">
        <div class="alert al-warn"><AppIcon name="shieldOff" /><div><b>A veto ends the proposal once enough council members cast one.</b> {{ view.veto.vetoWeight }} of {{ view.veto.thresholdWeight }} needed are cast. A vetoed proposal is final and nothing executes.</div></div>
        <p class="note">A veto is a Solana transaction signed by your wallet and is public.</p>
      </ConfirmModal>
    </template>
  </div>
</template>
