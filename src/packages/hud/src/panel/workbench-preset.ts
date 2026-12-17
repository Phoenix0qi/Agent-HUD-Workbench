import { validScale, type TextScale } from "./text-scale.ts";
import type { SessionFilter } from "./session-find.ts";

export const parts = [
  "columns",
  "conversation",
  "splitBase",
  "stack",
  "composer",
  "sessions",
  "globalPins",
  "globalPinsBase",
  "pinnedProjects",
  "pinnedProjectsBase",
  "quota",
  "chart",
  "height",
  "width",
] as const;
export type Part = (typeof parts)[number];
export type Sizes = Partial<Record<Part, number>>;

export type LayoutPreset = {
  version: 1;
  textScale?: TextScale;
  sizes: Sizes;
  chatWidth: number;
  expanded: boolean;
  filter: SessionFilter;
  browseAll: boolean;
  pinsCollapsed: boolean;
};

export const screenKey =
  typeof location === "undefined"
    ? ""
    : (new URLSearchParams(location.search).get("screen") ?? "default");
const key = "agenthud.workbench.startup.v1." + screenKey;

export function readSizes(input: string | null): Sizes {
  const result: Sizes = {};
  try {
    const saved = JSON.parse(input ?? "{}");
    for (const part of parts) {
      const n = saved?.[part];
      if (Number.isSafeInteger(n) && n > 0 && n <= 32768) result[part] = n;
    }
  } catch {}
  return result;
}

// Only committed geometry and display preferences belong here. In particular
// never serialize the live find state, focus, a selected session or draft.
export function parsePreset(input: string | null): LayoutPreset | undefined {
  try {
    const data = JSON.parse(input ?? "null");
    if (
      data?.version !== 1 ||
      !data.sizes ||
      typeof data.sizes !== "object" ||
      Array.isArray(data.sizes)
    )
      return;
    return {
      version: 1,
      ...(validScale(data.textScale) && {
        textScale: validScale(data.textScale),
      }),
      sizes: readSizes(JSON.stringify(data.sizes)),
      chatWidth:
        Number.isSafeInteger(data.chatWidth) &&
        data.chatWidth > 0 &&
        data.chatWidth <= 32768
          ? data.chatWidth
          : 0,
      expanded: data.expanded === true,
      filter: ["all", "unread", "running", "waiting", "dispatch"].includes(
        data.filter,
      )
        ? data.filter
        : "all",
      browseAll: data.browseAll === true,
      pinsCollapsed: data.pinsCollapsed === true,
    };
  } catch {
    return;
  }
}
export function readPreset() {
  try {
    return parsePreset(localStorage.getItem(key));
  } catch {
    return;
  }
}
export function writePreset(value?: LayoutPreset): boolean {
  try {
    if (!value) {
      localStorage.removeItem(key);
      return localStorage.getItem(key) === null;
    }
    const cleaned = parsePreset(JSON.stringify(value));
    if (!cleaned) return false;
    const raw = JSON.stringify(cleaned);
    localStorage.setItem(key, raw);
    return localStorage.getItem(key) === raw;
  } catch {
    return false;
  }
}
export const startupLayout = readPreset();
