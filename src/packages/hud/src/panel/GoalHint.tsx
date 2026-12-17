import { useT } from "@agent-hud/ui/format-context";
import type { goalKind } from "./goal-intent";
export function GoalHint({
  kind,
}: {
  kind: NonNullable<ReturnType<typeof goalKind>>;
}) {
  const t = useT();
  return (
    <p role="status" className="inline-chat-status hud-goal-hint">
      {kind === "unsupported"
        ? t("Use /goal in an existing Codex conversation.")
        : kind === "missing"
          ? t("Type a goal after /goal.")
          : t("Sets a Codex goal. Send a message separately to start a turn.")}
    </p>
  );
}
