import { useT } from "@agent-hud/ui/format-context";
import type { ApprovalQuestion } from "@agent-hud/protocol";
import { cardColumn } from "../card-column";

export function QuestionHeading({
  detailText,
  primary,
  secondary,
  tertiary,
  signalText,
  q,
  safePage,
  count,
}: {
  detailText: string | null;
  primary: string;
  secondary: string;
  tertiary: string;
  signalText: string;
  q: ApprovalQuestion;
  safePage: number;
  count: number;
}) {
  const t = useT();
  return (
    <>
      {detailText && (
        <div style={{ fontSize: 11, color: secondary, lineHeight: 1.35 }}>
          {detailText}
        </div>
      )}
      {(q.header || count > 1) && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          {q.header && (
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                padding: "2px 6px",
                borderRadius: 4,
                background: "rgba(233, 161, 109, 0.14)",
                color: signalText,
              }}
            >
              {q.header}
            </span>
          )}
          <span style={{ flex: 1 }} />
          {count > 1 && (
            <span
              style={{
                fontSize: 10,
                fontWeight: 500,
                fontVariantNumeric: "tabular-nums",
                color: tertiary,
              }}
            >
              {safePage + 1} / {count}
            </span>
          )}
        </div>
      )}
      <div style={cardColumn(2)}>
        <div
          style={{
            fontSize: 12,
            fontWeight: 600,
            color: primary,
            lineHeight: 1.4,
          }}
        >
          {q.question}
        </div>
        {q.multiSelect && (
          <div style={{ fontSize: 10, color: tertiary }}>{t("Choose any")}</div>
        )}
      </div>
    </>
  );
}
