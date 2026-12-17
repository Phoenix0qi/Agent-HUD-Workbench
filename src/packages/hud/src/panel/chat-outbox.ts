import { useSyncExternalStore } from "react";
import type {
  InspectSendResult,
  InspectSessionRow,
  InspectTarget,
  SessionMessage,
} from "@agent-hud/protocol";
import type { SessionChatServices } from "../PanelContext";
import { invalidateTail } from "./chat-tail-cache.ts";

type Receipt = {
  token: string;
  id: string;
  source: string;
  sent: number;
  text: string;
  queued: boolean;
};
export type Queue = InspectSessionRow["queuedInputs"];
const empty: Receipt[] = [];
const key = (source: string, id: string) => JSON.stringify([source, id]);
const normalize = (text: string) => text.replace(/\r\n?/g, "\n").trim();

// The source may persist an accepted message seconds later or after the
// current turn. A waiting row is only a visual receipt. It never issues
// commands, writes a transcript, or turns a lost acknowledgement into success.
export class ChatOutbox {
  private rows = new Map<string, Receipt[]>();
  private consumed = new Set<string>();
  private listeners = new Set<() => void>();
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };
  get(source: string, id: string) {
    return this.rows.get(key(source, id)) ?? empty;
  }
  private notify() {
    for (const listener of this.listeners) listener();
  }
  insert(row: Receipt) {
    const address = key(row.source, row.id);
    const old = this.get(row.source, row.id);
    if (old.some((saved) => saved.token === row.token)) return;
    this.rows.delete(address);
    this.rows.set(address, [...old, row].slice(-12));
    // Bound both the number of conversations and the actual text retained.
    let count = 0;
    for (const [address, rows] of [...this.rows].reverse()) {
      const kept = [...rows]
        .reverse()
        .filter((row) => (count += row.text.length) <= 512 * 1024)
        .reverse();
      if (!kept.length) this.rows.delete(address);
      else if (kept.length < rows.length) this.rows.set(address, kept);
    }
    while (this.rows.size > 16)
      this.rows.delete(this.rows.keys().next().value!);
    this.notify();
  }
  // Consume each stored prompt at most once, including when two identical
  // replies were sent back-to-back or the progress toggle changes.
  pending(
    source: string,
    id: string,
    messages: readonly SessionMessage[],
    commit = false,
    queue?: Queue,
  ) {
    const address = key(source, id);
    const old = this.get(source, id);
    const actual: Receipt[] = (queue ?? []).map((row) => ({
      id,
      source,
      token: "queue:" + row.id,
      text: row.text,
      sent: row.queuedAt,
      queued: true,
    }));
    if (!old.length) return actual;
    const matches = new Set<string>();
    const claimed = new Set<string>();
    const keep = old.filter((row) => {
      const queued = queue?.find(
        (item) =>
          !claimed.has(item.id) &&
          (item.receipt === row.token ||
            (row.queued &&
              !row.token.startsWith("agent-hud:") &&
              item.queuedAt >= row.sent &&
              normalize(item.text) === normalize(row.text))),
      );
      // The original window now owns this entry. Its edits, cancellation
      // and queue order supersede the provisional receipt on this machine.
      if (queued) {
        claimed.add(queued.id);
        return false;
      }
      for (const message of messages) {
        if (!message.isPrompt || !message.text || !message.timestamp) continue;
        const at = Date.parse(message.timestamp);
        if (
          !Number.isFinite(at) ||
          at < row.sent ||
          normalize(message.text) !== normalize(row.text)
        )
          continue;
        const identity = JSON.stringify([
          address,
          message.id,
          message.timestamp,
        ]);
        if (this.consumed.has(identity) || matches.has(identity)) continue;
        matches.add(identity);
        return false;
      }
      return true;
    });
    if (commit && (matches.size || claimed.size)) {
      for (const identity of matches) this.consumed.add(identity);
      while (this.consumed.size > 256)
        this.consumed.delete(this.consumed.values().next().value!);
      if (keep.length) this.rows.set(address, keep);
      else this.rows.delete(address);
      this.notify();
    }
    return actual.length ? [...actual, ...keep] : keep;
  }
}

const stores = new WeakMap<SessionChatServices, ChatOutbox>();
function outbox(service: SessionChatServices) {
  let store = stores.get(service);
  if (!store) {
    store = new ChatOutbox();
    stores.set(service, store);
  }
  return store;
}

export function acceptedReceipt(
  target: InspectTarget,
  text: string,
  result: InspectSendResult,
  sent: number,
): Receipt | undefined {
  if (
    !["taken", "queued", "started"].includes(result.state) ||
    /^\s*\/goal\s/i.test(text)
  )
    return;
  const id = target.kind === "session" ? target.sessionId : result.sessionId;
  if (!id || (result.sessionId && result.sessionId !== id) || !text.trim())
    return;
  return {
    source: target.client,
    id,
    text,
    sent,
    queued: result.state === "queued",
    token: result.queueReceipt || crypto.randomUUID(),
  };
}

export function noteDelivery(
  service: SessionChatServices,
  target: InspectTarget,
  text: string,
  result: InspectSendResult,
  sent: number,
) {
  const row = acceptedReceipt(target, text, result, sent);
  if (!row) return;
  invalidateTail(service, row.source, row.id);
  outbox(service).insert(row);
  // Only the native HUD and its local workbench opt in, on the same origin.
  // Drafts and uncertain attempts never leave the composing WebView.
  try {
    service.receipts?.postMessage(row);
  } catch {
    /* Single-window mode. */
  }
}

export function connectReceipts(service: SessionChatServices) {
  const receive = ({ data }: MessageEvent<Receipt>) => {
    if (
      !data ||
      typeof data.source !== "string" ||
      typeof data.id !== "string" ||
      typeof data.text !== "string" ||
      !data.text.trim() ||
      data.text.length > 512 * 1024 ||
      typeof data.token !== "string" ||
      typeof data.queued !== "boolean" ||
      !Number.isSafeInteger(data.sent)
    )
      return;
    invalidateTail(service, data.source, data.id);
    outbox(service).insert(data);
  };
  service.receipts?.addEventListener("message", receive);
  return () => service.receipts?.removeEventListener("message", receive);
}

export function useChatReceipts(
  service: SessionChatServices,
  source: string,
  id: string,
) {
  const store = outbox(service);
  const rows = useSyncExternalStore(store.subscribe, () =>
    store.get(source, id),
  );
  return { store, rows };
}
