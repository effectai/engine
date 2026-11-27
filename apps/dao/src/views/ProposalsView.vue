<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { RouterLink } from "vue-router";

import AppIcon from "../components/AppIcon.vue";
import EmptyState from "../components/EmptyState.vue";
import LoadError from "../components/LoadError.vue";
import LoadingRows from "../components/LoadingRows.vue";
import ProposalCard from "../components/ProposalCard.vue";
import ProposalRow from "../components/ProposalRow.vue";
import { useProposalViews } from "../composables/useProposalViews";
import { openConnectModal, useIsMobile } from "../composables/useUi";
import { walletState } from "../lib/chain/wallet";
import { draftStore, type ProposalDraft } from "../lib/dao/drafts";
import { PROPOSAL_TYPE_LABELS, type ProposalType } from "../lib/dao/proposals";
import { STAGE_GROUPS, type ProposalView, type StageGroup } from "../lib/dao/view";
import { formatProposalNumber, formatShortDateUtc } from "../lib/format";

const PAGE_SIZE = 9;

type TabKey = "all" | StageGroup;
type VoterFilter = "all" | "mine" | "voted" | "notVoted";
type SortKey = "newest" | "oldest" | "endingSoon" | "mostYes";

const TABS: { key: TabKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "drafts", label: "Drafts" },
  { key: "succeeded", label: "Succeeded" },
  { key: "ready", label: "Ready" },
  { key: "completed", label: "Completed" },
  { key: "defeated", label: "Defeated" },
  { key: "cancelled", label: "Cancelled" },
  { key: "executionError", label: "Execution error" },
];
const VOTER_FILTERS: { key: VoterFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "mine", label: "Created by me" },
  { key: "voted", label: "Voted by me" },
  { key: "notVoted", label: "Not voted by me" },
];
const SORTS: { key: SortKey; label: string }[] = [
  { key: "newest", label: "Newest" },
  { key: "oldest", label: "Oldest" },
  { key: "endingSoon", label: "Ending soon" },
  { key: "mostYes", label: "Most Yes" },
];
const EMPTY_TABS: Partial<Record<TabKey, { icon: string; title: string; message: string }>> = {
  drafts: {
    icon: "pencil",
    title: "No drafts yet",
    message: "Drafts stay in this browser, fully editable, until you submit them for voting.",
  },
  executionError: {
    icon: "checkCircle",
    title: "No execution errors",
    message: "No transaction is flagged as failed. A proposal shows up here when its author flags a transaction that keeps failing.",
  },
};

const isMobile = useIsMobile();
const { views, dao, isLoading, error, refetch } = useProposalViews();

const tab = ref<TabKey>("all");
const search = ref("");
const typeFilter = ref<ProposalType | "all">("all");
const voterFilter = ref<VoterFilter>("all");
const sort = ref<SortKey>("newest");
const page = ref(0);

const localDrafts = computed(() => draftStore.drafts.filter((draft) => draft.submission === null));
const inTab = (view: ProposalView, key: TabKey) =>
  key === "all" || (STAGE_GROUPS[key] as string[]).includes(view.stage);
const tabCount = (key: TabKey) =>
  views.value.filter((view) => inTab(view, key)).length +
  (key === "all" || key === "drafts" ? localDrafts.value.length : 0);

const matchesSearch = (title: string, author: string | null) => {
  const query = search.value.trim().toLowerCase();
  return query === "" || title.toLowerCase().includes(query) || (author ?? "").toLowerCase().includes(query);
};
const hasActiveFilter = computed(
  () => search.value.trim() !== "" || typeFilter.value !== "all" || voterFilter.value !== "all",
);

const filtered = computed(() => {
  const matching = views.value.filter(
    (view) =>
      inTab(view, tab.value) &&
      matchesSearch(
        `${view.record.account.name} ${formatProposalNumber(view.record.number)}`,
        view.record.author,
      ) &&
      (typeFilter.value === "all" || view.record.type === typeFilter.value) &&
      (voterFilter.value === "all" ||
        (voterFilter.value === "mine" && view.isMine) ||
        (voterFilter.value === "voted" && view.myVote !== null) ||
        (voterFilter.value === "notVoted" && view.myVote === null && view.stage !== "draft")),
  );
  const endOf = (view: ProposalView) =>
    view.stage === "voting" ? Number(view.times.votingEndsAt) : Number.MAX_SAFE_INTEGER;
  const sorters: Record<SortKey, (left: ProposalView, right: ProposalView) => number> = {
    newest: (left, right) => right.record.number - left.record.number,
    oldest: (left, right) => left.record.number - right.record.number,
    endingSoon: (left, right) => endOf(left) - endOf(right),
    mostYes: (left, right) => Number(right.tally.yesWeight - left.tally.yesWeight),
  };
  return [...matching].sort(sorters[sort.value]);
});
const shownDrafts = computed((): ProposalDraft[] =>
  (tab.value === "all" || tab.value === "drafts") &&
  voterFilter.value !== "voted" &&
  voterFilter.value !== "notVoted"
    ? localDrafts.value.filter(
        (draft) =>
          matchesSearch(draft.title, null) &&
          (typeFilter.value === "all" || typeFilter.value === draft.type),
      )
    : [],
);
const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / PAGE_SIZE)));
const paged = computed(() => filtered.value.slice(page.value * PAGE_SIZE, (page.value + 1) * PAGE_SIZE));
const totalShown = computed(() => filtered.value.length + shownDrafts.value.length);

watch([tab, search, typeFilter, voterFilter, sort], () => (page.value = 0));
const clearFilters = () => {
  search.value = "";
  typeFilter.value = "all";
  voterFilter.value = "all";
};
const DRAFT_TYPE_LABELS = { text: "Text", transfer: "Treasury transfer", config: "Config change" };
</script>

<template>
  <div class="wrap" style="padding-top: 32px; padding-bottom: 56px">
    <div class="f jb ae wr g16" style="margin-bottom: 20px">
      <div class="fc g4">
        <h1 class="t32 b tight">Proposals</h1>
        <p class="muted t14 desktop-only">Every proposal the DAO has created. Votes use staked EFFECT.</p>
      </div>
      <RouterLink class="btn btn-dark desktop-only" to="/proposals/new"><AppIcon name="plus" />New proposal</RouterLink>
    </div>

    <div v-if="isMobile" class="fc g12" style="margin-bottom: 12px">
      <div class="rel">
        <input v-model="search" class="input" style="height: 44px; padding-left: 40px" placeholder="Search by title or EDP number" aria-label="Search proposals" />
        <AppIcon name="search" :size="20" class="muted" style="position: absolute; left: 12px; top: 12px" />
      </div>
      <div class="fs" role="tablist" aria-label="Filter by status">
        <button v-for="entry in TABS" :key="entry.key" type="button" role="tab" :aria-selected="tab === entry.key" :class="tab === entry.key ? 'on' : ''" @click="tab = entry.key">
          {{ entry.label }} <span class="cnt">{{ tabCount(entry.key) }}</span>
        </button>
      </div>
    </div>
    <template v-else>
      <div class="tabs" role="tablist" aria-label="Status">
        <button v-for="entry in TABS" :key="entry.key" type="button" role="tab" :aria-selected="tab === entry.key" :class="['tab', tab === entry.key ? 'on' : '']" @click="tab = entry.key">
          {{ entry.label }} <span class="cnt">{{ tabCount(entry.key) }}</span>
        </button>
      </div>
      <div class="f ac wr g12" style="margin: 16px 0">
        <div class="inp-wrap" style="width: 240px">
          <AppIcon name="search" class="muted" style="position: absolute; left: 12px" />
          <input v-model="search" class="input" style="padding-left: 36px" placeholder="Search title or author" aria-label="Search proposals" />
        </div>
        <select v-model="typeFilter" class="sel" style="width: 180px" aria-label="Type">
          <option value="all">Type: All</option>
          <option v-for="(label, key) in PROPOSAL_TYPE_LABELS" :key="key" :value="key">Type: {{ label }}</option>
        </select>
        <div class="seg" role="group" aria-label="Voter filter">
          <button v-for="entry in VOTER_FILTERS" :key="entry.key" type="button" :class="voterFilter === entry.key ? 'on' : ''" :disabled="entry.key !== 'all' && !walletState.address" :style="entry.key !== 'all' && !walletState.address ? 'opacity: 0.5' : ''" :title="entry.key !== 'all' && !walletState.address ? 'Connect a wallet first' : ''" @click="voterFilter = entry.key">{{ entry.label }}</button>
        </div>
        <div class="grow"></div>
        <select v-model="sort" class="sel" style="width: 160px" aria-label="Sort">
          <option v-for="entry in SORTS" :key="entry.key" :value="entry.key">Sort: {{ entry.label }}</option>
        </select>
      </div>
      <div v-if="!walletState.address" class="alert al-info" style="margin-bottom: 16px">
        <AppIcon name="info" />
        <div class="fl1"><b>You are browsing read-only.</b> Connect a wallet to filter by what you created or voted on.</div>
        <button type="button" class="btn btn-sm btn-primary" @click="openConnectModal"><AppIcon name="wallet" :size="14" />Connect wallet</button>
      </div>
    </template>

    <LoadError v-if="error" title="Proposals could not be loaded" @retry="refetch()" />
    <LoadingRows v-else-if="isLoading || !dao" />
    <div v-else-if="totalShown === 0" class="card w">
      <EmptyState v-if="hasActiveFilter" icon="search" :title="search.trim() ? `No proposals match &quot;${search.trim()}&quot;` : 'No proposals match'" message="Try a different search or clear the filters.">
        <button type="button" class="btn" @click="clearFilters">Clear filters</button>
      </EmptyState>
      <EmptyState v-else-if="EMPTY_TABS[tab]" v-bind="EMPTY_TABS[tab]!">
        <RouterLink v-if="tab === 'drafts'" class="btn btn-dark" to="/proposals/new"><AppIcon name="plus" />New proposal</RouterLink>
      </EmptyState>
      <EmptyState v-else icon="file" title="No proposals here yet" message="Anyone can create a proposal for the proposal fee.">
        <RouterLink class="btn btn-dark" to="/proposals/new"><AppIcon name="plus" />New proposal</RouterLink>
      </EmptyState>
    </div>

    <template v-else>
      <div v-if="isMobile" class="fc g12">
        <div class="f jb ac">
          <span class="muted t13">{{ totalShown }} {{ totalShown === 1 ? "proposal" : "proposals" }}</span>
          <select v-model="sort" class="sel" style="width: auto; height: 44px" aria-label="Sort">
            <option v-for="entry in SORTS" :key="entry.key" :value="entry.key">{{ entry.label }}</option>
          </select>
        </div>
        <RouterLink v-for="draft in page === 0 ? shownDrafts : []" :key="draft.id" class="mc" :to="`/proposals/new?draft=${draft.id}`">
          <div class="f ac g8 wr"><span class="chip chip-draft"><AppIcon name="pencil" :size="12" />Draft</span><span class="tag">In this browser</span></div>
          <span class="b t16">{{ draft.title || "Untitled draft" }}</span>
          <div class="nums"><span class="muted">Not submitted</span></div>
        </RouterLink>
        <ProposalCard v-for="view in paged" :key="view.record.address" :view="view" :dao="dao" compact :show-vote="walletState.address !== null" />
      </div>
      <div v-else class="card w" style="overflow: hidden">
        <div class="prow-h"><span>ID</span><span>Proposal</span><span>Yes and No, threshold line</span><span>Time and votes</span><span>Status</span></div>
        <div v-for="draft in page === 0 ? shownDrafts : []" :key="draft.id" class="prow">
          <span class="mono muted t13">Draft</span>
          <div>
            <RouterLink class="pt" :to="`/proposals/new?draft=${draft.id}`">{{ draft.title || "Untitled draft" }}</RouterLink>
            <div class="meta"><span v-if="draft.type" class="tag">{{ DRAFT_TYPE_LABELS[draft.type] }}</span><span>by You</span><span>Saved {{ formatShortDateUtc(Math.floor(draft.updatedAt / 1000)) }}</span></div>
          </div>
          <div class="rcol"><div class="ph" style="height: 10px; border-radius: 4px"></div><div class="t"><span>Not open for voting</span></div></div>
          <div class="t13 muted">Not submitted<br />In this browser only</div>
          <div class="scol"><span class="chip chip-draft"><AppIcon name="pencil" :size="12" />Draft</span></div>
        </div>
        <ProposalRow v-for="view in paged" :key="view.record.address" :view="view" :dao="dao" />
      </div>

      <div class="f jb ac wr g12" style="margin-top: 16px">
        <span class="muted t13">Showing {{ paged.length + (page === 0 ? shownDrafts.length : 0) }} of {{ totalShown }} proposals</span>
        <div v-if="pageCount > 1" class="f g8 ac">
          <button type="button" class="btn" :disabled="page === 0" @click="page -= 1">Previous</button>
          <span class="muted t13">Page {{ page + 1 }} of {{ pageCount }}</span>
          <button type="button" class="btn" :disabled="page >= pageCount - 1" @click="page += 1">Next</button>
        </div>
      </div>
    </template>
  </div>
</template>
