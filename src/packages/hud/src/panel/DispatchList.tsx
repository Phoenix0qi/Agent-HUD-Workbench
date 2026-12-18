import { AlarmButton } from "./TaskAlarm";
import { useReminders } from "./task-reminders";
import {
  ChevronsUp,
  ChevronsDown,
  ListChecks,
  ArrowRight,
  CornerUpLeft,
  Check,
  Undo2,
} from "lucide-react";
import type { Session } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import {
  enterDispatch,
  interruptedSession,
  leaveDispatch,
} from "./session-find";
import {
  openInlineSession,
  getInlineSessionSelection,
  openNewInlineSession,
  useInlineSessionSelection,
} from "./inline-session-state";
import { nextTask, lanes, type Dispatch } from "./dispatch";
import { sessionProjectGroups } from "./session-project-groups";
import { sessionKey } from "./session-pins";
import { replyHistory, reviewUnread, useReceipts } from "./reply-history";
import { willMarkRead } from "./desktop-reads";
import type { SessionRow } from "./PinnedSessions";
import "./dispatch.css";

export function DispatchToggle({ active }: { active: boolean }) {
  const t = useT();
  const history = useReceipts();
  const { alarms } = useReminders();
  const unread =
    !active &&
    (alarms.some((a) => a.fired) ||
      history.some(
        (r) =>
          !r.seen &&
          !alarms.some(
            (a) => sessionKey(r) === sessionKey(a) && r.at <= a.created,
          ),
      ));
  return (
    <button
      type="button"
      className="hud-dispatch-toggle"
      title={unread ? t("Task queue") + " · " + t("Unread") : t("Task queue")}
      data-replies={unread || undefined}
      aria-label={t("Task queue")}
      aria-pressed={active}
      onClick={() =>
        active ? leaveDispatch() : enterDispatch(getInlineSessionSelection())
      }
    >
      <ListChecks size={15} aria-hidden />
      <span>{t("Queue")}</span>
    </button>
  );
}
export function SessionListActions({
  board,
  busy,
  onRead,
  onFoldAll,
}: {
  board?: Dispatch | null;
  busy: boolean;
  onRead: (session: Session) => void;
  onFoldAll?: (collapsed: boolean) => void;
}) {
  const t = useT();
  const selected = useInlineSessionSelection();
  if (board) {
    const previous = interruptedSession();
    const next = nextTask(
      board,
      selected?.kind === "session" ? selected : null,
    );
    return (
      <>
        {previous && (
          <button
            type="button"
            className="hud-dispatch-resume"
            aria-label={t("Return to previous chat")}
            title={
              t("Return to previous chat") +
              " · " +
              (previous.kind === "session" ? previous.title : t("New session"))
            }
            onClick={() => {
              leaveDispatch();
              if (previous.kind === "session") openInlineSession(previous);
              else openNewInlineSession();
            }}
          >
            <CornerUpLeft size={15} aria-hidden />
          </button>
        )}
        <button
          type="button"
          className="hud-dispatch-next"
          disabled={!next || busy}
          aria-label={t("Next task")}
          title={t("Next task") + (next ? " · " + next.title : "")}
          onClick={() => {
            if (next) {
              onRead(next);
              openInlineSession(next);
            }
          }}
        >
          <ArrowRight size={14} aria-hidden />
          <span>{t("Next task")}</span>
        </button>
      </>
    );
  }
  return (
    <div className="hud-fold-tools">
      <button
        type="button"
        className="hud-session-list-action hud-collapse-all"
        title={t("Collapse all groups")}
        aria-label={t("Collapse all groups")}
        disabled={!onFoldAll}
        onClick={() => onFoldAll?.(true)}
      >
        <ChevronsUp size={16} aria-hidden />
      </button>
      <button
        type="button"
        className="hud-session-list-action hud-expand-all"
        title={t("Expand all groups")}
        aria-label={t("Expand all groups")}
        disabled={!onFoldAll}
        onClick={() => onFoldAll?.(false)}
      >
        <ChevronsDown size={16} aria-hidden />
      </button>
    </div>
  );
}
export function DispatchList({
  board,
  row,
  labels,
  manual,
}: {
  board: Dispatch;
  row: SessionRow;
  labels?: Record<string, string>;
  manual: ReturnType<typeof replyHistory.manualActions>;
}) {
  const t = useT();
  const names = {
    waiting: t("Awaiting input"),
    due: t("Task reminders"),
    later: t("Remind later"),
    running: t("Running"),
    review: t("Unread"),
    saved: t("Pins and drafts"),
    seen: t("Reviewed"),
  };
  const projects = new Map<string, string>();
  for (const group of sessionProjectGroups(
    board.rows,
    t("Unassigned"),
    {},
    labels,
  ))
    for (const s of group.sessions) projects.set(sessionKey(s), group.label);
  function entry(s: Session) {
    const key = sessionKey(s),
      receipt = board.history.get(key);
    const label = willMarkRead(receipt)
      ? t("Mark reviewed")
      : t("Mark for review");
    const review = !!receipt && s.state !== "waiting" && s.state !== "running";
    return (
      <AlarmButton
        session={s}
        key={key}
        alarm={board.timers.get(key)}
        onReview={(created) => void reviewUnread(manual, s, receipt, created)}
      >
        {row(s, projects.get(key))}
        {review && !board.timers.has(key) && (
          <button
            type="button"
            className="hud-dispatch-read"
            title={label}
            aria-label={label + " · " + s.title}
            onClick={manual(s, receipt)}
          >
            {willMarkRead(receipt) ? <Check size={15} /> : <Undo2 size={14} />}
          </button>
        )}
      </AlarmButton>
    );
  }
  return (
    <>
      {lanes.map((lane) => {
        const items = board.groups[lane];
        if (!items.length) return null;
        return (
          <section key={lane} data-lane={lane} className="hud-dispatch-group">
            <div className="hud-dispatch-label">
              {names[lane]} <span>{items.length}</span>
            </div>
            {items.map(entry)}
          </section>
        );
      })}
    </>
  );
}
