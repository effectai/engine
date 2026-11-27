<script setup lang="ts">
// One action of a proposal: what it does, where it stands, and its raw data.
import { governance as governanceClient } from "@effectai/stake-voter";
import { computed } from "vue";

import { getExplorerUrl, useAppConfig } from "../config";
import { type ActionSummary } from "../lib/dao/actions";
import type { ProposalAction } from "../lib/dao/proposals";
import { formatDateTimeUtc, formatDuration, shortenAddress, toHex } from "../lib/format";
import AppIcon from "./AppIcon.vue";

export type ActionState = "pending" | "holdUp" | "ready" | "executed" | "failed" | "void" | "draft";

const props = defineProps<{
  action: ProposalAction;
  summary: ActionSummary;
  state: ActionState;
  total: number;
  /** When the action can run, for an action in hold-up. */
  executableAt: bigint | null;
  now: bigint;
  signature: string | null;
  canFlag: boolean;
}>();
const emit = defineEmits<{ execute: []; flag: [] }>();
const config = useAppConfig();

const ICONS = { transfer: "transfer", settings: "sliders", code: "code" };
const rawText = computed(() =>
  props.action.instructions
    .map((instruction) =>
      [
        `program  ${instruction.programId}`,
        ...instruction.accounts.map(
          (account, index) =>
            `${index === 0 ? "accounts" : "        "} ${account.pubkey}${account.isWritable ? "  writable" : ""}${account.isSigner ? "  signer" : ""}`,
        ),
        `data     0x${toHex(instruction.data)}`,
      ].join("\n"),
    )
    .join("\n\n"),
);
const isFlagged = computed(
  () => props.action.status === governanceClient.TransactionExecutionStatus.Error,
);
</script>

<template>
  <div :class="['act', state === 'failed' ? 'bad' : '', summary.hasUnknownInstruction ? 'warn' : '']">
    <div class="act-h">
      <span class="act-ic"><AppIcon :name="ICONS[summary.icon]" :size="18" /></span>
      <div class="fl1 fc g4">
        <div class="f ac g8 wr">
          <span class="mono muted t12">Transaction {{ action.index + 1 }} of {{ total }}</span>
          <span v-if="state === 'draft'" class="chip chip-draft">Not submitted</span>
          <span v-else-if="state === 'pending'" class="chip chip-draft"><AppIcon name="clock" :size="12" />Waiting for vote</span>
          <span v-else-if="state === 'holdUp'" class="chip chip-holdup"><AppIcon name="hourglass" :size="12" />In hold-up</span>
          <span v-else-if="state === 'ready'" class="chip chip-ready"><AppIcon name="play" :size="12" />Ready to execute</span>
          <span v-else-if="state === 'executed'" class="chip chip-completed"><AppIcon name="check" :size="12" />Executed</span>
          <span v-else-if="state === 'failed'" class="chip chip-error"><AppIcon name="x" :size="12" />Flagged as failed</span>
          <span v-else class="chip chip-cancelled">Will not run</span>
          <span v-if="summary.hasUnknownInstruction" class="tag tag-warn">Check the raw data</span>
        </div>
        <div class="t16 b" style="line-height: 1.35">{{ summary.title }}</div>
        <div class="muted t13 break">{{ summary.detail }}</div>
        <div v-if="summary.changes.length > 0" class="fc g6" style="margin-top: 4px">
          <div v-for="change in summary.changes" :key="change.label" class="diff">
            <span class="b">{{ change.label }}</span><span class="o break">{{ change.from }}</span><AppIcon name="arrowRight" :size="12" class="muted" /><span class="nw break">{{ change.to }}</span>
          </div>
        </div>
        <div v-if="state === 'holdUp' && executableAt !== null" class="t13 b f ac g6" style="color: #22418a">
          <AppIcon name="clock" :size="14" />Executable in {{ formatDuration(executableAt - now) }}, from {{ formatDateTimeUtc(executableAt) }}
        </div>
        <div v-if="state === 'executed' && action.executedAt !== null" class="t13 f ac g6 wr" style="color: var(--green-d)">
          <AppIcon name="check" :size="14" />Executed {{ formatDateTimeUtc(action.executedAt) }}
          <a v-if="signature" class="lnk f ac g4" :href="getExplorerUrl(config, 'tx', signature)" target="_blank" rel="noopener noreferrer">Tx {{ shortenAddress(signature) }}<AppIcon name="external" :size="12" /></a>
        </div>
        <div v-if="state === 'failed'" class="alert al-err" style="margin-top: 6px">
          <AppIcon name="warning" />
          <div><b>The author flagged this transaction as failed.</b> Anyone can still try it again. If it goes through, the flag is cleared.</div>
        </div>
      </div>
      <div class="fn f g8 wr je">
        <button v-if="state === 'ready'" type="button" class="btn btn-primary" @click="emit('execute')"><AppIcon name="play" />Execute</button>
        <button v-if="state === 'failed'" type="button" class="btn btn-dark" @click="emit('execute')"><AppIcon name="refresh" />Retry</button>
        <button v-if="canFlag && state === 'ready' && !isFlagged" type="button" class="btn btn-sm" @click="emit('flag')">Flag as failed</button>
      </div>
    </div>
    <details>
      <summary><AppIcon name="chevronRight" :size="14" />Raw instruction</summary>
      <div style="padding: 0 16px 16px"><div class="code">{{ rawText }}</div></div>
    </details>
  </div>
</template>
