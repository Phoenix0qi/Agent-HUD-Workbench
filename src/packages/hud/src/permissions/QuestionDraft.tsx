import { useT } from "@agent-hud/ui/format-context";
import { useState, type ReactNode } from "react";
import type { ApprovalQuestion } from "@agent-hud/protocol";
import { cardColumn } from "../card-column";
import { CardButton } from "./CardButton";
import { draftAnswer, type Draft } from "./question-drafts";

/** A transcript can show what Codex asked before the workbench has a way to answer. */
export function QuestionDraft({
  question,
  value,
  disabled,
  color,
  edge,
  children,
}: {
  question: ApprovalQuestion;
  value: Draft;
  disabled: boolean;
  color: string;
  edge: string;
  children: ReactNode;
}) {
  const t = useT();
  const { selected, custom } = draftAnswer(value, question);
  const text = [...selected, ...(custom ? [custom] : [])].join("\n");
  const [open, setOpen] = useState(true);
  const [copied, setCopied] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setCopyFailed(false);
    } catch {
      setCopyFailed(true);
    }
  };

  return (
    <div style={{ ...cardColumn(6), fontSize: 11, color }}>
      <span>
        {t("Answer in the original Codex window. Drafts stay in the HUD.")}
      </span>
      {!open && question.options.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 17 }}>
          {question.options.map((option, index) => (
            <li key={JSON.stringify([index, option.label])}>
              {option.label}
              {option.description && ` — ${option.description}`}
            </li>
          ))}
        </ul>
      )}
      <details
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>
          {t("Draft an answer")}
        </summary>
        {open && (
          <div style={{ ...cardColumn(5), marginTop: 5 }}>
            {children}
            <div>
              <CardButton
                disabled={disabled || !text}
                onClick={() => void copy()}
                color={color}
                edge={edge}
              >
                {t("Copy draft")}
              </CardButton>
              {text && copied === text && !copyFailed && (
                <span role="status"> {t("Draft copied")}</span>
              )}
            </div>
            {copyFailed && text && (
              <label style={cardColumn(3)}>
                {t("Select the draft and copy it manually.")}
                <textarea
                  readOnly
                  value={text}
                  onFocus={(event) => event.target.select()}
                />
              </label>
            )}
          </div>
        )}
      </details>
    </div>
  );
}
