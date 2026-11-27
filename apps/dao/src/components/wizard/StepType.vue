<script setup lang="ts">
import { useWizard } from "../../composables/useWizard";
import type { DraftType } from "../../lib/dao/drafts";
import AppIcon from "../AppIcon.vue";

const { draft } = useWizard();

const TYPES: { type: DraftType; icon: string; title: string; text: string; riskLevel: 1 | 2; risk: string }[] = [
  { type: "text", icon: "file", title: "Text / signaling", text: "Ask stakers a question or record a decision. Nothing runs on-chain. The outcome is carried out off-chain.", riskLevel: 1, risk: "Low risk. No funds move." },
  { type: "transfer", icon: "transfer", title: "Treasury transfer", text: "Send EFFECT, SOL or another token held by the DAO treasury to one or more recipients after the vote passes.", riskLevel: 2, risk: "Medium risk. Moves treasury funds." },
  { type: "config", icon: "sliders", title: "Config change", text: "Change voting time, hold-up, the threshold, the proposal fee, the constitution or the voting power formula.", riskLevel: 2, risk: "Medium risk. Changes how the DAO decides." },
];
</script>

<template>
  <div>
    <div class="fc g4" style="margin-bottom: 20px"><h2 class="t24 b tight">Proposal type</h2><p class="muted t14">The type decides which transactions you can add. Higher risk types need more care from voters.</p></div>
    <div class="ga2" role="radiogroup" aria-label="Proposal type">
      <button v-for="entry in TYPES" :key="entry.type" type="button" role="radio" :aria-checked="draft.type === entry.type" :class="['tc', draft.type === entry.type ? 'chosen' : '']" @click="draft.type = entry.type">
        <div class="f jb ac"><span class="ic-b"><AppIcon :name="entry.icon" :size="20" /></span><span :class="['radio', draft.type === entry.type ? 'on' : '']"></span></div>
        <div class="fc g4"><span class="t18 b">{{ entry.title }}</span><span class="muted t14">{{ entry.text }}</span></div>
        <span class="risk"><span :class="['rb', `l${entry.riskLevel}`]"><i></i><i></i><i></i></span>{{ entry.risk }}</span>
      </button>
    </div>
    <div class="alert al-info" style="margin-top: 20px"><AppIcon name="info" /><div>A proposal can hold several transactions. You add them in step 4, and you can still change your mind about the type before you submit.</div></div>
  </div>
</template>
