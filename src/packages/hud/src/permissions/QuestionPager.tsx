import { ChevronLeft, ChevronRight } from "lucide-react";
import { useT } from "@agent-hud/ui/format-context";
import { CardButton } from "./CardButton";

export function QuestionPager({
  page,
  done,
  disabled,
  go,
}: {
  page: number;
  done: boolean[];
  disabled: boolean;
  go: (page: number) => void;
}) {
  const t = useT();
  const missing = done.indexOf(false);
  const style = {
    color: "var(--ah-ink, currentColor)",
    edge: "var(--ah-line, rgba(128,128,128,.32))",
  };
  return (
    <div className="hud-question-pager">
      <CardButton
        {...style}
        disabled={disabled || !page}
        data-question-prev=""
        onClick={() => go(page - 1)}
      >
        <ChevronLeft size={10} />
        {t("Previous question")}
      </CardButton>
      <span aria-live="polite">
        {page + 1} / {done.length}
      </span>
      <CardButton
        color="inherit"
        data-first-unanswered=""
        disabled={disabled || missing < 0}
        onClick={() => go(missing)}
        style={{ fontWeight: 600 }}
      >
        {t("Answered [questions]")} {done.filter(Boolean).length}/{done.length}
      </CardButton>
      <CardButton
        {...style}
        disabled={disabled || page + 1 === done.length}
        data-question-next=""
        onClick={() => go(page + 1)}
      >
        {t("Next [question]")}
        <ChevronRight size={10} />
      </CardButton>
    </div>
  );
}
