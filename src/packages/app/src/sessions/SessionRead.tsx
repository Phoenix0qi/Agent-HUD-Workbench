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
  useReceipts,
  type Receipt,
} from "@agent-hud/hud/reply-history";
import { sessionKey, type SessionPin } from "@agent-hud/hud/session-pins";
import { useT } from "@agent-hud/ui/format-context";
import type { Snapshot } from "@agent-hud/protocol";
import "./session-read.css";

const ReadContext = createContext<{
  unread: SessionPin[];
  receipts: Map<string, Receipt>;
  open: (menu: ReadTarget) => void;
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
          }
        : null,
    [live, entries],
  );
  useEffect(() => {
    if (!live || !active) return;
    replyHistory.sync(null);
    const timer = setInterval(() => replyHistory.collect([]), 60_000);
    return () => clearInterval(timer);
  }, [live, active]);
  useEffect(() => {
    if (live && active) replyHistory.collect(events ?? [], snapshot.sessions);
  }, [live, active, events, snapshot.sessions]);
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
  return ({ source, id }: SessionPin, open: () => void) => {
    const target = { source, id };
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
          if (unread) replyHistory.setSeen(target, true, receipt);
        },
        "aria-haspopup": access ? ("menu" as const) : undefined,
        ...(access
          ? contextTrigger((anchor) =>
              access.open({ ...anchor, target, receipt }),
            )
          : {}),
      },
    };
  };
}
