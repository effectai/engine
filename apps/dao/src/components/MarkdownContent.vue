<script setup lang="ts">
import { computed } from "vue";

import { useAppConfig } from "../config";
import { renderMarkdown } from "../lib/markdown";

const props = defineProps<{ source: string }>();
const config = useAppConfig();
const html = computed(() => renderMarkdown(props.source, config.description.gatewayUrl));
</script>

<template>
  <!-- The HTML is sanitized in renderMarkdown. -->
  <div class="prose break" v-html="html"></div>
</template>
