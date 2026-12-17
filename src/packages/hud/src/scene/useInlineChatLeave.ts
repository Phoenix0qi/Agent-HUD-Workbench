import { useEffect, useRef } from "react";

/** A keystroke after departure restarts the same idle delay as a pointer exit. */
export function chatLeaveWaitMs(
  departed: number,
  lastEdit: number,
  delay: number,
  now: number,
) {
  return Math.max(0, Math.max(departed, lastEdit) + delay - now);
}

export function useInlineChatLeave(
  selected: boolean,
  pointerInside: boolean,
  nativeMenu: boolean,
  delay: number,
  close: () => void,
) {
  const lastEdit = useRef(-Infinity);
  const composing = useRef(false);
  useEffect(() => {
    if (!selected) {
      lastEdit.current = -Infinity;
      composing.current = false;
      return;
    }
    if (pointerInside) return;
    const departed = performance.now();
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      if (nativeMenu) return;
      // WebView2's native select popup lives beyond the HUD's web content.
      if (
        composing.current ||
        (document.hasFocus() &&
          document.activeElement?.matches(
            ".inline-session-chat textarea, .inline-session-chat input",
          )) ||
        (CSS.supports("selector(select:open)") &&
          document.querySelector(".inline-session-chat select:open"))
      ) {
        timer = setTimeout(check, Math.max(16, Math.min(150, delay)));
        return;
      }
      const wait = chatLeaveWaitMs(
        departed,
        lastEdit.current,
        delay,
        performance.now(),
      );
      if (wait > 0) timer = setTimeout(check, wait);
      else close();
    };
    // Even with zero delay, re-entry in the same turn cancels the close.
    timer = setTimeout(check, delay);
    return () => clearTimeout(timer);
  }, [selected, pointerInside, nativeMenu, delay, close]);

  useEffect(() => {
    if (!selected) return;
    const edit = (event: Event) => {
      if (
        !(event.target instanceof Element) ||
        !event.target.closest(".hud-inline-chat-layout")
      )
        return;
      lastEdit.current = performance.now();
      if (event.type === "compositionstart") composing.current = true;
      if (event.type === "compositionend" || event.type === "focusout")
        composing.current = false;
    };
    const events = [
      "keydown",
      "input",
      "change",
      "compositionstart",
      "compositionend",
      "focusout",
      "contextmenu",
    ];
    for (const event of events) document.addEventListener(event, edit, true);
    return () => {
      for (const event of events)
        document.removeEventListener(event, edit, true);
    };
  }, [selected]);
}
