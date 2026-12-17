import type { PanelLayout, Snapshot } from "@agent-hud/protocol";
import { agentArtworkKey, agentVendorName } from "./agent-artwork.ts";

const defaults = ["openai", "claude", "hermes", "deepseek"];
const blockAgent = (id: string) => agentArtworkKey(id.replace(/^api:/, ""));

/** Empty in older profiles means the workbench's default four. A saved
 * selection stays available even while a client is uninstalled or offline. */
export function selectedWorkbenchAgents(layout: PanelLayout): string[] {
  const saved = [
    ...new Set((layout.hud?.agents ?? []).map(agentArtworkKey).filter(Boolean)),
  ];
  const selected = saved.length ? saved : defaults;
  // Settings and MCP both rank by native panel block ID. Selected agents
  // without a ranked block retain their relative order after the ranked ones.
  const ranked = (layout.order ?? [])
    .map(blockAgent)
    .filter((key) => selected.includes(key));
  return [...new Set([...ranked, ...selected])];
}

/** Convert agent order back to native quota/balance block IDs, leaving
 * unselected agents' and custom blocks' positions intact. */
export function workbenchBlockOrder(
  snapshot: Snapshot,
  layout: PanelLayout,
  agents: string[],
): string[] {
  const groups = new Map(agents.map((key) => [key, new Set<string>()]));
  const existing = layout.order ?? [];
  for (const id of [
    ...existing,
    ...snapshot.quotas.map((q) => q.vendor),
    ...snapshot.billing.map((b) => `api:${b.vendor}`),
  ]) {
    groups.get(blockAgent(id))?.add(id);
  }
  const fallbacks: Record<string, string> = {
    openai: "codex",
    deepseek: "api:deepseek",
  };
  const ordered = [...groups].flatMap(([key, ids]) =>
    ids.size
      ? [...ids]
      : [Object.hasOwn(fallbacks, key) ? fallbacks[key] : key],
  );
  let index = 0;
  const order = existing.flatMap((id) => {
    if (!groups.has(blockAgent(id))) return [id];
    return index < ordered.length ? [ordered[index++]] : [];
  });
  return [...order, ...ordered.slice(index)];
}

export function workbenchAgentOptions(snapshot: Snapshot, layout: PanelLayout) {
  const options = new Map<string, string>();
  const add = (id: string, name = id) => {
    const key = agentArtworkKey(id);
    if (!key || options.has(key)) return;
    const known = agentVendorName(key);
    options.set(key, known === key ? name : known);
  };
  defaults.forEach((id) => add(id));
  snapshot.providers.forEach((p) => add(p.id, p.name));
  snapshot.clients?.forEach((c) => add(c.agent, c.groupName || c.name));
  snapshot.quotas.forEach((q) => add(q.vendor));
  snapshot.billing.forEach((b) => add(b.vendor));
  layout.hud?.agents?.forEach((id) => add(id));
  return [...options].map(([key, name]) => ({
    key,
    name,
    preferred: defaults.includes(key),
  }));
}

export function toggleWorkbenchAgent(
  layout: PanelLayout,
  key: string,
): PanelLayout {
  const shown = selectedWorkbenchAgents(layout);
  const next = shown.includes(key)
    ? shown.filter((s) => s !== key)
    : [...shown, key];
  if (!next.length) return layout;
  return { ...layout, hud: { ...layout.hud, agents: next } };
}
