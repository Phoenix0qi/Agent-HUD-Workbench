import type { InspectStart } from "@agent-hud/protocol";
import { projectKey } from "../project-path.ts";

export function matchFolder(offer: InspectStart, root: string) {
  if (!root) return offer.withoutFolder ? "" : undefined;
  return (
    offer.folders.find((path) => path === root) ??
    offer.folders.find((path) => projectKey(path) === projectKey(root))
  );
}

// Explicit project launches must never fall back to the first recent folder.
export function chooseStart(
  offers: InspectStart[],
  preferred: string,
  preferredClient?: string,
  scoped = false,
) {
  const root = preferred === "__unassigned__" ? "" : preferred;
  const exact = scoped || !!preferred;
  const ranked = [
    ...new Set([preferredClient, "codex", ...offers.map((s) => s.client)]),
  ];
  const sorted = ranked
    .map((c) => offers.find((s) => s.client === c))
    .filter((s): s is InspectStart => !!s);
  const offer = exact
    ? (sorted.find((s) => matchFolder(s, root) !== undefined) ?? sorted[0])
    : sorted[0];
  if (!offer) return { client: "", folder: root };
  const folder = exact
    ? (matchFolder(offer, root) ?? root)
    : offer.withoutFolder
      ? ""
      : (offer.folders[0] ?? "");
  return { client: offer.client, folder };
}
