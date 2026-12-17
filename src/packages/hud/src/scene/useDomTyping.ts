import { useCallback, useLayoutEffect, useState, type RefObject } from "react";

/** Whether an editable text field inside the scene holds keyboard focus;
 * `checkDomTyping` looks again as focus moves. */
export function useDomTyping(
  scene: RefObject<HTMLElement | null>,
  panelOpen: boolean,
  menuOpen = false,
) {
  const [domTyping, setDomTyping] = useState(false);
  const [finding, setFinding] = useState(false);
  const [composing, setComposing] = useState(false);
  const checkDomTyping = useCallback(() => {
    const active = document.activeElement;
    const search = Boolean(
      active?.matches(".hud-session-search input[type=search]") &&
      scene.current?.contains(active),
    );
    setFinding(search);
    if (!search) setComposing(false);
    if (
      !(active instanceof HTMLInputElement) &&
      !(active instanceof HTMLTextAreaElement)
    ) {
      setDomTyping(false);
      return;
    }
    if (
      active.disabled ||
      active.readOnly ||
      !scene.current?.contains(active) ||
      active.closest("[inert], [aria-hidden=true]")
    ) {
      setDomTyping(false);
      return;
    }
    setDomTyping(!search);
  }, []);
  // Keep the query on departure, but do not keep its keyboard lease during
  // an exit animation. Unmounted inputs may not emit a Chromium blur.
  useLayoutEffect(() => {
    if (panelOpen || !finding) return;
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement &&
      active.closest(".hud-session-search") &&
      scene.current?.contains(active)
    )
      active.blur();
    checkDomTyping();
  }, [panelOpen, finding, checkDomTyping, scene]);
  return {
    domTyping: domTyping || (finding && (composing || menuOpen)),
    checkDomTyping,
    typingHandlers: {
      onFocusCapture: checkDomTyping,
      onBlurCapture: () => queueMicrotask(checkDomTyping),
      onCompositionStartCapture: () => setComposing(true),
      onCompositionEndCapture: () => setComposing(false),
    },
  };
}
