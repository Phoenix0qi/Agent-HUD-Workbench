import { useState, useSyncExternalStore } from "react";
import { contextTrigger, type MenuAnchor } from "./ContextMenu";
import { ProjectMenu } from "./ProjectMenu";
import { openProjectSession } from "./inline-session-state";
import { SquarePen, LoaderCircle, MailOpen, Undo2, X } from "lucide-react";
import type { SessionsResponse, Snapshot } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { usePanelServices } from "../PanelContext";
import { replyHistory } from "./reply-history";
import { projectReceipts, startProjectRead, undoMs } from "./project-read";
import "./project-read.css";

type Project = { key: string; label: string; path: string };
type Notice = {
  count: number;
  project: string;
  undo?: () => void;
  failed?: boolean;
  deferred?: boolean;
  syncFailed?: "desktop" | "local";
};
const listeners = new Set<() => void>();
let current: Notice | null = null;
let queuedFailure: Notice | null = null;
let pendingProject: string | null = null;
let timeout: ReturnType<typeof setTimeout> | undefined;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
function reserve(key: string | null) {
  pendingProject = key;
  listeners.forEach((listener) => listener());
}
function show(notice: Notice | null) {
  // Never let another thread's error take away the active undo button.
  if (notice?.syncFailed && current?.deferred) {
    queuedFailure = notice;
    return;
  }
  clearTimeout(timeout);
  current = notice ?? queuedFailure;
  queuedFailure = null;
  listeners.forEach((listener) => listener());
  if (current) timeout = setTimeout(() => show(null), undoMs);
}

export function showReadSyncFailure(desktop = false) {
  show({ project: "", count: 0, syncFailed: desktop ? "desktop" : "local" });
}

// Keep feedback outside the list so that clearing the last unread project
// doesn't remove the user's only way to undo.
export function ProjectReadNotice() {
  const t = useT();
  const notice = useSyncExternalStore(subscribe, () => current);
  if (!notice) return null;
  return (
    <div
      className="hud-project-notice"
      role="status"
      style={
        notice.syncFailed
          ? { whiteSpace: "normal", width: "max-content" }
          : undefined
      }
    >
      <span className="hud-project-notice-name" title={notice.project}>
        {notice.project}
      </span>
      <span>
        {notice.syncFailed === "desktop"
          ? t("Couldn’t sync with Codex.")
          : notice.syncFailed
            ? t("Marked in HUD. Couldn’t sync with Codex.")
            : notice.failed
              ? t("Could not mark as read")
              : notice.deferred
                ? t("Mark all in project as read") + " · " + notice.count
                : notice.count
                  ? t("Marked as read") + " " + notice.count
                  : t("Unread") + " 0"}
      </span>
      {notice.undo && (
        <button
          type="button"
          onClick={() => {
            notice.undo?.();
            show(null);
          }}
        >
          <Undo2 size={13} aria-hidden />
          {t("Undo")}
        </button>
      )}
      <button
        type="button"
        aria-label={t("Dismiss")}
        onClick={() => show(null)}
      >
        <X size={13} aria-hidden />
      </button>
    </div>
  );
}

type Menu = MenuAnchor & {
  key: string;
  receipts: ReturnType<typeof replyHistory.read>;
};
export function useProjectRead(enabled: boolean, snapshot: Snapshot) {
  const t = useT();
  const services = usePanelServices();
  const [menu, setMenu] = useState<Menu | null>(null);
  const pending = useSyncExternalStore(subscribe, () => pendingProject);
  const available = enabled && services?.chat;
  const label = t("Mark all in project as read");

  function context(key: string) {
    if (!available) return {};
    return contextTrigger((anchor) =>
      setMenu({ ...anchor, key, receipts: replyHistory.read() }),
    );
  }

  async function mark(project: Project, receipts = replyHistory.read()) {
    if (!available || pendingProject !== null) return;
    setMenu(null);
    reserve(project.key);
    let deferred = false;
    try {
      const matches = await projectReceipts(
        project.key,
        receipts,
        (params) =>
          services.query("sessions", {
            ...params,
          }) as Promise<SessionsResponse>,
        snapshot,
      );
      const result = startProjectRead(
        replyHistory,
        matches,
        snapshot,
        available.setCodexReadState,
        () => showReadSyncFailure(true),
        () => reserve(null),
      );
      deferred = result.deferred;
      show({
        project: project.label,
        count: result.count,
        deferred,
        failed: !deferred && result.skipped,
        undo: result.count ? result.undo : undefined,
      });
    } catch {
      show({ project: project.label, count: 0, failed: true });
    } finally {
      if (!deferred) reserve(null);
    }
  }

  function compose(project: Project, preferredClient?: string) {
    if (!available) return;
    setMenu(null);
    openProjectSession(
      project.key === "unassigned" ? "" : project.path,
      project.label,
      preferredClient,
    );
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLTextAreaElement>(
          ".hud-expanded-surface .inline-session-chat:has(.inline-chat-new-fields) textarea",
        )
        ?.focus({ preventScroll: true });
    });
  }
  function actions(project: Project, unread: number, preferredClient?: string) {
    if (!available) return null;
    const busy = pending === project.key;
    const Icon = busy ? LoaderCircle : MailOpen;
    const create = () => compose(project, preferredClient);
    const newLabel = t("New session in this project");
    return (
      <>
        {(unread > 0 || busy) && (
          <button
            type="button"
            className="hud-project-read"
            title={label}
            aria-label={project.label + " · " + label}
            disabled={pending !== null}
            aria-busy={busy}
            onClick={() => void mark(project)}
          >
            <Icon size={14} aria-hidden />
          </button>
        )}
        <button
          type="button"
          className="hud-project-create"
          aria-label={project.label + " · " + newLabel}
          title={newLabel + " · " + project.label}
          onClick={create}
        >
          <SquarePen size={13} aria-hidden />
        </button>
        {menu?.key === project.key && (
          <ProjectMenu
            anchor={menu}
            project={project}
            pending={pending !== null}
            hasUnread={unread > 0}
            onCreate={create}
            onMark={() => void mark(project, menu.receipts)}
            onClose={() => setMenu(null)}
          />
        )}
      </>
    );
  }
  return { context, actions, compose };
}
