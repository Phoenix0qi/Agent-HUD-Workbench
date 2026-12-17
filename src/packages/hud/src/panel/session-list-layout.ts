import { startupLayout } from "./workbench-preset.ts";
import { useSyncExternalStore } from "react";

// Both the live panel and the native window's measuring copy must see the
// same height change. This preference belongs to the current HUD webview.
let expanded = startupLayout?.expanded ?? false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function useSessionListExpanded() {
  return useSyncExternalStore(subscribe, () => expanded);
}
export function toggleSessionListExpanded() {
  expanded = !expanded;
  listeners.forEach((listener) => listener());
}

export const SESSION_NORMAL_SHARE = 0.44;
export const SESSION_EXPANDED_SHARE = 0.68;
export const sessionListShare = (large: boolean) =>
  large ? SESSION_EXPANDED_SHARE : SESSION_NORMAL_SHARE;
