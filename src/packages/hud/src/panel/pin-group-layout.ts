import type { Sizes } from "./workbench-preset.ts";

export type PinGroupPart = "globalPins" | "pinnedProjects";

const normalGap = 10;
const tightGap = 4;

// Dragging past the last row adds a gap which follows the content. Dragging
// above it sets a scrollable height limit. Folding a group must not leave
// behind a hole the size of all its formerly visible rows.
export function pinGroupRange(
  part: PinGroupPart,
  content: number,
  sizes: Sizes,
) {
  const rows = Math.max(1, Math.round(content));
  const natural = rows + normalGap;
  const min = Math.min(rows, 62) + tightGap;
  const max = natural + 128;
  const saved = sizes[part];
  const original = sizes[`${part}Base`] ?? natural;
  // A small upward adjustment first consumes the space around the handle.
  // Keep that tight spacing when the number of rows changes.
  const wanted = !saved
    ? natural
    : saved >= original - (normalGap - tightGap)
      ? natural + (saved - original)
      : Math.min(saved, natural);
  const value = Math.max(min, Math.min(wanted, max));
  const gap = Math.min(normalGap, Math.max(tightGap, value - rows));
  return {
    min,
    max,
    value,
    gap,
    height: value - gap,
    basis: { [`${part}Base`]: natural },
  };
}
