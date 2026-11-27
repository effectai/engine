<script setup lang="ts">
import { ref } from "vue";

import { copyText } from "../composables/useUi";
import { getExplorerUrl, useAppConfig } from "../config";
import { shortenAddress } from "../lib/format";
import AppIcon from "./AppIcon.vue";

const props = withDefaults(
  defineProps<{ value: string; copy?: boolean; link?: boolean; full?: boolean }>(),
  { copy: false, link: false, full: false },
);
const config = useAppConfig();
const wasCopied = ref(false);
const onCopy = async () => {
  wasCopied.value = await copyText(props.value);
  setTimeout(() => (wasCopied.value = false), 1500);
};
</script>

<template>
  <span class="f ac g6">
    <a
      v-if="link"
      class="addr"
      :href="getExplorerUrl(config, 'address', value)"
      target="_blank"
      rel="noopener noreferrer"
      :title="value"
      >{{ full ? value : shortenAddress(value) }}</a
    >
    <span v-else class="addr break" :title="value">{{ full ? value : shortenAddress(value) }}</span>
    <button v-if="copy" type="button" class="icon-btn" :aria-label="wasCopied ? 'Copied' : 'Copy address'" @click="onCopy">
      <AppIcon :name="wasCopied ? 'check' : 'copy'" :size="14" />
    </button>
  </span>
</template>
