import { useSyncExternalStore } from "react";
import { sessionLocation, type SessionLocation } from "../project-path.ts";
import { finishLocating } from "./session-find.ts";
import { releaseReminderLock } from "./workbench-layout.ts";
import type {
  InspectSendResult,
  InspectTarget,
  Session,
} from "@agent-hud/protocol";

type ChatIdentity = Pick<Session, "id" | "source" | "title" | "titleHint"> &
  SessionLocation;
type SessionMeter = Partial<Pick<Session, "tokens" | "usage">>;
export type Ancestor = Pick<Session, "source" | "id" | "title"> &
  SessionMeter &
  SessionLocation;
type SelectableSession = ChatIdentity &
  SessionMeter &
  Partial<Pick<Session, "updatedAt">>;
export type InlineSessionSelection =
  | ({
      kind: "session";
      arrival?: number;
      ancestors?: readonly Ancestor[];
    } & ChatIdentity &
      SessionMeter)
  | { kind: "new"; folder?: string; label?: string; preferredClient?: string };

export const sessionTokenKinds = [
  "input",
  "output",
  "reasoning",
  "cacheRead",
  "cacheWrite",
] as const;
export function validTokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
export function sessionTokenBreakdown({ tokens, usage }: SessionMeter) {
  if (!usage || !validTokenCount(tokens) || usage.total !== tokens) return;
  if (!sessionTokenKinds.every((key) => validTokenCount(usage[key]))) return;
  if (sessionTokenKinds.reduce((sum, key) => sum + usage[key], 0) !== tokens)
    return;
  const { input, output, reasoning, cacheRead, cacheWrite, total } = usage;
  return { input, output, reasoning, cacheRead, cacheWrite, total };
}

export { deliverySummary, receiptText } from "./chat-delivery.ts";

// Each screen has its own HUD webview. Keep unsent words in this window's
// memory while the user moves among rows, including when the panel closes.
let selected: InlineSessionSelection | null = null;
let selectedMeterAt = 0;
let selectedMeterRevision: number | undefined;
const selectionListeners = new Set<() => void>();
const subscribeSelection = (notify: () => void) => {
  selectionListeners.add(notify);
  return () => {
    selectionListeners.delete(notify);
  };
};
export const getInlineSessionSelection = () => selected;
export const useInlineSessionSelection = () =>
  useSyncExternalStore(subscribeSelection, getInlineSessionSelection);

function select(item: InlineSessionSelection | null) {
  selected = item;
  finishLocating(item?.kind === "session" ? item : undefined);
  if (!item) releaseReminderLock();
  selectionListeners.forEach((notify) => notify());
}
export function openInlineSession(
  {
    id,
    source,
    title,
    project,
    cwd,
    titleHint,
    desktopProject,
    projectLabel,
    projectless,
    tokens,
    usage,
    updatedAt,
  }: SelectableSession,
  arrival?: number,
  ancestors?: readonly Ancestor[],
) {
  selectedMeterAt = Date.parse(updatedAt ?? "") || 0;
  selectedMeterRevision = undefined;
  const breakdown = sessionTokenBreakdown({ tokens, usage });
  select({
    kind: "session",
    ...(arrival && { arrival }),
    ...(ancestors?.length && { ancestors }),
    id,
    source,
    title,
    ...(project && { project }),
    ...(cwd && { cwd }),
    ...(titleHint && { titleHint }),
    ...(desktopProject && { desktopProject }),
    ...(projectLabel && { projectLabel }),
    ...(projectless && { projectless }),
    ...(validTokenCount(tokens) && { tokens }),
    ...(breakdown && { usage: breakdown }),
  });
}

/** Rows from a cached list can predate the current snapshot. A parent's last
 * event also need not advance when its children's usage changes. */
export function listedSessionMeter(
  selected: Pick<Session, "source" | "id">,
  rows: readonly Session[],
  snapshotRows: readonly Session[],
  rowsRevision?: number,
  snapshotRevision?: number,
) {
  const matches = (row: Session) =>
    row.id === selected.id && row.source === selected.source;
  const listed = rows.find(matches);
  const current = snapshotRows.find(matches);
  if (!listed) return current;
  if (!current) return listed;
  if (
    rowsRevision != null &&
    snapshotRevision != null &&
    rowsRevision !== snapshotRevision
  )
    return rowsRevision > snapshotRevision ? listed : current;
  return (Date.parse(listed.updatedAt) || 0) >
    (Date.parse(current.updatedAt) || 0)
    ? listed
    : current;
}

/** A project move can leave both the event time and the token totals
 * untouched. Keep the open chat keyed by source and ID, including its draft. */
export function syncInlineSessionUsage(
  rows: readonly Session[],
  revision?: number,
) {
  const current = selected;
  if (current?.kind !== "session") return;
  const row = rows.find(
    (s) => s.id === current.id && s.source === current.source,
  );
  if (!row) return;
  const at = Date.parse(row.updatedAt) || 0;
  if (at < selectedMeterAt) return;
  if (
    revision !== undefined &&
    selectedMeterRevision !== undefined &&
    revision < selectedMeterRevision
  )
    return;
  selectedMeterAt = at;
  if (revision !== undefined) selectedMeterRevision = revision;
  const tokens = validTokenCount(row.tokens) ? row.tokens : undefined;
  const usage =
    !row.usage && current.tokens === tokens
      ? current.usage
      : sessionTokenBreakdown(row);
  const moved =
    (current.project ?? null) !== (row.project ?? null) ||
    (current.cwd ?? null) !== (row.cwd ?? null) ||
    current.projectLabel !== row.projectLabel ||
    !!current.projectless !== !!row.projectless ||
    current.desktopProject?.projectLabel !== row.desktopProject?.projectLabel;
  if (
    (!current.arrival || !row.title?.trim() || row.title === current.title) &&
    !moved &&
    current.tokens === tokens &&
    sessionTokenKinds.every((k) => usage?.[k] === current.usage?.[k])
  )
    return;
  select({
    ...current,
    ...(current.arrival && row.title?.trim() && { title: row.title }),
    ...(moved && sessionLocation(row)),
    tokens,
    usage,
  });
}
export const openNewInlineSession = () => select({ kind: "new" });
export function openProjectSession(
  folder: string,
  label: string,
  preferredClient?: string,
) {
  select({ kind: "new", folder, label, preferredClient });
}
export const closeInlineSession = () => select(null);
export function toggleInlineSession(session: SelectableSession) {
  if (
    selected?.kind === "session" &&
    selected.id === session.id &&
    selected.source === session.source
  )
    closeInlineSession();
  else openInlineSession(session);
}

type Entry = {
  text: string;
  goalSet?: boolean;
  sending: boolean;
  result: InspectSendResult | null;
};
const empty: Entry = { text: "", sending: false, result: null };
const drafts = new Map<string, Entry>();
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
};

export function chatDraftKey(target: InspectTarget) {
  return JSON.stringify(
    target.kind === "session"
      ? ["session", target.client, target.sessionId]
      : ["new", target.client, target.folder],
  );
}

// A plain boolean membership change should refresh the queue. Typing the
// rest of a sentence must never query or re-sort the session index.
let draftKeys: { source: string; id: string }[] = [];
export function useDraftSessions() {
  return useSyncExternalStore(subscribe, () => draftKeys);
}
function syncDraftKeys(key: string, hasText: boolean) {
  if (!key.startsWith('["session",')) return;
  try {
    const [, source, id] = JSON.parse(key);
    if (!source || !id) return;
    const here = (v: { source: string; id: string }) =>
      v.source === source && v.id === id;
    if (hasText !== draftKeys.some(here))
      draftKeys = hasText
        ? [{ source, id }, ...draftKeys]
        : draftKeys.filter((r) => !here(r));
  } catch {
    /* Unknown draft destination. */
  }
}
export function useChatDraft(key: string) {
  return useSyncExternalStore(subscribe, () => drafts.get(key) ?? empty);
}

function update(key: string, value: Entry) {
  if (!value.text && !value.result && !value.sending) drafts.delete(key);
  else drafts.set(key, value);
  syncDraftKeys(key, Boolean(value.text.trim()));
  listeners.forEach((notify) => notify());
}

export function setDraftText(key: string, text: string) {
  const old = drafts.get(key) ?? empty;
  if (!old.sending)
    update(key, {
      ...old,
      text,
      result: old.result?.state === "uncertain" ? old.result : null,
    });
}

/** The first message can be typed before any start targets are known. Keep
 * both drafts if this destination already has words or an outstanding receipt. */
export function bindNewDraft(unaddressed: string, destination: string) {
  const prior = drafts.get(unaddressed);
  if (
    !prior ||
    (!prior.text && !prior.sending && prior.result?.state !== "uncertain")
  )
    return destination;
  if (drafts.has(destination) || prior.sending || prior.result)
    return unaddressed;
  drafts.delete(unaddressed);
  update(destination, prior);
  return destination;
}

export function clearDeliveryNotice(key: string) {
  const old = drafts.get(key);
  if (old && !old.sending) update(key, { ...old, result: null });
}

export function helperBlocked(reason?: string | null) {
  return (
    reason?.includes(
      "Windows is ending the session; the helper program was not started",
    ) === true
  );
}

export async function submitDraft(
  target: InspectTarget,
  send: (target: InspectTarget, text: string) => Promise<InspectSendResult>,
  key = chatDraftKey(target),
) {
  const entry = drafts.get(key);
  if (
    !entry?.text.trim() ||
    entry.sending ||
    entry.result?.state === "uncertain"
  )
    return;
  update(key, { ...entry, sending: true, result: null });
  let result: InspectSendResult;
  try {
    result = await send(target, entry.text);
  } catch (error) {
    // The connection may drop after delivery. Keep the draft and require
    // someone to check the transcript before they can submit it again.
    const reason = String(error);
    result = { state: helperBlocked(reason) ? "refused" : "uncertain", reason };
  }
  const accepted = ["taken", "started", "queued"].includes(result.state);
  update(key, {
    text: accepted ? "" : entry.text,
    sending: false,
    result,
    goalSet: result.state === "taken" && /^\s*\/goal\s/i.test(entry.text),
  });
  return result;
}
