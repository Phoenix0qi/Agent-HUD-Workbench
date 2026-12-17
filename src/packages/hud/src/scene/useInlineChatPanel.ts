import { useTextZoom } from "../panel/useTextZoom";
import { usePanelServices } from "../PanelContext";
import { startupLayout } from "../panel/workbench-preset";
import { lockPanel, setCustomWidth } from "../panel/workbench-layout";
import { useCallback, useEffect, useState, type RefObject } from "react";
import {
  closeInlineSession,
  useInlineSessionSelection,
} from "../panel/inline-session-state";
import { useInlineChatLeave } from "./useInlineChatLeave";

function dismiss() {
  lockPanel(false);
  closeInlineSession();
}

export function useInlineChatPanel({
  scene,
  checkDomTyping,
  pointerInside,
  menuOpen,
  collapseDelay,
  collapse,
  savedWidth,
  saveWidth,
}: {
  scene: RefObject<HTMLElement | null>;
  checkDomTyping: () => void;
  pointerInside: boolean;
  menuOpen: boolean;
  collapseDelay: number;
  collapse: () => void;
  savedWidth: number;
  saveWidth?: (width: number) => void;
}) {
  const services = usePanelServices();
  useTextZoom(scene, Boolean(services?.chat || services?.pictureProjectKey));
  const selection = useInlineSessionSelection();
  const [preview, setPreview] = useState<number>();
  const [pending, setPending] = useState<{ width: number; previous: number }>();
  const [restored, setRestored] = useState(startupLayout?.chatWidth);
  const resizing = preview !== undefined;
  // Keep the last drag visible while the host writes its per-screen setting.
  // A change from another window also supersedes the local value.
  useEffect(() => setPending(undefined), [savedWidth]);
  const preferredWidth =
    preview ??
    restored ??
    (pending?.previous === savedWidth ? pending.width : savedWidth);
  const commit = (width: number) => {
    setRestored(undefined);
    setPreview(undefined);
    setPending({ previous: savedWidth, width });
    saveWidth?.(width);
  };
  useEffect(() => {
    if (!resizing) setCustomWidth(preferredWidth);
    const reset = () => {
      if (preferredWidth > 0) commit(0);
    };
    const restore = (event: Event) => {
      const width = (event as CustomEvent<number>).detail;
      if (Number.isSafeInteger(width) && width >= 0 && width <= 32768)
        commit(width);
    };
    window.addEventListener("agenthud-reset-splits", reset);
    window.addEventListener("agenthud-restore-width", restore);
    return () => {
      window.removeEventListener("agenthud-reset-splits", reset);
      window.removeEventListener("agenthud-restore-width", restore);
    };
  }, [preferredWidth, savedWidth, saveWidth, resizing]);
  const closeAfterLeave = useCallback(() => {
    dismiss();
    collapse();
  }, [collapse]);
  useInlineChatLeave(
    Boolean(selection),
    pointerInside || resizing,
    menuOpen,
    collapseDelay,
    closeAfterLeave,
  );
  useEffect(() => {
    // The exiting surface can retain focus until its fade completes.
    // Release the keyboard immediately; Chromium need not fire blur on removal.
    const active = document.activeElement;
    if (
      !selection &&
      active instanceof HTMLElement &&
      scene.current?.contains(active) &&
      active.closest(".inline-session-chat")
    )
      active.blur();
    checkDomTyping();
  }, [selection, checkDomTyping, scene]);
  return {
    selection,
    preferredWidth,
    dismiss,
    resizing,
    closeAfterLeave,
    resize: { onPreview: setPreview, onCommit: commit },
  };
}
