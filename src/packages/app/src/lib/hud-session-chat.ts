import { invoke, isTauri } from "@tauri-apps/api/core";
import type { SessionChatServices } from "@agent-hud/hud/PanelContext";

function nativeReceipts() {
  try {
    return new BroadcastChannel("agent-hud.local.chat-receipts.v1");
  } catch {
    return undefined;
  }
}

export const hudSessionChat: SessionChatServices | undefined = isTauri()
  ? {
      receipts: nativeReceipts(),
      setCodexReadState: (id, read, expectedRevision) =>
        invoke("hud_session_chat", {
          request: { method: "setCodexReadState", id, read, expectedRevision },
        }),
      verifyQuestion: (id, session, key, afterOpen) =>
        invoke("hud_session_chat", {
          request: { method: "verifyQuestion", id, session, key, afterOpen },
        }),
      createProject: (folder, label) =>
        invoke("hud_session_chat", {
          request: { method: "createProject", folder, label },
        }),
      openBrowser: async () => {
        await invoke("browser_console", { action: "open" });
      },
      targets: (id, client, startsOnly) =>
        invoke("hud_session_chat", {
          request: {
            method: "targets",
            ...(startsOnly && { startsOnly }),
            ...(id && client ? { id, client } : {}),
          },
        }),
      read: (id, client, cursor, before, includeProgress) =>
        invoke("hud_session_chat", {
          request: {
            method: "read",
            id,
            client,
            cursor,
            before,
            includeProgress,
          },
        }),
      send: (target, text, queueOnly) =>
        invoke("hud_session_chat", {
          request: {
            method: "send",
            target,
            text,
            ...(queueOnly && { queueOnly }),
          },
        }),
    }
  : undefined;
