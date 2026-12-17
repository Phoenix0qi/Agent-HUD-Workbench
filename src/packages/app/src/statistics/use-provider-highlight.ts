import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { vendorKey } from "@agent-hud/hud/model";
import { readJSON, storageKeys } from "../lib/storage-keys";

/** Focus the requested provider's current readings while its history loads. */
export function useProviderHighlight(
  active: boolean,
  setProviders: Dispatch<SetStateAction<string[] | null>>,
  setHiddenAgentCards: Dispatch<SetStateAction<string[]>>,
  requested?: { source: string } | null,
) {
  const [highlightedVendor, setHighlightedVendor] = useState<string | null>(
    null,
  );
  const highlightTimerRef = useRef<number | null>(null);
  const applyProviderHighlight = (providerName: string) => {
    const key = vendorKey(providerName);
    if (!key) return;
    setHighlightedVendor(key);
    setProviders([providerName]);
    setHiddenAgentCards((previous) => {
      const next = previous.filter((id) => vendorKey(id) !== key);
      if (next.length !== previous.length)
        localStorage.setItem(
          storageKeys.hiddenAgentCards,
          JSON.stringify(next),
        );
      return next;
    });
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedVendor(null);
      highlightTimerRef.current = null;
    }, 2500);
  };
  useEffect(() => {
    if (requested) {
      localStorage.removeItem(storageKeys.highlightProvider);
      applyProviderHighlight(requested.source);
    }
  }, [requested]);
  useEffect(() => {
    if (!active) return;
    const consumePending = () => {
      const pending = readJSON(storageKeys.highlightProvider) as {
        provider?: string;
        at?: number;
      } | null;
      if (!pending) return;
      localStorage.removeItem(storageKeys.highlightProvider);
      if (pending.provider && (!pending.at || Date.now() - pending.at < 15_000))
        applyProviderHighlight(pending.provider);
    };
    consumePending();
    window.addEventListener("focus", consumePending);
    window.addEventListener("storage", consumePending);
    return () => {
      window.removeEventListener("focus", consumePending);
      window.removeEventListener("storage", consumePending);
    };
  }, [active]);
  useEffect(() => {
    if (!highlightedVendor) return;
    const frame = window.requestAnimationFrame(() => {
      const target =
        document.getElementById("current-agent-readings") ??
        document.getElementById(`agent-${highlightedVendor}`) ??
        document.getElementById(`api-${highlightedVendor}`);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [highlightedVendor, requested]);
  return highlightedVendor;
}
