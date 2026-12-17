import { Bell, BellRing, Clock3, Check } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Session } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { dateFormat } from "@agent-hud/ui/format";
import {
  reminders,
  useReminders,
  quietChoices,
  type Alarm,
} from "./task-reminders";
import { replyHistory } from "./reply-history";
import "./task-alarm.css";

export function QuietChoice() {
  const t = useT(),
    { quiet } = useReminders();
  return (
    <div
      className="hud-quiet-choice"
      role="group"
      aria-label={t("Inactivity alert")}
    >
      <Clock3 size={12} aria-hidden />
      <span title={t("Only running tasks without new activity are flagged.")}>
        {t("Inactivity alert")}
      </span>
      {quietChoices.map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={quiet === value}
          data-quiet={value}
          onClick={() => reminders.setQuiet(value)}
        >
          {value ? t("{{minutes}}m", { minutes: value }) : t("Close")}
        </button>
      ))}
    </div>
  );
}
export function AlarmButton({
  children,
  alarm,
  session,
}: {
  children: ReactNode;
  alarm?: Alarm;
  session: Session;
}) {
  const [open, setOpen] = useState(false);
  const t = useT();
  const when = alarm
    ? dateFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(
        new Date(alarm.due),
      )
    : "";
  const label = alarm?.progress
    ? t("No recent activity")
    : alarm
      ? t("Task reminder") + " · " + when
      : t("Remind later");
  const done = () => {
    if (!alarm) return;
    if (alarm.fired) {
      const receipt = replyHistory
        .read()
        .find((r) => r.source === session.source && r.id === session.id);
      if (receipt && !receipt.seen && receipt.at <= alarm.created)
        replyHistory.mark(receipt);
    }
    reminders.clear(alarm);
    setOpen(false);
  };
  return (
    <div className="hud-alarm-row">
      <div className="hud-dispatch-entry">
        {children}
        <button
          className="hud-alarm-toggle"
          type="button"
          aria-expanded={open}
          data-scheduled={!!alarm || undefined}
          title={label}
          aria-label={label + " · " + session.title}
          onClick={() => setOpen(!open)}
        >
          {alarm ? <BellRing size={14} /> : <Bell size={14} />}
          {alarm && !alarm.fired && <span>{when}</span>}
        </button>
        {alarm?.fired && (
          <button
            type="button"
            className="hud-alarm-done"
            title={t("Mark reviewed")}
            aria-label={t("Mark reviewed") + " · " + session.title}
            onClick={done}
          >
            <Check size={14} />
          </button>
        )}
      </div>
      {open && (
        <div
          className="hud-alarm-actions"
          role="group"
          aria-label={t("Remind later")}
        >
          <span>{alarm ? label : t("Remind me in")}</span>
          {([10, 30] as const).map((minutes) => (
            <button
              key={minutes}
              type="button"
              data-remind={minutes}
              title={t("Remind me in {{minutes}} minutes", { minutes })}
              onClick={() => {
                reminders.schedule(session, minutes);
                setOpen(false);
              }}
            >
              {t("{{minutes}}m", { minutes })}
            </button>
          ))}
          {alarm && !alarm.fired && (
            <button className="hud-cancel-alarm" type="button" onClick={done}>
              {t("Cancel reminder")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
