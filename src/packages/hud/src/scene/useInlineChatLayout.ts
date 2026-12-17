import { useLayoutEffect, useRef } from "react";
import { inlineChatLayout } from "./inline-chat-layout";

// Re-evaluate the side on opening or moving the dock. Keep it fixed while
// resizing either pane, even when the other side would now be wide enough.
export function useInlineChatLayout(
  open: boolean,
  ...[screen, base, strip, edge, detached, width, panes]: Parameters<
    typeof inlineChatLayout
  >
) {
  const held = useRef<{ anchor: string; before: boolean } | null>(null);
  const anchor = [edge, detached, screen.width, strip.x, strip.width].join("/");
  const before =
    held.current?.anchor === anchor ? held.current.before : undefined;
  const layout = open
    ? inlineChatLayout(
        screen,
        base,
        strip,
        edge,
        detached,
        width,
        panes && { ...panes, before },
      )
    : null;
  const side = layout?.overviewRange ? layout.before : undefined;
  useLayoutEffect(() => {
    held.current = side === undefined ? null : { anchor, before: side };
  }, [anchor, side]);
  return layout;
}
