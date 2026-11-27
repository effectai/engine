// Toasts. Success clears after 5 seconds. Errors stay until dismissed.

import { reactive } from "vue";

export type ToastKind = "success" | "error" | "progress";
export type Toast = { id: number; kind: ToastKind; title: string; message: string };

const SUCCESS_LIFETIME_MILLISECONDS = 5000;

export const toastState = reactive({ toasts: [] as Toast[] });
let nextToastId = 1;

export const dismissToast = (toastId: number) => {
  toastState.toasts = toastState.toasts.filter((toast) => toast.id !== toastId);
};

export const showToast = (kind: ToastKind, title: string, message = "") => {
  const toast: Toast = { id: nextToastId++, kind, title, message };
  toastState.toasts = [...toastState.toasts, toast];
  if (kind === "success") {
    setTimeout(() => dismissToast(toast.id), SUCCESS_LIFETIME_MILLISECONDS);
  }
  return toast.id;
};
