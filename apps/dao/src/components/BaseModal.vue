<script setup lang="ts">
// A dialog: it traps focus, closes on Escape and gives focus back to
// whatever opened it.
import { onBeforeUnmount, onMounted, ref } from "vue";

const props = withDefaults(
  defineProps<{ label: string; wide?: boolean; full?: boolean; dismissible?: boolean }>(),
  { wide: false, full: false, dismissible: true },
);
const emit = defineEmits<{ close: [] }>();

const FOCUSABLE = 'a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])';
const dialog = ref<HTMLElement | null>(null);
let previouslyFocused: Element | null = null;

const focusable = () =>
  Array.from(dialog.value?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);

const onKeydown = (event: KeyboardEvent) => {
  if (event.key === "Escape" && props.dismissible) {
    emit("close");
    return;
  }
  if (event.key !== "Tab") return;
  const elements = focusable();
  if (elements.length === 0) return;
  const first = elements[0];
  const last = elements[elements.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
};

onMounted(() => {
  previouslyFocused = document.activeElement;
  (focusable()[0] ?? dialog.value)?.focus();
});
onBeforeUnmount(() => {
  if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus();
});
</script>

<template>
  <Teleport to="body">
    <div :class="['page overlay', full ? 'overlay-full' : '']" style="background: oklch(0.145 0 0 / 0.55)" @click.self="dismissible && emit('close')">
      <div
        ref="dialog"
        :class="['modal', wide ? 'modal-wide' : '', full ? 'modal-full' : '']"
        role="dialog"
        aria-modal="true"
        :aria-label="label"
        tabindex="-1"
        @keydown="onKeydown"
      >
        <slot />
      </div>
    </div>
  </Teleport>
</template>
