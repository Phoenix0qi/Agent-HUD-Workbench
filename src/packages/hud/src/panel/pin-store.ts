import { useSyncExternalStore } from "react";

/** One key per pin lets two HUD windows change different pins at the same
 * time. The value is a timestamp, so storage order never determines rank. */
export function createPinStore<T>(
  prefix: string,
  encode: (value: T) => string,
  decode: (raw: string) => T | undefined,
) {
  const records = new Map<string, { value: T; at: number }>();
  const listeners = new Set<() => void>();
  function readRecord(key: string) {
    const at = Number(localStorage.getItem(key));
    records.delete(key);
    if (!Number.isSafeInteger(at) || at <= 0) return;
    try {
      const value = decode(key.slice(prefix.length));
      if (value !== undefined && prefix + encode(value) === key)
        records.set(key, { value, at });
    } catch {
      // Ignore malformed entries without losing valid pins.
    }
  }
  function readAll() {
    const length = localStorage.length;
    records.clear();
    for (let i = 0; i < length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) readRecord(key);
    }
  }
  try {
    readAll();
  } catch {
    // The current window can still pin items when storage is unavailable.
  }
  function ordered() {
    return [...records.entries()]
      .sort(([a, x], [b, y]) => y.at - x.at || (a < b ? -1 : a > b ? 1 : 0))
      .map(([, r]) => r.value);
  }
  let pins = ordered();
  const publish = () => {
    pins = ordered();
    listeners.forEach((fn) => fn());
  };
  if (typeof window !== "undefined")
    window.addEventListener("storage", ({ key }) => {
      if (key !== null && !key.startsWith(prefix)) return;
      try {
        // Re-read even after clear: a newer pin might already have arrived.
        if (key === null) readAll();
        else readRecord(key);
        publish();
      } catch {
        // Keep the local snapshot if storage is unavailable.
      }
    });
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const getPins = () => pins;
  function usePins() {
    return useSyncExternalStore(subscribe, getPins, getPins);
  }
  function toggle(value: T) {
    const key = prefix + encode(value);
    const remove = records.delete(key);
    if (!remove) {
      const last = pins.length
        ? records.get(prefix + encode(pins[0]))
        : undefined;
      const at = Math.max(Date.now(), (last?.at ?? 0) + 1);
      records.set(key, { value, at });
    }
    try {
      if (remove) localStorage.removeItem(key);
      else localStorage.setItem(key, String(records.get(key)!.at));
    } catch {
      // Keep the in-memory change.
    }
    publish();
  }
  return { getPins, usePins, toggle };
}
