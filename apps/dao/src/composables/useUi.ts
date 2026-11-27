// Small pieces of interface state shared across the app.

import { onBeforeUnmount, onMounted, reactive, ref } from "vue";

/** At this width and below the app uses its mobile layout. */
const MOBILE_QUERY = "(max-width: 760px)";

const isMobile = ref(
  typeof window !== "undefined" && window.matchMedia(MOBILE_QUERY).matches,
);
if (typeof window !== "undefined") {
  window
    .matchMedia(MOBILE_QUERY)
    .addEventListener("change", (event) => (isMobile.value = event.matches));
}

export const useIsMobile = () => isMobile;

export const uiState = reactive({
  isConnectModalOpen: false,
  isMobileMenuOpen: false,
});

export const openConnectModal = () => {
  uiState.isConnectModalOpen = true;
};

export const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

/** Closes a popover when a click lands outside of it. */
export const useClickOutside = (
  getElement: () => HTMLElement | null,
  onOutside: () => void,
) => {
  const handleClick = (event: MouseEvent) => {
    const element = getElement();
    if (element && !element.contains(event.target as Node)) onOutside();
  };
  onMounted(() => document.addEventListener("click", handleClick, true));
  onBeforeUnmount(() => document.removeEventListener("click", handleClick, true));
};
