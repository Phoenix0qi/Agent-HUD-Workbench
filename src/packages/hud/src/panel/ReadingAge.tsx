import { useEffect, useState } from "react";
import { dateFormat, localeDateTime } from "@agent-hud/ui/format";
import { useFormat, useT } from "@agent-hud/ui/format-context";
import { readingLifetimeMs, readingOverdue } from "../reading-age";

/** Mark an old value while the panel is open, even without another snapshot.
 * Recheck immediately when the WebView returns from suspension. */
export function ReadingAge({ observedAt }: { observedAt?: string | null }) {
  const { language } = useFormat();
  const t = useT();
  const [, tick] = useState(0);
  useEffect(() => {
    const observed = Date.parse(observedAt ?? "");
    if (!Number.isFinite(observed)) return;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      tick((value) => value + 1);
      const remaining = observed + readingLifetimeMs - Date.now();
      if (remaining > 0)
        timer = setTimeout(refresh, Math.min(remaining, 60_000));
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [observedAt]);
  if (!observedAt || !readingOverdue(observedAt, Date.now())) return null;
  const time = dateFormat(language, localeDateTime).format(
    new Date(observedAt),
  );
  return (
    <time className="hud-reading-age" dateTime={observedAt}>
      {t("Out of date · Last read {{time}}", { time })}
    </time>
  );
}
