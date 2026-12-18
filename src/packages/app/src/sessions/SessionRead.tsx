import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  ReadMenu,
  contextTrigger,
  type ReadTarget,
} from "@agent-hud/hud/context-menu";
import {
  replyHistory,
  reviewUnread,
  useReceipts,
  type Receipt,
} from "@agent-hud/hud/reply-history";
import { sessionKey, type SessionPin } from "@agent-hud/hud/session-pins";
import { useT } from "@agent-hud/ui/format-context";
import { toast } from "sonner";
import { hudSessionChat } from "../lib/hud-session-chat";
import type { Snapshot } from "@agent-hud/protocol";
import "./session-read.css";

const ReadContext = createContext<{
  unread: SessionPin[];
  receipts: Map<string, Receipt>;
  open: (menu: ReadTarget) => void;
  manual: ReturnType<typeof replyHistory.manualActions>;
} | null>(null);

/** All desktop tabs use the HUD's origin and receipt store. Receiving a
 * completion while viewing an open chat does not silently mark it read. */
export function SessionReadProvider({
  snapshot,
  active,
  tab,
  theme,
  children,
}: {
  snapshot: Snapshot;
  active: boolean;
  tab: string;
  theme: "light" | "dark";
  children: ReactNode;
}) {
  const live = snapshot.mode === "live";
  const t = useT();
  const events = snapshot.islandEvents?.items;
  const entries = useReceipts();
  const [menu, setMenu] = useState<ReadTarget | null>(null);
  const value = useMemo(
    () =>
      live
        ? {
            receipts: new Map(entries.map((r) => [sessionKey(r), r])),
            unread: entries
              .filter((r) => !r.seen)
              .map(({ source, id }) => ({ source, id })),
            open: setMenu,
            manual: replyHistory.manualActions(
              snapshot,
              hudSessionChat?.setCodexReadState,
              () =>
                toast.error(
                  snapshot.codexDesktopIds
                    ? t("Couldn’t sync with Codex.")
                    : t("Marked in HUD. Couldn’t sync with Codex."),
                ),
            ),
          }
        : null,
    [live, entries, snapshot.sessions, snapshot.codexDesktopIds, t],
  );
  useEffect(() => {
    if (!live || !active) return;
    replyHistory.sync(null);
    const timer = setInterval(() => replyHistory.collect([]), 60_000);
    return () => clearInterval(timer);
  }, [live, active]);
  useEffect(() => {
    if (live && active)
      replyHistory.collect(
        events ?? [],
        snapshot.sessions,
        snapshot.codexDesktopUnreadIds,
        snapshot.codexDesktopIds,
      );
  }, [
    live,
    active,
    events,
    snapshot.sessions,
    snapshot.codexDesktopUnreadIds,
    snapshot.codexDesktopIds,
  ]);
  useEffect(() => setMenu(null), [tab, active, live]);
  return (
    <ReadContext.Provider value={value}>
      {children}
      {menu && value && active && (
        <ReadMenu menu={menu} theme={theme} close={() => setMenu(null)} />
      )}
    </ReadContext.Provider>
  );
}

export function useUnreadSessions() {
  return useContext(ReadContext)?.unread;
}

export function useReadRows() {
  const access = useContext(ReadContext);
  const t = useT();
  return (target: SessionPin, open: () => void) => {
    const receipt = access?.receipts.get(sessionKey(target));
    const unread = receipt?.seen === false;
    return {
      badge: unread && (
        <span className="session-unread-dot">{t("Unread")}</span>
      ),
      props: {
        "data-unread": unread || undefined,
        onClick: () => {
          open();
          if (access) void reviewUnread(access.manual, target, receipt);
        },
        "aria-haspopup": access ? ("menu" as const) : undefined,
        ...(access
          ? contextTrigger((anchor) =>
              access.open({
                ...anchor,
                mark: access.manual(target, receipt),
                receipt,
              }),
            )
          : {}),
      },
    };
  };
}
