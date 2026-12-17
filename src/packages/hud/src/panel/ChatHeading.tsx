import { X } from "lucide-react";
import { useT } from "@agent-hud/ui/format-context";
import { SessionIdentity } from "./SessionText";
import {
  TranscriptFormatSwitch,
  type useTranscriptFormat,
} from "./TranscriptFormat";
import {
  openInlineSession,
  type Ancestor,
  type InlineSessionSelection,
} from "./inline-session-state";

export function ChatHeading({
  selection,
  onClose,
  state,
  transcriptFormat,
}: {
  selection: InlineSessionSelection;
  onClose?: () => void;
  state?: string;
  transcriptFormat?: ReturnType<typeof useTranscriptFormat>;
}) {
  const t = useT();
  const isNew = selection.kind === "new";
  return (
    <div className="inline-chat-heading">
      <div>
        <strong title={isNew ? undefined : selection.title}>
          {isNew
            ? t("New session")
            : selection.title || t("(untitled session)")}
        </strong>
        {!isNew && (
          <SessionIdentity
            showLocation={!!onClose}
            selection={selection}
            state={state}
          />
        )}
      </div>
      {!isNew && transcriptFormat && (
        <TranscriptFormatSwitch {...transcriptFormat} />
      )}
      {onClose && (
        <button
          type="button"
          className="inline-chat-icon"
          title={t("Close")}
          aria-label={t("Close")}
          onClick={onClose}
        >
          <X size={15} />
        </button>
      )}
    </div>
  );
}

export function ReturnToParent({
  ancestors,
}: {
  ancestors: readonly Ancestor[];
}) {
  const t = useT();
  const parent = ancestors.at(-1);
  if (!parent) return null;
  return (
    <div className="hud-child-parent">
      <small>
        {t("Sub-agent")} · {t("Read only")}
      </small>
      <button
        type="button"
        title={parent.title}
        onClick={() =>
          openInlineSession(parent, undefined, ancestors.slice(0, -1))
        }
      >
        ↰ {t("Back")} · {parent.title || t("(untitled session)")}
      </button>
    </div>
  );
}
