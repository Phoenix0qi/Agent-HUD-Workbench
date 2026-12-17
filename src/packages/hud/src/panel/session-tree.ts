import type { Session } from "@agent-hud/protocol";

// Never infer parentage from a title or display a child from another provider.
// A stale page or malformed cyclic log must not open an unrelated transcript.
export function directChildren(
  path: readonly Session[],
  items: readonly Session[],
) {
  const parent = path.at(-1);
  if (!parent) return [];
  const ids = new Set(path.map((item) => item.id));
  return items.filter((item) => {
    if (
      !item.id ||
      item.source !== parent.source ||
      item.parentId !== parent.id ||
      ids.has(item.id)
    )
      return false;
    ids.add(item.id);
    return true;
  });
}
