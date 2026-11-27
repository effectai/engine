<script setup lang="ts">
import { ref } from "vue";

import { SUMMARY_MAX_LENGTH, TITLE_MAX_LENGTH, useWizard } from "../../composables/useWizard";
import { useIsMobile } from "../../composables/useUi";
import { useAppConfig } from "../../config";
import { toContentLink, uploadContent } from "../../lib/dao/document";
import { countWords } from "../../lib/markdown";
import AppIcon from "../AppIcon.vue";
import MarkdownContent from "../MarkdownContent.vue";

type EditorMode = "both" | "write" | "preview";
/** Larger images are refused, so a description stays quick to load. */
const MAX_IMAGE_BYTES = 5_000_000;

const config = useAppConfig();
const isMobile = useIsMobile();
const { draft, detailsProblems } = useWizard();
const mode = ref<EditorMode>(isMobile.value ? "write" : "both");
const editor = ref<HTMLTextAreaElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const imageUpload = ref<{ status: "idle" | "uploading" | "failed"; message: string }>({ status: "idle", message: "" });

/** Wraps the selection, or inserts a snippet at the cursor. */
const insert = (before: string, after = "", placeholder = "") => {
  const textarea = editor.value;
  const { description } = draft.value;
  const start = textarea?.selectionStart ?? description.length;
  const end = textarea?.selectionEnd ?? description.length;
  const selected = description.slice(start, end) || placeholder;
  draft.value.description = `${description.slice(0, start)}${before}${selected}${after}${description.slice(end)}`;
  requestAnimationFrame(() => {
    textarea?.focus();
    textarea?.setSelectionRange(start + before.length, start + before.length + selected.length);
  });
};
const TOOLS = [
  { label: "Bold", text: "B", apply: () => insert("**", "**", "bold text") },
  { label: "Italic", text: "I", apply: () => insert("_", "_", "italic text") },
  { label: "Heading", text: "H2", apply: () => insert("\n## ", "\n", "Heading") },
];
const ICON_TOOLS = [
  { label: "Bulleted list", icon: "list", apply: () => insert("\n- ", "\n", "List item") },
  { label: "Link", icon: "link", apply: () => insert("[", "](https://)", "link text") },
  { label: "Code", icon: "code", apply: () => insert("`", "`", "code") },
  { label: "Table", icon: "table", apply: () => insert("\n| Column | Column |\n|---|---|\n| ", " | Value |\n", "Value") },
];

const onImageChosen = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  if (file.size > MAX_IMAGE_BYTES) {
    imageUpload.value = { status: "failed", message: "The image is larger than 5 MB." };
    return;
  }
  imageUpload.value = { status: "uploading", message: file.name };
  try {
    const contentId = await uploadContent(config, file, file.name);
    insert(`\n![${file.name.replace(/\.[^.]+$/, "")}](${toContentLink(contentId)})\n`);
    imageUpload.value = { status: "idle", message: "" };
  } catch (error) {
    imageUpload.value = { status: "failed", message: error instanceof Error ? error.message : String(error) };
  }
};
</script>

<template>
  <div>
    <div class="fc g4" style="margin-bottom: 20px"><h2 class="t24 b tight">Details</h2><p class="muted t14">Voters see the title and summary in lists. The description is stored off-chain and shown on the proposal page.</p></div>
    <div class="card w p24 fc g24">
      <div class="field">
        <div class="f jb ac"><label class="lbl" for="proposal-title" style="margin: 0 0 6px">Title</label><span class="note">{{ draft.title.length }} / {{ TITLE_MAX_LENGTH }}</span></div>
        <input id="proposal-title" v-model="draft.title" :class="['input', draft.title.length > TITLE_MAX_LENGTH ? 'err' : '']" :maxlength="TITLE_MAX_LENGTH + 20" placeholder="A short, specific title" />
        <span :class="['hint', draft.title.length > TITLE_MAX_LENGTH ? 'err' : '']">{{ draft.title.length > TITLE_MAX_LENGTH ? detailsProblems.title : "Short and specific. Appears in every list, and is stored on-chain." }}</span>
      </div>

      <div class="field">
        <div class="f jb ac"><label class="lbl" for="proposal-summary" style="margin: 0 0 6px">Summary</label><span class="note">{{ draft.summary.length }} / {{ SUMMARY_MAX_LENGTH }}</span></div>
        <input id="proposal-summary" v-model="draft.summary" :class="['input', detailsProblems.summary ? 'err' : '']" placeholder="One line that says what this proposal does" />
        <span :class="['hint', detailsProblems.summary ? 'err' : '']">{{ detailsProblems.summary ?? "One line, shown under the title on the proposal page." }}</span>
      </div>

      <div class="field">
        <label class="lbl" for="proposal-description">Description</label>
        <div style="border: 1px solid var(--border-strong); border-radius: 8px; overflow: hidden">
          <div class="tb" role="toolbar" aria-label="Formatting">
            <button v-for="tool in TOOLS" :key="tool.label" type="button" :aria-label="tool.label" :style="tool.text === 'I' ? 'font-style: italic; font-family: serif' : tool.text === 'H2' ? 'font-size: 12px' : ''" @click="tool.apply">{{ tool.text }}</button>
            <span class="sp"></span>
            <button v-for="tool in ICON_TOOLS" :key="tool.label" type="button" :aria-label="tool.label" @click="tool.apply"><AppIcon :name="tool.icon" :size="14" /></button>
            <span class="sp"></span>
            <button type="button" aria-label="Upload image" style="width: auto; padding: 0 10px; gap: 6px; display: flex; align-items: center; font-size: 13px; font-weight: 500" :disabled="imageUpload.status === 'uploading'" @click="fileInput?.click()"><AppIcon :name="imageUpload.status === 'uploading' ? 'spinner' : 'image'" :size="14" :spin="imageUpload.status === 'uploading'" />Image</button>
            <input ref="fileInput" type="file" accept="image/*" class="sr-only" tabindex="-1" @change="onImageChosen" />
            <span class="grow"></span>
            <div class="seg" style="margin-right: 4px">
              <button v-if="!isMobile" type="button" :class="mode === 'both' ? 'on' : ''" style="width: auto; height: auto; padding: 4px 10px; font-size: 13px" @click="mode = 'both'">Write and preview</button>
              <button type="button" :class="mode === 'write' ? 'on' : ''" style="width: auto; height: auto; padding: 4px 10px; font-size: 13px" @click="mode = 'write'">Write</button>
              <button type="button" :class="mode === 'preview' ? 'on' : ''" style="width: auto; height: auto; padding: 4px 10px; font-size: 13px" @click="mode = 'preview'">Preview</button>
            </div>
          </div>
          <div class="ed">
            <div v-if="mode !== 'preview'" class="pane">
              <div class="pl">Write</div>
              <textarea id="proposal-description" ref="editor" v-model="draft.description" class="mdx" placeholder="## Summary&#10;What this proposal does and why."></textarea>
            </div>
            <div v-if="mode !== 'write'" class="pane">
              <div class="pl">Preview</div>
              <div style="padding: 16px; min-height: 200px"><MarkdownContent v-if="draft.description.trim()" :source="draft.description" style="font-size: 14px" /><span v-else class="muted t13">Nothing to preview yet.</span></div>
            </div>
          </div>
          <div class="f jb ac" style="padding: 8px 16px; border-top: 1px solid var(--border); background: var(--card)"><span class="note">Markdown supported: headings, lists, links, images, tables, code</span><span class="note b">{{ countWords(draft.description) }} words</span></div>
        </div>
        <div v-if="imageUpload.status === 'failed'" class="upl bad" style="margin-top: 8px" role="alert">
          <span class="av md" style="background: var(--red)"><AppIcon name="x" :size="14" /></span>
          <span class="fl1 fc"><span class="b t14">Image upload failed</span><span class="muted t12">{{ imageUpload.message }} Your text is safe on this device.</span></span>
          <button type="button" class="btn btn-sm btn-dark" @click="fileInput?.click()"><AppIcon name="refresh" :size="12" />Retry</button>
        </div>
      </div>

      <div class="field">
        <label class="lbl" for="proposal-discussion">Discussion link</label>
        <div class="inp-wrap">
          <input id="proposal-discussion" v-model="draft.discussionUrl" :class="['input', detailsProblems.discussionUrl ? 'err' : draft.discussionUrl.trim() ? 'ok' : '']" style="padding-right: 36px" placeholder="https://discord.com/..." />
          <span v-if="draft.discussionUrl.trim() && !detailsProblems.discussionUrl" class="suf"><AppIcon name="check" style="color: #1a9d45" /></span>
        </div>
        <span :class="['hint', detailsProblems.discussionUrl ? 'err' : '']">{{ detailsProblems.discussionUrl ?? "Optional. Where stakers can talk about this. Discord or a forum URL. Shown on the proposal page." }}</span>
      </div>

      <div class="field">
        <span class="lbl">Off-chain storage</span>
        <div v-if="draft.submission" class="upl">
          <span class="av md" style="background: var(--fg)"><AppIcon name="check" :size="14" /></span>
          <span class="fl1 fc"><span class="b t14">Stored</span><span class="muted t12 break">Description saved at <span class="addr">{{ draft.submission.descriptionLink }}</span></span></span>
        </div>
        <div v-else class="upl">
          <span class="av md" style="background: var(--muted-bg); color: var(--fg)"><AppIcon name="clock" :size="14" /></span>
          <span class="fl1 fc"><span class="b t14">Stored when you submit</span><span class="muted t12">Until then the text stays in this browser and you can edit all of it. Images are stored as soon as you add them.</span></span>
        </div>
        <span class="hint">The summary, the description and the discussion link are stored together by content ID, so they cannot change after people vote.</span>
      </div>
    </div>
  </div>
</template>
