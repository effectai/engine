<script setup lang="ts">
import { computed, ref } from "vue";
import { RouterLink } from "vue-router";

import AddressText from "../components/AddressText.vue";
import LoadError from "../components/LoadError.vue";
import LoadingRows from "../components/LoadingRows.vue";
import { useTreasury } from "../composables/useDao";
import { useProposalViews } from "../composables/useProposalViews";
import { getExplorerUrl, useAppConfig } from "../config";
import { getTokenName, getTokenSymbol, SOL_TOKEN, summarizeAction } from "../lib/dao/actions";
import { OPEN_VOTE_STAGES, PASSED_STAGES, type ProposalView } from "../lib/dao/view";
import { formatAmount, formatDateUtc, formatProposalNumber, shortenAddress } from "../lib/format";

const SOL_DECIMALS = 9;
const RECENT_PAYOUT_SECONDS = 90n * 86_400n;

type TransferRow = {
  key: string;
  view: ProposalView;
  token: string;
  amount: bigint;
  decimals: number;
  recipient: string | null;
  executedAt: bigint | null;
};

const config = useAppConfig();
const { data: treasury, error, refetch, isLoading } = useTreasury();
const { views, dao, now } = useProposalViews();
const transferTab = ref<"executed" | "upcoming">("executed");

const holdings = computed(() =>
  treasury.value
    ? [
        { token: SOL_TOKEN, amount: treasury.value.lamports, decimals: SOL_DECIMALS },
        ...treasury.value.tokens.map((token) => ({ token: token.mint as string, amount: token.amount, decimals: token.decimals })),
      ].sort((left, right) => (left.token === config.dao.governingTokenMint ? -1 : right.token === config.dao.governingTokenMint ? 1 : 0))
    : [],
);

/** Every transfer any proposal holds, executed or not. */
const transfers = computed((): TransferRow[] => {
  if (!dao.value) return [];
  return views.value.flatMap((view) =>
    view.record.actions.flatMap((action): TransferRow[] => {
      const { transfer } = summarizeAction(action, dao.value!, config, true);
      if (!transfer || transfer.token === null || transfer.decimals === null) return [];
      return [
        {
          key: action.address,
          view,
          token: transfer.token,
          amount: transfer.amount,
          decimals: transfer.decimals,
          recipient: transfer.recipient ?? transfer.destinationTokenAccount,
          executedAt: action.executedAt,
        },
      ];
    }),
  );
});
const executed = computed(() =>
  transfers.value.filter((row) => row.executedAt !== null).sort((left, right) => Number(right.executedAt! - left.executedAt!)),
);
/** Transfers that can still run: the vote is open, or it passed. */
const upcoming = computed(() =>
  transfers.value.filter(
    (row) =>
      row.executedAt === null &&
      (OPEN_VOTE_STAGES.includes(row.view.stage) ||
        row.view.stage === "awaitingFinalize" ||
        (PASSED_STAGES.includes(row.view.stage) && row.view.stage !== "completed")),
  ),
);
const sumByToken = (rows: TransferRow[]) => {
  const totals = new Map<string, { amount: bigint; decimals: number }>();
  for (const row of rows) {
    totals.set(row.token, { amount: (totals.get(row.token)?.amount ?? 0n) + row.amount, decimals: row.decimals });
  }
  return totals;
};
const committed = computed(() => sumByToken(upcoming.value));
const recentlyPaid = computed(() => sumByToken(executed.value.filter((row) => now.value - row.executedAt! <= RECENT_PAYOUT_SECONDS)));
const describeTotals = (totals: Map<string, { amount: bigint; decimals: number }>) =>
  totals.size === 0
    ? "Nothing"
    : [...totals.entries()].map(([token, total]) => `${formatAmount(total.amount, total.decimals, 2)} ${getTokenSymbol(config, token)}`).join(", ");
const pendingByProposal = computed(() => {
  const groups = new Map<string, { view: ProposalView; rows: TransferRow[] }>();
  for (const row of upcoming.value) {
    const group = groups.get(row.view.record.address) ?? { view: row.view, rows: [] };
    group.rows.push(row);
    groups.set(row.view.record.address, group);
  }
  return [...groups.values()];
});
const shownTransfers = computed(() => (transferTab.value === "executed" ? executed.value : upcoming.value));
</script>

<template>
  <div class="wrap" style="max-width: 1180px; padding-top: 32px; padding-bottom: 56px">
    <div class="fc g4" style="margin-bottom: 24px"><h1 class="t32 b tight">Treasury</h1><p class="muted t14">Funds held by the DAO. Only a passed proposal can move them.</p></div>

    <LoadError v-if="error" title="The treasury could not be loaded" @retry="refetch()" />
    <LoadingRows v-else-if="isLoading || !treasury || !dao" :rows="3" />
    <template v-else>
      <div class="ga" style="grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr)); margin-bottom: 24px">
        <div class="stile"><span class="eyebrow">Holdings</span><span class="t24 b tight">{{ holdings.filter((holding) => holding.amount > 0n).length }} {{ holdings.filter((holding) => holding.amount > 0n).length === 1 ? "token" : "tokens" }}</span><span class="muted t13">{{ holdings.filter((holding) => holding.amount > 0n).map((holding) => `${formatAmount(holding.amount, holding.decimals, 2)} ${getTokenSymbol(config, holding.token)}`).join(", ") || "The treasury is empty" }}</span></div>
        <div class="stile"><span class="eyebrow">Committed by open proposals</span><span class="t24 b tight">{{ describeTotals(committed) }}</span><span class="muted t13">{{ pendingByProposal.length === 0 ? "No open proposal pays from the treasury" : `${pendingByProposal.map((group) => formatProposalNumber(group.view.record.number)).join(", ")} combined` }}</span></div>
        <div class="stile"><span class="eyebrow">Paid out in the last 90 days</span><span class="t24 b tight">{{ describeTotals(recentlyPaid) }}</span><span class="muted t13">{{ executed.filter((row) => now - row.executedAt! <= RECENT_PAYOUT_SECONDS).length }} executed transfers</span></div>
      </div>

      <div class="main">
        <div class="content fc g16">
          <div class="card w">
            <div class="f jb ac p16" style="border-bottom: 1px solid var(--border)"><h3 class="t16 b">Holdings</h3><span class="muted t13">{{ holdings.length }} {{ holdings.length === 1 ? "token" : "tokens" }}</span></div>
            <div style="overflow-x: auto">
              <table class="tbl">
                <thead><tr><th>Token</th><th class="r">Balance</th><th class="r">Committed</th></tr></thead>
                <tbody>
                  <tr v-for="holding in holdings" :key="holding.token">
                    <td><div class="f ac g12"><span class="tok">{{ getTokenSymbol(config, holding.token).slice(0, 3).toUpperCase() }}</span><div class="fc"><span class="b">{{ getTokenSymbol(config, holding.token) }}</span><span class="muted t13">{{ getTokenName(config, holding.token) }}</span></div></div></td>
                    <td class="r b">{{ formatAmount(holding.amount, holding.decimals, 4) }}</td>
                    <td class="r">{{ committed.has(holding.token) ? formatAmount(committed.get(holding.token)!.amount, holding.decimals, 4) : "0" }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div class="card w">
            <div class="f jb ac p16" style="border-bottom: 1px solid var(--border)">
              <h3 class="t16 b">Transfers</h3>
              <div class="seg"><button type="button" :class="transferTab === 'executed' ? 'on' : ''" @click="transferTab = 'executed'">Executed</button><button type="button" :class="transferTab === 'upcoming' ? 'on' : ''" @click="transferTab = 'upcoming'">Upcoming</button></div>
            </div>
            <div v-if="shownTransfers.length === 0" class="em"><div class="b">{{ transferTab === "executed" ? "No transfer has been executed yet" : "No transfer is waiting" }}</div><p class="muted t13">Transfers appear here from proposals that pay from the treasury.</p></div>
            <div v-else style="overflow-x: auto">
              <table class="tbl">
                <thead><tr><th>{{ transferTab === "executed" ? "Date" : "Status" }}</th><th>Proposal</th><th>Recipient</th><th class="r">Amount</th></tr></thead>
                <tbody>
                  <tr v-for="row in shownTransfers" :key="row.key">
                    <td class="t13" style="white-space: nowrap">{{ row.executedAt !== null ? formatDateUtc(row.executedAt) : row.view.chip.label }}</td>
                    <td><RouterLink class="b" :to="`/proposals/${row.view.record.address}`">{{ formatProposalNumber(row.view.record.number) }} {{ row.view.record.account.name }}</RouterLink></td>
                    <td><span v-if="row.recipient" class="addr" :title="row.recipient">{{ shortenAddress(row.recipient) }}</span></td>
                    <td class="r b">{{ formatAmount(row.amount, row.decimals, 4) }} {{ getTokenSymbol(config, row.token) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <aside class="side fc g16">
          <div class="card w p20 fc g12">
            <h3 class="t16 b">Pending outflows</h3>
            <p v-if="pendingByProposal.length === 0" class="muted t13">No open or passed proposal is waiting to pay from the treasury.</p>
            <div v-else class="fc">
              <div v-for="group in pendingByProposal" :key="group.view.record.address" class="kv">
                <span><RouterLink class="b" :to="`/proposals/${group.view.record.address}`">{{ formatProposalNumber(group.view.record.number) }}</RouterLink> {{ group.view.chip.label }}</span>
                <span class="b">{{ describeTotals(sumByToken(group.rows)) }}</span>
              </div>
            </div>
            <span class="note">A proposal that is still being voted on may not pass.</span>
          </div>
          <div class="card w p20 fc g12">
            <h3 class="t16 b">Treasury accounts</h3>
            <div class="fc g8">
              <div class="kv"><span>Treasury</span><AddressText :value="dao.nativeTreasury" copy /></div>
              <div class="kv"><span>Governance</span><AddressText :value="dao.governanceAddress" copy /></div>
            </div>
            <a class="btn btn-block" :href="getExplorerUrl(config, 'address', dao.nativeTreasury)" target="_blank" rel="noopener noreferrer">View on explorer</a>
          </div>
        </aside>
      </div>
    </template>
  </div>
</template>
