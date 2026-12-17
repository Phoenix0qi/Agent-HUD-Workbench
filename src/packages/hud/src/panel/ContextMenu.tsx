import { useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Mail, MailOpen } from "lucide-react";
import { useT } from "@agent-hud/ui/format-context";
import { listenMenu, type MenuAnchor } from "./menu-events";
import { replyHistory, type Receipt } from "./reply-history";
import type { SessionPin } from "./session-pins";

export { contextTrigger, type MenuAnchor } from "./menu-events";

// Render outside the clipped, frequently refreshed list. The HUD has its
// own scaled positioning context; the full desktop uses viewport coordinates.
export function ContextMenu({
  anchor,
  className,
  label,
  theme,
  close,
  children,
}: {
  anchor: MenuAnchor;
  className: string;
  label?: string;
  theme?: "light" | "dark";
  close: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { row, x } = anchor;
  const doc = row.ownerDocument;
  const panel = row.closest<HTMLElement>(".hud-source-sessions");
  const cleanup = useRef(close);
  cleanup.current = close;
  useLayoutEffect(() => {
    const popup = box.current;
    const dismiss = () => cleanup.current();
    if (!popup || !row.isConnected) {
      dismiss();
      return;
    }
    const bounds = panel ?? doc.documentElement;
    const place = () => {
      if (!row.isConnected || row.closest("[inert]")) {
        dismiss();
        return;
      }
      const r = row.getBoundingClientRect(),
        p = panel?.getBoundingClientRect();
      const sx = p && panel ? p.width / panel.offsetWidth || 1 : 1;
      const sy = p && panel ? p.height / panel.offsetHeight || 1 : 1;
      const above = (r.top - (p?.top ?? 0)) / sy - popup.offsetHeight - 2;
      const below = (r.bottom - (p?.top ?? 0)) / sy + 2;
      const bottom = bounds.clientHeight - popup.offsetHeight - 3;
      const left = (x - (p?.left ?? 0)) / sx - 12;
      popup.style.left =
        Math.max(
          2,
          Math.min(left, bounds.clientWidth - popup.offsetWidth - 3),
        ) + "px";
      popup.style.top =
        Math.max(
          2,
          Math.min(bottom, below <= bottom || above < 2 ? below : above),
        ) + "px";
    };
    const scroll = (e: Event) => {
      // Other panes (especially streaming transcripts) scroll independently.
      if (
        e.target === doc ||
        (e.target instanceof Element && e.target.contains(row))
      )
        place();
    };
    const resize = new ResizeObserver(place);
    resize.observe(bounds);
    resize.observe(row);
    resize.observe(popup);
    const visibility = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || !row.isConnected) dismiss();
    });
    visibility.observe(row);
    doc.addEventListener("scroll", scroll, true);
    const stop = listenMenu(row, popup, dismiss);
    place();
    return () => {
      stop();
      resize.disconnect();
      visibility.disconnect();
      doc.removeEventListener("scroll", scroll, true);
    };
  }, [row, x, panel, doc]);
  return createPortal(
    <div
      role="menu"
      data-workbench-menu=""
      aria-label={label}
      data-theme={theme}
      className={className}
      ref={box}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {children}
    </div>,
    panel ?? doc.body,
  );
}

export type ReadTarget = MenuAnchor & { target: SessionPin; receipt?: Receipt };
export function ReadMenu({
  menu,
  theme,
  close,
}: {
  menu: ReadTarget;
  theme?: "light" | "dark";
  close: () => void;
}) {
  const t = useT();
  // Keep both the label and action tied to the receipt the user saw. The
  // store checks the revision again before changing a newer completion.
  const unread = menu.receipt?.seen === false;
  const Icon = unread ? MailOpen : Mail;
  return (
    <ContextMenu
      anchor={menu}
      className={theme ? "session-read-action" : "hud-read-menu"}
      theme={theme}
      close={close}
    >
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          close();
          if (menu.row.isConnected)
            replyHistory.setSeen(menu.target, unread, menu.receipt ?? null);
        }}
      >
        <Icon size={theme ? 15 : 14} aria-hidden />
        {unread ? t("Mark as read") : t("Mark as unread")}
      </button>
    </ContextMenu>
  );
}
