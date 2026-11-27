<script setup lang="ts">
import { computed } from "vue";

import { useDaoState, useTreasury } from "../../composables/useDao";
import { useWizard } from "../../composables/useWizard";
import { useAppConfig } from "../../config";
import { getTokenSymbol, getTransferAmount, getTreasuryHolding, SOL_TOKEN } from "../../lib/dao/actions";
import { newTransferDraft } from "../../lib/dao/drafts";
import { formatAmount, formatPercent, formatSol } from "../../lib/format";
import AddressText from "../AddressText.vue";
import AppIcon from "../AppIcon.vue";
import TransferEditor from "./TransferEditor.vue";

const config = useAppConfig();
const { draft, transferProblems } = useWizard();
const { data: dao } = useDaoState();
const { data: treasury } = useTreasury();

const addTransfer = () => draft.value.transfers.push(newTransferDraft(config.dao.governingTokenMint));
const removeTransfer = (index: number) => draft.value.transfers.splice(index, 1);
const moveUp = (index: number) => {
  const [moved] = draft.value.transfers.splice(index, 1);
  draft.value.transfers.splice(index - 1, 0, moved);
};

/** For each transfer, what the ones before it take of the same token. */
const spentBefore = computed(() => {
  const spent = new Map<string, bigint>();
  return draft.value.transfers.map((transfer) => {
    const before = spent.get(transfer.token) ?? 0n;
    const amount = treasury.value ? getTransferAmount(transfer, treasury.value) : null;
    if (amount !== null) spent.set(transfer.token, before + amount);
    return before;
  });
});
const totals = computed(() => {
  if (!treasury.value) return [];
  const sums = new Map<string, bigint>();
  for (const transfer of draft.value.transfers) {
    const amount = getTransferAmount(transfer, treasury.value);
    if (amount !== null) sums.set(transfer.token, (sums.get(transfer.token) ?? 0n) + amount);
  }
  return [...sums.entries()].map(([token, amount]) => {
    const holding = getTreasuryHolding(treasury.value!, token);
    const decimals = holding?.decimals ?? 0;
    const balance = holding?.amount ?? 0n;
    return {
      token,
      symbol: getTokenSymbol(config, token),
      amountText: formatAmount(amount, decimals, 4),
      share: balance === 0n ? "" : formatPercent(Number(amount) / Number(balance)),
      afterText: formatAmount(balance - amount, decimals, 4),
    };
  });
});
</script>

<template>
  <div>
    <div class="f jb ac wr g8" style="margin-bottom: 20px"><div class="fc g4"><h2 class="t24 b tight">Transactions: Treasury transfers</h2><p class="muted t14">Each transfer is its own transaction. Executors run them separately after the hold-up, in any order.</p></div><span class="tag">Treasury transfer</span></div>
    <div v-if="!treasury || !dao" class="card w p24 fc g12" aria-busy="true"><div class="sk" style="height: 40px"></div><div class="sk" style="height: 120px"></div></div>
    <div v-else class="main">
      <div class="content fc g16">
        <div class="card w p20 fc g12">
          <div class="field"><span class="lbl">Source treasury</span>
            <div class="sel"><span class="f ac g8"><span class="act-ic" style="width: 24px; height: 24px"><AppIcon name="bank" :size="14" /></span>DAO treasury <AddressText :value="dao.nativeTreasury" class="muted" /></span></div>
          </div>
          <div class="f g8 wr">
            <span class="tag">{{ formatSol(treasury.lamports) }} SOL</span>
            <span v-for="token in treasury.tokens" :key="token.mint" class="tag">{{ formatAmount(token.amount, token.decimals, 4) }} {{ getTokenSymbol(config, token.mint) }}</span>
          </div>
        </div>

        <TransferEditor v-for="(transfer, index) in draft.transfers" :key="transfer.id" :transfer="transfer" :number="index + 1" :treasury="treasury" :problems="transferProblems[index]" :spent-before="spentBefore[index]" :can-move-up="index > 0" @remove="removeTransfer(index)" @move-up="moveUp(index)" />

        <button type="button" class="btn btn-block" style="border-style: dashed" @click="addTransfer"><AppIcon name="plus" />{{ draft.transfers.length === 0 ? "Add a transfer" : "Add another transfer" }}</button>
      </div>
      <aside class="side">
        <div class="card w p20 fc g12 sticky">
          <h3 class="t16 b">Total outflow</h3>
          <p v-if="totals.length === 0" class="muted t13">Add a transfer and an amount to see the total.</p>
          <template v-else>
            <div class="fc"><div v-for="total in totals" :key="total.token" class="kv"><span>{{ total.symbol }}</span><span class="b">{{ total.amountText }}</span></div></div>
            <div class="alert al-info t13"><AppIcon name="info" /><div>{{ totals.map((total) => `${total.amountText} ${total.symbol} is ${total.share} of the treasury's ${total.symbol}`).join(". ") }}.</div></div>
            <span class="note">Treasury after execution: {{ totals.map((total) => `${total.afterText} ${total.symbol}`).join(", ") }}.</span>
          </template>
          <span v-if="draft.transfers.some((transfer) => transfer.token !== SOL_TOKEN)" class="note">Token transfers go to the recipient's own token account for that token.</span>
        </div>
      </aside>
    </div>
  </div>
</template>
