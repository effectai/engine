<script setup lang="ts">
// One transfer of a treasury transfer proposal.
import { deriveAssociatedTokenAccount } from "@effectai/stake-voter";
import { type Address, isAddress } from "@solana/kit";
import { useQuery } from "@tanstack/vue-query";
import { computed } from "vue";

import { useRentCosts, useRpc } from "../../composables/useDao";
import { useAppConfig } from "../../config";
import { getAccountData } from "../../lib/chain/rpc";
import { getTokenSymbol, getTreasuryHolding, SOL_TOKEN, type TransferProblems } from "../../lib/dao/actions";
import type { TransferDraft } from "../../lib/dao/drafts";
import type { TreasuryState } from "../../lib/dao/treasury";
import { formatAmount, formatSol, parseAmount } from "../../lib/format";
import AppIcon from "../AppIcon.vue";

const props = defineProps<{
  transfer: TransferDraft;
  number: number;
  treasury: TreasuryState;
  problems: TransferProblems | undefined;
  /** What earlier transfers of this proposal take of the same token. */
  spentBefore: bigint;
  canMoveUp: boolean;
}>();
const emit = defineEmits<{ remove: []; moveUp: [] }>();
const config = useAppConfig();
const rpc = useRpc();
const { data: rentCosts } = useRentCosts();

const tokens = computed(() => [SOL_TOKEN, ...props.treasury.tokens.map((token) => token.mint as string)]);
const holding = computed(() => getTreasuryHolding(props.treasury, props.transfer.token));
const symbol = computed(() => getTokenSymbol(config, props.transfer.token));
const balanceText = (token: string) => {
  const tokenHolding = getTreasuryHolding(props.treasury, token);
  return tokenHolding ? formatAmount(tokenHolding.amount, tokenHolding.decimals, 4) : "0";
};
const amount = computed(() => (holding.value ? parseAmount(props.transfer.amount, holding.value.decimals) : null));
const remaining = computed(() =>
  holding.value && amount.value !== null ? holding.value.amount - props.spentBefore - amount.value : null,
);
const hasTyped = computed(() => props.transfer.amount.trim() !== "");
const hasTypedRecipient = computed(() => props.transfer.recipient.trim() !== "");
const setMax = () => {
  if (!holding.value) return;
  const available = holding.value.amount - props.spentBefore;
  // eslint-disable-next-line vue/no-mutating-props
  props.transfer.amount = formatAmount(available > 0n ? available : 0n, holding.value.decimals, holding.value.decimals).replace(/,/g, "");
};

const recipient = computed(() => props.transfer.recipient.trim());
const needsTokenAccount = computed(() => props.transfer.token !== SOL_TOKEN && isAddress(recipient.value));
const { data: hasTokenAccount } = useQuery({
  queryKey: ["dao", "recipient-token-account", recipient, computed(() => props.transfer.token)],
  queryFn: async () => {
    const tokenAccount = await deriveAssociatedTokenAccount({
      owner: recipient.value as Address,
      mint: props.transfer.token as Address,
    });
    return (await getAccountData(rpc, tokenAccount)) !== null;
  },
  enabled: needsTokenAccount,
});
</script>

<template>
  <div class="tr">
    <div class="tr-h">
      <span class="b fl1">Transfer {{ number }}</span>
      <button v-if="canMoveUp" type="button" class="btn btn-sm btn-ghost" aria-label="Move up" @click="emit('moveUp')">Up</button>
      <button type="button" class="btn btn-sm btn-icon btn-ghost" aria-label="Remove transfer" @click="emit('remove')"><AppIcon name="trash" :size="14" /></button>
    </div>
    <div class="tr-b">
      <div class="field">
        <label class="lbl" :for="`token-${transfer.id}`">Token</label>
        <!-- eslint-disable-next-line vue/no-mutating-props -->
        <select :id="`token-${transfer.id}`" v-model="transfer.token" class="sel">
          <option v-for="token in tokens" :key="token" :value="token">{{ getTokenSymbol(config, token) }}, balance {{ balanceText(token) }}</option>
        </select>
      </div>
      <div class="field">
        <label class="lbl" :for="`amount-${transfer.id}`">Amount</label>
        <div class="inp-wrap">
          <!-- eslint-disable-next-line vue/no-mutating-props -->
          <input :id="`amount-${transfer.id}`" v-model="transfer.amount" :class="['input', hasTyped ? (problems?.amount ? 'err' : 'ok') : '']" style="padding-right: 120px" inputmode="decimal" placeholder="0" />
          <span class="suf"><span>{{ symbol }}</span><button type="button" class="mx" @click="setMax">Max</button></span>
        </div>
        <span v-if="hasTyped && problems?.amount" class="hint err f ac g6"><AppIcon name="x" :size="12" />{{ problems.amount }}</span>
        <span v-else-if="remaining !== null && holding" class="hint">Leaves {{ formatAmount(remaining, holding.decimals, 4) }} {{ symbol }} in the treasury{{ spentBefore > 0n ? " after the transfers above" : "" }}.</span>
      </div>
      <div class="field" style="grid-column: 1 / -1">
        <label class="lbl" :for="`recipient-${transfer.id}`">Recipient address</label>
        <div class="inp-wrap">
          <!-- eslint-disable-next-line vue/no-mutating-props -->
          <input :id="`recipient-${transfer.id}`" v-model="transfer.recipient" :class="['input', 'mono', hasTypedRecipient ? (problems?.recipient ? 'err' : 'ok') : '']" style="font-size: 13px; padding-right: 36px" placeholder="Paste a Solana wallet address" spellcheck="false" />
          <span v-if="hasTypedRecipient && !problems?.recipient" class="suf"><AppIcon name="check" style="color: #1a9d45" /></span>
        </div>
        <span v-if="hasTypedRecipient && problems?.recipient" class="hint err f ac g6"><AppIcon name="x" :size="12" />{{ problems.recipient }}</span>
        <span v-else-if="hasTypedRecipient && transfer.token === SOL_TOKEN" class="hint">Native SOL transfer. No token account needed.</span>
        <span v-else-if="hasTypedRecipient && hasTokenAccount === true" class="hint f ac g6"><AppIcon name="check" :size="12" />Valid address. It already has a {{ symbol }} token account.</span>
        <div v-else-if="hasTypedRecipient && hasTokenAccount === false" class="alert al-info" style="margin-top: 8px">
          <AppIcon name="info" />
          <div>This address has no {{ symbol }} token account. One is created when the transaction executes. The wallet that executes with this app pays about {{ rentCosts ? formatSol(rentCosts.tokenAccount, 5) : "0.002" }} SOL rent. If the transaction is executed another way, the treasury pays it.</div>
        </div>
      </div>
    </div>
  </div>
</template>
