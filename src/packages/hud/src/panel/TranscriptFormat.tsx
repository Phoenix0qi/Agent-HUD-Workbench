import { useEffect, useState } from "react";
import { useT } from "@agent-hud/ui/format-context";

type Format = "markdown" | "source";
const storageKey = "agenthud.workbench.transcript-format";

function readFormat(): Format {
  try {
    return localStorage.getItem(storageKey) === "source"
      ? "source"
      : "markdown";
  } catch {
    return "markdown";
  }
}

export function useTranscriptFormat() {
  const [format, setFormat] = useState<Format>(readFormat);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null)
        setFormat(readFormat());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function select(next: Format) {
    setFormat(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // The current window can still switch if its storage is unavailable.
    }
  }
  return { format, select };
}

export function TranscriptFormatSwitch({
  format,
  select,
}: ReturnType<typeof useTranscriptFormat>) {
  const t = useT();
  return (
    <div
      className="inline-chat-format"
      role="group"
      aria-label={t("Message format")}
    >
      <button
        type="button"
        aria-pressed={format === "markdown"}
        onClick={() => select("markdown")}
      >
        Markdown
      </button>
      <button
        type="button"
        aria-pressed={format === "source"}
        onClick={() => select("source")}
      >
        {t("Original text")}
      </button>
    </div>
  );
}
