import { LocateFixed } from "lucide-react";
import { locateSession } from "./session-find";
import { ChatPin } from "./PinnedSessions";
import { clientDisplayName } from "../IslandNews";
import { sessionProjectLabel, sessionProjectTitle } from "../project-path";
import {
  age,
  dateFormat,
  locale,
  localeDateTime,
  tokensShort,
  translate,
  type Language,
} from "@agent-hud/ui/format";
import type { InlineSessionSelection } from "./inline-session-state";
import { sessionActivityTime } from "./session-project-groups";
import { FilePenLine } from "lucide-react";
import type { Session } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { useChatDraft, chatDraftKey } from "./inline-session-state";
import { SessionTokens } from "./SessionTokens";

export function highlightMatch(text: string, search: string) {
  if (!search) return text;
  const escaped = [...search.replace(/\s/gu, "")]
    .map((character) => character.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s*");
  if (!escaped) return text;
  const chunks = text.split(new RegExp("(" + escaped + ")", "iu"));
  // Keep a match near the end of a long line in view even in a narrow HUD.
  if (chunks.length > 1 && [...chunks[0]].length > 14) {
    chunks[0] = "…" + [...chunks[0]].slice(-6).join("");
  }
  return chunks.map((chunk, i) =>
    i % 2 ? <mark key={i}>{chunk}</mark> : chunk,
  );
}

export function DraftMark({ session }: { session: Session }) {
  const t = useT();
  const draft = useChatDraft(
    chatDraftKey({
      kind: "session",
      client: session.source,
      sessionId: session.id,
    }),
  );
  return draft.text.trim() ? (
    <span
      className="hud-draft"
      title={t("Unsent draft")}
      aria-label={t("Unsent draft")}
    >
      <FilePenLine size={13} />
    </span>
  ) : null;
}
export function sessionCaption(
  session: Session,
  title: string,
  status: string,
  hint: string,
  language: Language,
) {
  const at = sessionActivityTime(session);
  const seconds = Math.max(0, (Date.now() - at) / 1000);
  const when = !at
    ? "—"
    : seconds < 10
      ? translate(language, "Just now")
      : language.startsWith("zh")
        ? chineseAge(seconds, language)
        : age(seconds, language);
  const format = dateFormat(locale(language), localeDateTime);
  const event = Date.parse(session.updatedAt);
  const stamp = (key: string, ms: number) =>
    Number.isFinite(ms) && ms > 0
      ? translate(language, key) + " · " + format.format(ms)
      : undefined;
  const exact = [
    stamp(session.lastMessageAt ? "Last message" : "Last activity", at),
    Math.abs(event - at) > 1000 ? stamp("Last activity", event) : undefined,
    stamp("Turn started", Date.parse(session.liveFacts?.turnStartedAt ?? "")),
    stamp("Turn ended", Date.parse(session.liveFacts?.endedAt ?? "")),
  ]
    .filter(Boolean)
    .join("\n");
  const tokens = tokensShort(session.tokens) + " tok";
  const full = [
    title,
    session.titleHint,
    sessionProjectTitle(
      session,
      session.projectless ? translate(language, "Unassigned") : "",
    ),
    session.stateOrigin === "codexTurn"
      ? translate(language, "Codex turn status") + " · " + status
      : status,
    exact,
    tokens,
    hint,
  ]
    .filter(Boolean)
    .join("\n");
  const time = (
    <time
      className="hud-session-time"
      dateTime={at ? new Date(at).toISOString() : undefined}
      title={exact}
    >
      {when}
    </time>
  );
  return { time, full };
}
function chineseAge(seconds: number, language: Language) {
  const [unit, step] =
    seconds < 60
      ? (["second", 1] as const)
      : seconds < 3600
        ? (["minute", 60] as const)
        : seconds < 86400
          ? (["hour", 3600] as const)
          : (["day", 86400] as const);
  return relative(language).format(
    -Math.floor(Math.max(0, seconds) / step),
    unit,
  );
}
const formatters = new Map<string, Intl.RelativeTimeFormat>();
function relative(language: Language) {
  let formatter = formatters.get(language);
  if (!formatter) {
    formatter = new Intl.RelativeTimeFormat(language, { style: "short" });
    formatters.set(language, formatter);
  }
  return formatter;
}

export function SessionIdentity({
  showLocation = false,
  selection,
  state,
}: {
  showLocation?: boolean;
  selection: Extract<InlineSessionSelection, { kind: "session" }>;
  state?: string;
}) {
  const t = useT();
  const path = sessionProjectTitle(selection, t("Unassigned"));
  const label = sessionProjectLabel(selection, t("Unassigned"));
  const parts = [
    label,
    clientDisplayName(selection.source),
    state === "running" ? t("Running") : null,
    selection.titleHint,
  ];
  return (
    <>
      <small
        className="inline-chat-identity"
        title={[path, selection.titleHint].filter(Boolean).join("\n")}
      >
        {showLocation && !selection.ancestors?.length ? (
          <button
            type="button"
            className="hud-locate-session"
            title={t("Locate in session list") + " · " + path}
            aria-label={t("Locate in session list") + " · " + selection.title}
            onClick={() => locateSession(selection)}
          >
            <LocateFixed size={13} aria-hidden />
            <span>{parts.filter(Boolean).join(" · ")}</span>
          </button>
        ) : (
          parts.filter(Boolean).join(" · ")
        )}
      </small>
      <SessionTokens session={selection} expanded />
      {!selection.ancestors?.length && <ChatPin session={selection} />}
    </>
  );
}
