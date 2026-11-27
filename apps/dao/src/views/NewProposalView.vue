<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";

import AppIcon from "../components/AppIcon.vue";
import ConfirmModal from "../components/ConfirmModal.vue";
import StepActionsConfig from "../components/wizard/StepActionsConfig.vue";
import StepActionsText from "../components/wizard/StepActionsText.vue";
import StepActionsTransfer from "../components/wizard/StepActionsTransfer.vue";
import StepDetails from "../components/wizard/StepDetails.vue";
import StepEligibility from "../components/wizard/StepEligibility.vue";
import StepReview from "../components/wizard/StepReview.vue";
import StepSubmit from "../components/wizard/StepSubmit.vue";
import StepType from "../components/wizard/StepType.vue";
import { STEP_LABELS, useEligibility, useWizard } from "../composables/useWizard";
import { useAppConfig } from "../config";
import { deleteDraft, saveDraft } from "../lib/dao/drafts";

const SUBMIT_STEP = 6;
const REVIEW_STEP = 5;

const config = useAppConfig();
const route = useRoute();
const router = useRouter();
const { draft, savedAt, couldNotSave, openDraft, areDetailsValid, areActionsValid } = useWizard();
const { isEligible } = useEligibility();
/** True when the author pressed Submit, so the last step starts by itself. */
const shouldAutoStart = ref(false);
const savedNow = ref(Date.now());
setInterval(() => (savedNow.value = Date.now()), 15_000);

const load = () => {
  const draftId = typeof route.query.draft === "string" ? route.query.draft : null;
  openDraft(draftId);
  if (!draftId && route.query.type === "config") draft.value.type = "config";
  if (draft.value.submission) draft.value.step = SUBMIT_STEP;
};
onMounted(load);
watch(() => route.query.draft, load);

const step = computed(() => draft.value.step);
const canContinue = computed(() => {
  switch (step.value) {
    case 1:
      return isEligible.value;
    case 2:
      return draft.value.type !== null;
    case 3:
      return areDetailsValid.value;
    case 4:
      return areActionsValid.value;
    default:
      return false;
  }
});
const continueLabel = computed(
  () => ({ 3: "Continue to transactions", 4: "Continue to review" })[step.value] ?? "Continue",
);
const goTo = (target: number) => {
  draft.value.step = target;
  window.scrollTo({ top: 0 });
};
const submit = () => {
  shouldAutoStart.value = true;
  goTo(SUBMIT_STEP);
};
const backToReview = () => {
  shouldAutoStart.value = false;
  goTo(REVIEW_STEP);
};
const saveAndLeave = () => {
  saveDraft(config, draft.value);
  void router.push("/proposals");
};
const isConfirmingDelete = ref(false);
const removeDraft = () => {
  isConfirmingDelete.value = false;
  deleteDraft(config, draft.value.id);
  void router.push("/proposals");
};
const savedText = computed(() => {
  if (couldNotSave.value) return "This browser refused to store the draft";
  if (savedAt.value === null) return "Not saved yet. A draft is saved once you start writing";
  const seconds = Math.max(0, Math.floor((savedNow.value - savedAt.value) / 1000));
  return `Draft saved on this device, ${seconds < 60 ? "a moment ago" : `${Math.floor(seconds / 60)} min ago`}`;
});
</script>

<template>
  <div>
    <div class="desktop-only" style="background: #fff; border-bottom: 1px solid var(--border)">
      <div class="wrap" style="padding-top: 28px; padding-bottom: 20px; max-width: 1000px">
        <nav aria-label="Breadcrumb" class="f ac g6 t13 muted"><RouterLink to="/proposals" class="plain">Proposals</RouterLink><AppIcon name="chevronRight" :size="12" /><span>New proposal</span></nav>
        <div class="f jb ae wr g12" style="margin: 12px 0 20px">
          <div class="fc g4"><h1 class="t28 bb tight">New proposal</h1><p class="muted t14">Step {{ step }} of {{ STEP_LABELS.length }}: {{ STEP_LABELS[step - 1] }}</p></div>
          <span class="note f ac g6"><AppIcon :name="couldNotSave ? 'warning' : 'check'" :size="14" />{{ savedText }}</span>
        </div>
        <ol class="wz" aria-label="Steps" style="list-style: none; margin: 0; padding: 0">
          <template v-for="(label, index) in STEP_LABELS" :key="label">
            <li :class="['wz-i', index + 1 < step ? 'done' : index + 1 === step ? 'now' : 'todo']" :aria-current="index + 1 === step ? 'step' : undefined">
              <span class="n"><AppIcon v-if="index + 1 < step" name="check" :size="12" /><template v-else>{{ index + 1 }}</template></span>{{ label }}
            </li>
            <li v-if="index < STEP_LABELS.length - 1" class="wz-sep" aria-hidden="true"></li>
          </template>
        </ol>
      </div>
    </div>
    <div class="mobile-only" style="background: #fff; border-bottom: 1px solid var(--border); padding: 8px 16px 14px">
      <div class="f jb ac"><RouterLink class="btn btn-icon btn-ghost" style="width: 44px; height: 44px" to="/proposals" aria-label="Close wizard"><AppIcon name="x" /></RouterLink><span class="b t14">New proposal</span><span class="muted t13">Step {{ step }} of {{ STEP_LABELS.length }}</span></div>
      <div role="progressbar" aria-valuemin="1" :aria-valuemax="STEP_LABELS.length" :aria-valuenow="step" style="display: grid; grid-template-columns: repeat(6, 1fr); gap: 4px; margin-top: 10px">
        <i v-for="index in STEP_LABELS.length" :key="index" :style="{ height: '4px', borderRadius: '2px', display: 'block', background: index <= step ? 'var(--fg)' : 'var(--border-strong)' }"></i>
      </div>
    </div>

    <div class="wrap" :style="{ maxWidth: step === 4 && draft.type === 'config' ? '1100px' : '1000px', paddingTop: '32px', paddingBottom: '56px' }">
      <StepEligibility v-if="step === 1" />
      <StepType v-else-if="step === 2" />
      <StepDetails v-else-if="step === 3" />
      <template v-else-if="step === 4">
        <StepActionsTransfer v-if="draft.type === 'transfer'" />
        <StepActionsConfig v-else-if="draft.type === 'config'" />
        <StepActionsText v-else />
      </template>
      <StepReview v-else-if="step === REVIEW_STEP" @submit="submit" @save-draft="saveAndLeave" @delete-draft="isConfirmingDelete = true" @go-to-step="goTo" />
      <StepSubmit v-else :auto-start="shouldAutoStart" @back-to-review="backToReview" />

      <div v-if="step < REVIEW_STEP" class="f jb ac wr g12" style="margin-top: 24px">
        <RouterLink v-if="step === 1" class="btn" to="/proposals">Cancel</RouterLink>
        <button v-else type="button" class="btn" @click="goTo(step - 1)"><AppIcon name="arrowRight" style="transform: rotate(180deg)" />Back</button>
        <button type="button" class="btn btn-primary btn-lg" :disabled="!canContinue" @click="goTo(step + 1)">{{ continueLabel }}<AppIcon name="arrowRight" /></button>
      </div>
      <div v-else-if="step === REVIEW_STEP" class="f jb ac wr g12" style="margin-top: 24px">
        <button type="button" class="btn" @click="goTo(4)"><AppIcon name="arrowRight" style="transform: rotate(180deg)" />Back</button>
      </div>
    </div>
    <ConfirmModal v-if="isConfirmingDelete" title="Delete this draft?" confirm-label="Delete draft" danger @confirm="removeDraft" @close="isConfirmingDelete = false">
      <p class="t14 lh">{{ draft.title.trim() ? `"${draft.title.trim()}"` : "This draft" }} is only stored in this browser. Deleting it cannot be undone.</p>
    </ConfirmModal>
  </div>
</template>
