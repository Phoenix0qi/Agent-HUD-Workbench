import { useSyncExternalStore } from "react";

import {
  startupLayout,
  screenKey,
  readSizes,
  writePreset,
  type Part,
  type Sizes,
  type LayoutPreset,
} from "./workbench-preset.ts";
export { parts, readSizes, type Part, type Sizes } from "./workbench-preset.ts";

type Layout = {
  saved: Sizes;
  sizes: Sizes;
  active?: Part;
  customWidth?: number;
  preset?: LayoutPreset;
  locked: boolean;
  answering?: boolean;
};
const key = "agenthud.workbench.sizes." + screenKey;
function read() {
  try {
    return readSizes(localStorage.getItem(key));
  } catch {
    return {};
  }
}
const initial = startupLayout?.sizes ?? read();
let current: Layout = {
  saved: initial,
  sizes: initial,
  locked: false,
  preset: startupLayout,
};
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
function publish(patch: Partial<Layout>) {
  current = { ...current, ...patch };
  listeners.forEach((fn) => fn());
}
export function useWorkbench() {
  return useSyncExternalStore(subscribe, () => current);
}
// Opening a client's own question changes the foreground window. Keep the
// card visible until its check completes, even across a pointer departure.
let pendingAnswers = 0;
export function holdWhileAnswering() {
  if (++pendingAnswers === 1) publish({ answering: true });
  return () => {
    if (--pendingAnswers === 0) publish({ answering: false });
  };
}
export function setCustomWidth(customWidth: number) {
  if (current.customWidth !== customWidth) publish({ customWidth });
}
// Hold a jump across the shell's resize. A manual lock belongs to the user
// and survives closing this chat. Explicit unlock always wins.
let reminderLock = false;
// Read at the end of the asynchronous navigation. Only a lock the user
// chose should keep the panel in front of the window they just opened.
export function isPanelManuallyLocked() {
  return current.locked && !reminderLock;
}
export function holdForReminder() {
  if (current.locked) return;
  reminderLock = true;
  publish({ locked: true });
}
export function releaseReminderLock() {
  if (reminderLock) lockPanel(false);
}
export function lockPanel(locked: boolean) {
  reminderLock = false;
  if (current.locked !== locked) publish({ locked });
}
export const clampSize = (n: number, min: number, max: number) =>
  Math.max(
    1,
    Math.min(Math.floor(max), Math.max(Math.ceil(min), Math.round(n))),
  );
/** When a centred panel touches a screen edge, only the other edge can
 * move. Invert the grip's distance from the dock centre across both regimes. */
export function draggedSize(size: number, delta: number, centerRoom?: number) {
  if (centerRoom === undefined) return size + delta;
  const distance = Math.max(size / 2, size - centerRoom) + delta;
  return Math.min(2 * distance, distance + centerRoom);
}
export type SplitBasis = Pick<
  Sizes,
  "conversation" | "splitBase" | "globalPinsBase" | "pinnedProjectsBase"
>;
export function previewSize(active: Part, pixels: number, basis?: SplitBasis) {
  if (current.active === active && current.sizes[active] === pixels) return;
  publish({ active, sizes: { ...current.saved, ...basis, [active]: pixels } });
}
export function cancelSize(part: Part) {
  if (current.active === part)
    publish({ sizes: current.saved, active: undefined });
}
function commit(saved: Sizes) {
  publish({ saved, sizes: saved, active: undefined });
  try {
    if (Object.keys(saved).length)
      localStorage.setItem(key, JSON.stringify(saved));
    else localStorage.removeItem(key);
  } catch {}
}
export function setSize(part: Part, n?: number, basis?: SplitBasis) {
  const saved = { ...current.saved, ...basis };
  if (part === "width" || part === "conversation") {
    delete saved.columns;
    if (!basis?.splitBase || !n) delete saved.splitBase;
  }
  if (!n && (part === "globalPins" || part === "pinnedProjects"))
    delete saved[`${part}Base`];
  if (n === undefined) delete saved[part];
  else saved[part] = Math.round(n);
  commit(saved);
}
export function resetSizes() {
  commit({});
}

export function setPreset(preset?: LayoutPreset) {
  if (!writePreset(preset)) return false;
  publish({ preset });
  return true;
}
export function restoreSplits(preset: LayoutPreset) {
  commit(preset.sizes);
  window.dispatchEvent(
    new CustomEvent("agenthud-restore-width", { detail: preset.chatWidth }),
  );
}
