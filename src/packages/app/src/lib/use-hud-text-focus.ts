import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Approval } from "@agent-hud/protocol";

/** Whether the HUD holds the keyboard for its text: the HUD window takes the
 * keyboard while one of its text fields, or words selected in it, are in use,
 * and gives it back when that ends, when the request a field belongs to goes,
 * or when the pointer leaves the HUD. */
export function useHUDTextFocus(
  screenId: string,
  approvals: Approval[],
  pointerInside: boolean | undefined,
) {
  const [textFocused, setTextFocused] = useState(false);
  const liveRequests = useRef(new Set<string>());
  liveRequests.current = new Set(approvals.map((request) => request.id));
  const requestIdentity = approvals.map((request) => request.id).join("\0");
  const textFocusOwner = useRef<{
    verify: () => void;
    leave: () => void;
  } | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    // Clicks on either pane enable local zoom shortcuts. These controls never
    // pin the HUD open, and hovering alone never takes another app's keys.
    type TextControl = HTMLElement;
    const zoomControl = [
      ".inline-chat-transcript[tabindex]",
      "[data-return-to-window]",
      ".hud-text-tools button",
      ".hud-state-tabs button",
      ".hud-session-item",
      ".hud-session-project-heading",
      ".hud-project-limit input",
      "[data-workbench-menu] button",
      ".hud-project-create",
      ".hud-project-read",
    ].join(",");
    const pane =
      ".hud-source-hover-panel[tabindex],.inline-session-chat[tabindex]";
    const transient = zoomControl + "," + pane;
    const editable = (target: EventTarget | null): TextControl | null => {
      if (!(target instanceof Element)) return null;
      // Locating a row only scrolls the list. Don't give a pointer click on
      // the heading (including its icon) a native keyboard lease for zoom.
      if (target.closest(".hud-locate-session")) return null;
      const element =
        target.closest(
          "textarea, input, .inline-session-chat select, .inline-session-chat button," +
            zoomControl,
        ) ??
        (!target.closest(
          "button, select, a, [role=button], [role=separator], [role=menuitem], [contenteditable]",
        )
          ? target.closest(pane)
          : null);
      if (!(element instanceof HTMLElement)) return null;
      if (
        element instanceof HTMLInputElement &&
        ![
          "text",
          "search",
          "email",
          "url",
          "tel",
          "password",
          "number",
        ].includes(element.type)
      )
        return null;
      if (
        ("disabled" in element && element.disabled) ||
        ("readOnly" in element && element.readOnly) ||
        element.closest("[inert], [aria-hidden=true]")
      )
        return null;
      return element;
    };
    let element: TextControl | null = null;
    let wanted = false,
      disposed = false,
      epoch = 0;
    let activating: TextControl | null = null;
    let blurredWindow = false;
    // Words selected outside a text field also take the keyboard, so ⌘C
    // copies them instead of reaching the app in front. Unlike typing, this
    // leaves the panel's opening and closing alone.
    let selecting = false,
      pressed = false;
    const selected = (): Element | null => {
      const selection = document.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount)
        return null;
      const node = selection.getRangeAt(0).commonAncestorContainer;
      const owner = node instanceof Element ? node : node.parentElement;
      if (
        !owner?.isConnected ||
        owner.closest("[inert], [aria-hidden=true]") ||
        editable(owner)
      )
        return null;
      return owner;
    };
    let serial: Promise<void> = Promise.resolve();
    // A release carries this surface's identity, so a late unmount cannot clear
    // another surface's newer lease after React remounts it.
    const leaseId = crypto.randomUUID();
    const release = () => {
      if (!wanted) return;
      wanted = false;
      activating = null;
      selecting = false;
      setTextFocused(false);
      changed.disconnect();
      epoch += 1;
      const previous = element;
      element = null;
      if (document.activeElement === previous) previous?.blur();
      serial = serial
        .catch(() => undefined)
        .then(async () => {
          await invoke("hud_text_focus", { active: false, leaseId });
        })
        .catch((error) => {
          if (!disposed)
            console.error("HUD keyboard focus release failed", error);
        });
    };
    const verified = (target: TextControl | null) => {
      if (!target?.isConnected || target.closest("[inert], [aria-hidden=true]"))
        return false;
      const requestId =
        target.closest<HTMLElement>("[data-request-id]")?.dataset.requestId;
      return !requestId || liveRequests.current.has(requestId);
    };
    const owner = {
      verify: () => {
        if (!wanted || (selecting && pressed)) return;
        if (selecting ? !selected() : !verified(element)) release();
      },
      // The pointer left the HUD: its panel closes, so the selection goes
      // and the keys go back.
      leave: () => {
        if (!selecting && !element?.matches(transient)) return;
        if (selecting) document.getSelection()?.removeAllRanges();
        release();
      },
    };
    textFocusOwner.current = owner;
    const acquire = (target: TextControl) => {
      element = target;
      activating = target;
      blurredWindow = false;
      wanted = true;
      selecting = false;
      // Search still needs the WebView keyboard, but only the scene's IME
      // guard should hold the HUD open while the pointer is elsewhere.
      setTextFocused(
        !target.matches(".hud-session-search input[type=search]," + transient),
      );
      const root = document.getElementById("root");
      if (root) changed.observe(root, { childList: true, subtree: true });
      const captured = ++epoch;
      serial = serial
        .catch(() => undefined)
        .then(async () => {
          if (disposed || !wanted || captured !== epoch || !verified(target))
            return;
          // This question is answered inside the HUD. Ending its edit must
          // not activate the app that happened to be in front when it opened.
          const localQuestion = target.closest(
            '[data-request-id^="hud-mcp-question:"]',
          );
          await invoke("hud_text_focus", {
            active: true,
            leaseId,
            restorePrevious:
              !localQuestion && !target.closest("[data-return-to-window]"),
          });
          if (disposed || !wanted || captured !== epoch) return;
          activating = null;
          if (!verified(target) || (blurredWindow && !document.hasFocus())) {
            release();
            return;
          }
          // Moving the OS keyboard to WebView2 can transiently blur its
          // document. Restore the requested control after the native handoff.
          if (document.activeElement !== target)
            target.focus({ preventScroll: true });
        })
        .catch((error) => {
          if (!disposed && captured === epoch) {
            console.error("HUD keyboard focus failed", error);
            release();
          }
        });
    };
    const holdSelection = () => {
      if (wanted || !selected()) return;
      wanted = true;
      selecting = true;
      const root = document.getElementById("root");
      if (root) changed.observe(root, { childList: true, subtree: true });
      const captured = ++epoch;
      serial = serial
        .catch(() => undefined)
        .then(async () => {
          if (
            disposed ||
            !wanted ||
            !selecting ||
            captured !== epoch ||
            !selected()
          )
            return;
          await invoke("hud_text_focus", { active: true, leaseId });
        })
        .catch((error) => {
          if (!disposed && captured === epoch) {
            console.error("HUD keyboard focus failed", error);
            release();
          }
        });
    };
    const pointerDown = (event: PointerEvent) => {
      if (!event.isTrusted || event.button !== 0) return;
      if (
        event.target instanceof Element &&
        event.target.closest("[data-hud-scroll-thumb], .hud-chat-resize-edge")
      )
        return;
      pressed = true;
      const target = editable(event.target);
      if (!target || !verified(target)) {
        // A press may start a new selection: a selection's keys wait for it
        // to end rather than going back mid-drag.
        if (!selecting) release();
        return;
      }
      acquire(target);
    };
    const pointerUp = (event: PointerEvent) => {
      if (!event.isTrusted || event.button !== 0) return;
      pressed = false;
      if (selected()) holdSelection();
      else if (selecting) release();
    };
    const selectionChange = () => {
      if (selecting && !pressed && !selected()) release();
    };
    const focusIn = (event: FocusEvent) => {
      const target = editable(event.target);
      if (!target || !verified(target)) {
        // Explicit Tab navigation to a different control supersedes a pending
        // handoff. Chromium also uses body briefly during native activation.
        if (activating && event.target !== document.body) release();
        return;
      }
      if (!wanted || element !== target) acquire(target);
    };
    const focusOut = () =>
      queueMicrotask(() => {
        if (disposed || !wanted || selecting) return;
        const next = editable(document.activeElement);
        if (next && verified(next)) return;
        if (!activating) release();
      });
    const windowBlur = () => {
      if (activating) blurredWindow = true;
      else release();
    };
    const changed = new MutationObserver(owner.verify);
    document.addEventListener("pointerdown", pointerDown, true);
    document.addEventListener("pointerup", pointerUp, true);
    document.addEventListener("selectionchange", selectionChange);
    document.addEventListener("focusin", focusIn, true);
    document.addEventListener("focusout", focusOut, true);
    window.addEventListener("blur", windowBlur);
    window.addEventListener("pagehide", release);
    return () => {
      disposed = true;
      release();
      changed.disconnect();
      document.removeEventListener("pointerdown", pointerDown, true);
      document.removeEventListener("pointerup", pointerUp, true);
      document.removeEventListener("selectionchange", selectionChange);
      document.removeEventListener("focusin", focusIn, true);
      document.removeEventListener("focusout", focusOut, true);
      window.removeEventListener("blur", windowBlur);
      window.removeEventListener("pagehide", release);
      if (textFocusOwner.current === owner) textFocusOwner.current = null;
    };
  }, [screenId]);
  useEffect(() => {
    textFocusOwner.current?.verify();
  }, [requestIdentity]);
  useEffect(() => {
    if (pointerInside === false) textFocusOwner.current?.leave();
  }, [pointerInside]);
  return textFocused;
}
