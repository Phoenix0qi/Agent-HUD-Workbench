import { useEffect, useRef, useState } from "react";
import { FolderPlus } from "lucide-react";
import type { SessionChatServices } from "../PanelContext";
import { useT } from "@agent-hud/ui/format-context";
import { openProjectSession } from "./inline-session-state";
import "./project-creator.css";

export function ProjectCreator({
  create,
  disabled,
  open,
  setOpen,
}: {
  create: NonNullable<SessionChatServices["createProject"]>;
  disabled: boolean;
  open: boolean;
  setOpen: (value: boolean) => void;
}) {
  const t = useT();
  const [folder, setFolder] = useState(""),
    [name, setName] = useState("");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const sending = useRef(false);
  const path = folder.trim().replace(/^"(.+)"$/, "$1");
  const inferred =
    path
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .pop() || "";
  const label = name.trim() || inferred;
  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
  }, [open]);
  if (!open)
    return (
      <div className="hud-project-new-link">
        <button type="button" disabled={disabled} onClick={() => setOpen(true)}>
          <FolderPlus size={14} />
          {t("New Codex project")}
        </button>
      </div>
    );
  function cancel() {
    if (!sending.current) {
      setOpen(false);
      setError("");
    }
  }
  return (
    <form
      className="hud-project-creator"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          cancel();
        }
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!path || !label || disabled || sending.current) return;
        const form = e.currentTarget;
        sending.current = true;
        setError("");
        setBusy(true);
        try {
          const result = await create(path, label);
          if (!form.isConnected) return;
          setOpen(false);
          openProjectSession(result.root, result.label, "codex");
          requestAnimationFrame(() =>
            document
              .querySelector<HTMLTextAreaElement>(
                ".hud-expanded-surface .inline-chat-compose textarea",
              )
              ?.focus({ preventScroll: true }),
          );
        } catch (cause) {
          setError(String(cause));
        } finally {
          sending.current = false;
          setBusy(false);
        }
      }}
    >
      <strong>
        <FolderPlus size={15} />
        {t("New Codex project")}
      </strong>
      <label>
        {t("Existing folder path")}
        <input
          ref={input}
          type="text"
          spellCheck={false}
          autoComplete="off"
          placeholder="D:\Projects\Example"
          value={folder}
          disabled={busy}
          onChange={(e) => {
            setFolder(e.target.value);
            setError("");
          }}
        />
      </label>
      <label>
        {t("Project name")}
        <input
          type="text"
          placeholder={inferred}
          value={name}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {error && <div role="alert">{error}</div>}
      <div className="hud-project-creator-actions">
        <button type="button" disabled={busy} onClick={cancel}>
          {t("Cancel")}
        </button>
        <button type="submit" disabled={!path || !label || disabled || busy}>
          {busy ? t("Creating…") : t("Create project")}
        </button>
      </div>
    </form>
  );
}
