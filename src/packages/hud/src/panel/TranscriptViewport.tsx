import { ArrowDown } from "lucide-react";
import {
  useLayoutEffect,
  useState,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { useT } from "@agent-hud/ui/format-context";
import { TranscriptScrollbar } from "./TranscriptScrollbar";

export function TranscriptViewport({
  children,
  busy,
  cursor,
  follow,
  canLoad,
  previous,
  resume,
}: {
  children: ReactNode;
  busy: boolean;
  cursor?: number;
  follow: RefObject<boolean>;
  canLoad: boolean;
  previous: () => void;
  resume: () => void;
}) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const latest = () => {
    const el = box.current;
    if (!el) return;
    anchor.current = null;
    follow.current = true;
    resume();
    el.scrollTop = el.scrollHeight;
    top.current = el.scrollTop;
    el.focus({ preventScroll: true });
    setAway(false);
  };
  const content = useRef<HTMLDivElement>(null);
  const top = useRef(0);
  const anchor = useRef<{
    node: HTMLElement;
    offset: number;
    height: number;
  } | null>(null);
  const actions = useRef({ cursor, canLoad, previous, resume });
  actions.current = { cursor, canLoad, previous, resume };
  function remember(el: HTMLElement) {
    const children = content.current?.children;
    if (!children) return;
    const upper = el.getBoundingClientRect().top;
    // The first visible turn stays at the same pixel offset when history is
    // prepended, or line wrapping changes the height of preceding messages.
    let lo = 0,
      hi = children.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (children[mid].getBoundingClientRect().bottom <= upper) lo = mid + 1;
      else hi = mid;
    }
    const node = children[lo];
    if (node instanceof HTMLElement) {
      const rect = node.getBoundingClientRect();
      anchor.current = { node, offset: rect.top - upper, height: rect.height };
    } else {
      anchor.current = null;
    }
  }
  function restore() {
    const el = box.current;
    if (!el) return;
    if (follow.current) el.scrollTop = el.scrollHeight;
    else if (anchor.current?.node.isConnected) {
      const saved = anchor.current;
      const rect = saved.node.getBoundingClientRect();
      // Folding source markup can make a long turn shorter than the point
      // we were reading. Keep the reader in that turn at a comparable depth.
      if (-saved.offset >= rect.height && saved.height > 0) {
        saved.offset = Math.round((saved.offset * rect.height) / saved.height);
      }
      saved.height = rect.height;
      el.scrollTop += rect.top - el.getBoundingClientRect().top - saved.offset;
    }
    top.current = el.scrollTop;
    setAway(
      !follow.current && el.scrollHeight - el.scrollTop - el.clientHeight > 72,
    );
  }
  useLayoutEffect(() => {
    const el = box.current!;
    anchor.current = null;
    if (cursor !== undefined) el.scrollTop = 0;
    top.current = el.scrollTop;
  }, [cursor]);
  useLayoutEffect(restore);
  useLayoutEffect(() => {
    const el = box.current!;
    const resize = new ResizeObserver(restore);
    const frame = el.parentElement!;
    resize.observe(el);
    resize.observe(content.current!);
    const atBeginning = () => {
      if (!actions.current.canLoad) return;
      follow.current = false;
      remember(el);
      actions.current.previous();
    };
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || !e.deltaY) return;
      const up = e.deltaY < 0;
      const atEdge = up
        ? el.scrollTop <= 1
        : el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
      if (!atEdge) {
        // The overlay thumb is a sibling of the native scrolling element.
        if (
          e.target instanceof Element &&
          e.target.closest("[data-hud-scroll-thumb]")
        ) {
          e.preventDefault();
          const unit =
            e.deltaMode === WheelEvent.DOM_DELTA_PAGE
              ? el.clientHeight
              : e.deltaMode === WheelEvent.DOM_DELTA_LINE
                ? parseFloat(getComputedStyle(el).fontSize)
                : 1;
          el.scrollTop += e.deltaY * unit;
        }
        return;
      }
      // Even a one-line conversation consumes vertical wheel input at its
      // boundary; the larger HUD may itself be scrollable.
      e.preventDefault();
      if (up) atBeginning();
      else if (actions.current.cursor === undefined) {
        follow.current = true;
        actions.current.resume();
      }
    };
    const key = (e: KeyboardEvent) => {
      if (el.scrollTop <= 1 && ["Home", "ArrowUp", "PageUp"].includes(e.key))
        atBeginning();
      if (
        e.key === "End" &&
        actions.current.cursor === undefined &&
        el.scrollHeight - el.clientHeight - el.scrollTop <= 1
      ) {
        follow.current = true;
        actions.current.resume();
      }
    };
    frame.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("keydown", key);
    return () => {
      resize.disconnect();
      frame.removeEventListener("wheel", wheel);
      el.removeEventListener("keydown", key);
    };
  }, []);
  return (
    <div className="inline-chat-scrollbox">
      <div
        className="inline-chat-transcript"
        aria-busy={busy}
        role="region"
        ref={box}
        tabIndex={0}
        aria-label={t("Conversation history")}
        onScroll={() => {
          const el = box.current!;
          const old = top.current;
          if (Math.abs(el.scrollTop - old) < 0.5) return;
          top.current = el.scrollTop;
          follow.current =
            cursor === undefined &&
            el.scrollHeight - el.clientHeight - el.scrollTop <= 2;
          setAway(el.scrollHeight - el.scrollTop - el.clientHeight > 72);
          if (follow.current) {
            anchor.current = null;
            resume();
          } else {
            remember(el);
            if (old > el.scrollTop && el.scrollTop <= 1 && canLoad) previous();
          }
        }}
      >
        <div ref={content} className="inline-chat-message-flow">
          {children}
        </div>
      </div>
      <TranscriptScrollbar viewport={box} content={content} />
      {away && cursor === undefined && (
        <button type="button" className="inline-chat-latest" onClick={latest}>
          <ArrowDown size={14} aria-hidden />
          {t("Jump to latest")}
        </button>
      )}
    </div>
  );
}
