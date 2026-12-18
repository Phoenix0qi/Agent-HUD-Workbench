import { sessionKey, type SessionPin } from "./session-pins.ts";

// "at" is only an actual completion (zero if none). A manual review flag
// must not look like a new completion and supersede a scheduled reminder.
export type Receipt = SessionPin & {
  at: number;
  seen: boolean;
  /** Acknowledged request awaiting the sidebar. Never persisted. */
  pendingRead?: boolean;
  markedAt?: number;
  codex?: {
    revision: string;
    previousRevision: string;
    visibleRevision?: string;
  };
};
export const prefix = "agenthud.workbench.receipt.";
export const day = 86_400_000;
export const activity = (r: Receipt) => r.markedAt ?? r.at;

export function same(a: Receipt | undefined, b: Receipt | undefined) {
  return (
    sameAction(a, b) &&
    a?.codex?.revision === b?.codex?.revision &&
    a?.codex?.previousRevision === b?.codex?.previousRevision &&
    a?.codex?.visibleRevision === b?.codex?.visibleRevision
  );
}

// Attaching the native acknowledgement does not change which action the
// user saw. A new completion or manual gesture does.
export function sameAction(a: Receipt | undefined, b: Receipt | undefined) {
  return (
    a === b ||
    !!(
      a &&
      b &&
      a.source === b.source &&
      a.id === b.id &&
      a.at === b.at &&
      a.seen === b.seen &&
      a.pendingRead === b.pendingRead &&
      a.markedAt === b.markedAt
    )
  );
}

// Keep both older formats. Only confirmed Codex actions carry additional
// opaque revision tokens, never a session object, title or message.
export function item(key: string, value: string | null): Receipt | undefined {
  if (!key.startsWith(prefix) || !value) return;
  try {
    const pair = JSON.parse(key.slice(prefix.length));
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      !pair.every((v) => typeof v === "string" && v.trim())
    )
      return;
    const [source, id] = pair;
    if (prefix + sessionKey({ source, id }) !== key) return;
    const raw = JSON.parse(value);
    if (Number.isSafeInteger(raw) && raw !== 0)
      return { source, id, at: Math.abs(raw), seen: raw < 0 };
    if (
      !Array.isArray(raw) ||
      (raw.length !== 2 && raw.length !== 4 && raw.length !== 5) ||
      !Number.isSafeInteger(raw[0]) ||
      !Number.isSafeInteger(raw[1]) ||
      raw[0] < 0 ||
      !raw[1]
    )
      return;
    const receipt: Receipt = {
      source,
      id,
      at: raw[0],
      seen: raw[1] < 0,
      markedAt: Math.abs(raw[1]),
    };
    if (
      source === "codex" &&
      typeof raw[2] === "string" &&
      raw[2] &&
      typeof raw[3] === "string"
    ) {
      receipt.codex = { revision: raw[2], previousRevision: raw[3] };
      if (typeof raw[4] === "string") receipt.codex.visibleRevision = raw[4];
    }
    return receipt;
  } catch {
    /* Ignore damaged records. */
  }
}

export function encodeReceipt(row: Receipt) {
  const signed = row.seen ? -activity(row) : activity(row);
  if (row.markedAt === undefined) return String(signed);
  const fields: (number | string)[] = [row.at, signed];
  if (row.codex) {
    fields.push(row.codex.revision, row.codex.previousRevision);
    if (row.codex.visibleRevision) fields.push(row.codex.visibleRevision);
  }
  return JSON.stringify(fields);
}
