import { memo, useMemo, useRef, useState, useEffect } from "react";
import { clientDisplayName } from "../IslandNews";
import { useFormat, useT } from "@agent-hud/ui/format-context";
import type { SessionChatServices } from "../PanelContext";
import { isChatTurn } from "./chat-tail-history";
import { useTranscriptPages } from "./use-transcript-pages";
import { TranscriptViewport } from "./TranscriptViewport";
import { ChatMarkdown } from "./ChatMarkdown";
import { connectReceipts, useChatReceipts, type Queue } from "./chat-outbox";
import { withProgress } from "./chat-tail-cache";
import { Activity, Check } from "lucide-react";

const displayKey = "agenthud.workbench.public-updates";
function showProgress() {
  try {
    return localStorage.getItem(displayKey) !== "off";
  } catch {
    return true;
  }
}

type TranscriptProps = {
  service: SessionChatServices;
  id: string;
  source: string;
  revision: number;
  updatedAt?: string | null;
  queue?: Queue;
  active?: boolean;
  markdown?: boolean;
};

/** One mounted instance owns one conversation. A slow answer for a row the
 * user has left must never appear under another row's heading. */
export const InlineTranscript = memo(function InlineTranscript(
  props: TranscriptProps,
) {
  const [include, setInclude] = useState(showProgress);
  useEffect(() => connectReceipts(props.service), [props.service]);
  const progress = props.source === "codex" && include;
  const change = () => {
    setInclude(!include);
    try {
      localStorage.setItem(displayKey, include ? "off" : "on");
    } catch {
      /* In-memory only */
    }
  };
  return (
    <TranscriptPage
      {...props}
      key={JSON.stringify([props.source, props.id, progress])}
      readService={progress ? withProgress(props.service) : props.service}
      progress={progress}
      change={change}
    />
  );
});

function TranscriptPage({
  service,
  readService,
  updatedAt,
  queue,
  id,
  source,
  revision,
  active = true,
  markdown = false,
  progress,
  change,
}: TranscriptProps & {
  readService: SessionChatServices;
  progress: boolean;
  change: () => void;
}) {
  const t = useT();
  const { language } = useFormat();
  const follow = useRef(true);
  const { store, rows } = useChatReceipts(service, source, id);
  const {
    page,
    cursor,
    goToPage,
    previous,
    resume,
    refreshingPreview,
    loadingOlder,
    error,
    olderError,
    retry,
  } = useTranscriptPages(
    readService,
    source,
    id,
    revision,
    active,
    follow,
    rows.at(-1)?.sent,
    JSON.stringify([updatedAt, queue?.map((row) => row.id)]),
  );
  const time = useMemo(
    () =>
      new Intl.DateTimeFormat(language, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
    [language],
  );
  const messages = (page?.messages ?? []).filter(isChatTurn);
  const waiting =
    cursor === undefined
      ? store.pending(source, id, messages, false, queue)
      : [];
  useEffect(() => {
    if (cursor === undefined && rows.length)
      store.pending(source, id, page?.messages ?? [], true, queue);
  }, [store, source, id, page, rows, cursor, queue]);
  return (
    <>
      {(source === "codex" ||
        cursor !== undefined ||
        page?.messagesTruncatedBefore ||
        (page?.messageNotice && !messages.length)) && (
        <nav className="inline-chat-history">
          {source === "codex" && (
            <button
              className="inline-progress-toggle"
              type="button"
              aria-pressed={progress}
              title={t("Show progress updates")}
              onClick={change}
            >
              <Activity size={13} aria-hidden />
              {t("Show progress updates")}
              {progress && <Check size={12} aria-hidden />}
            </button>
          )}
          {cursor === undefined &&
            page?.previousMessageCursor != null &&
            messages.length > 0 &&
            !page.messagesPending && (
              <button type="button" onClick={previous} disabled={loadingOlder}>
                {loadingOlder
                  ? t("Loading messages…")
                  : t("Load earlier messages")}
              </button>
            )}
          {cursor === undefined ? (
            page?.messagesTruncatedBefore || page?.messageNotice ? (
              <button type="button" onClick={() => goToPage(0)}>
                {t("Read from beginning")}
              </button>
            ) : null
          ) : (
            <>
              {page?.nextMessageCursor != null &&
                !page.messagesComplete &&
                !page.messagesPending &&
                page.nextMessageCursor > cursor && (
                  <button
                    type="button"
                    onClick={() => goToPage(page.nextMessageCursor!)}
                  >
                    {t("Next messages")}
                  </button>
                )}
              <button type="button" onClick={() => goToPage()}>
                {t("Latest messages")}
              </button>
            </>
          )}
        </nav>
      )}
      {(olderError || error) && (
        <div className="inline-chat-read-failure" role="status">
          <span>
            {olderError || error}
            {!!messages.length &&
              !olderError &&
              " " + t("Showing the last available messages.")}
          </span>
          <button type="button" onClick={olderError ? previous : retry}>
            {t("Retry")}
          </button>
        </div>
      )}
      <TranscriptViewport
        busy={Boolean(
          (!page && !error) ||
          refreshingPreview ||
          loadingOlder ||
          page?.messagesPending,
        )}
        cursor={cursor}
        follow={follow}
        canLoad={
          cursor === undefined &&
          page?.previousMessageCursor != null &&
          !page.messagesPending
        }
        previous={previous}
        resume={resume}
      >
        {!messages.length &&
          !waiting.length &&
          !error &&
          !page?.messageNotice && (
            <p className="inline-chat-status">
              {!page || page.messagesPending || loadingOlder
                ? t("Loading messages…")
                : t("No conversation messages on this page.")}
              {cursor === undefined &&
                page?.previousMessageCursor != null &&
                !page.messagesPending && (
                  <button
                    type="button"
                    onClick={previous}
                    disabled={loadingOlder}
                  >
                    {t("Load earlier messages")}
                  </button>
                )}
            </p>
          )}
        {messages.map((message) => (
          <article
            key={message.id}
            className="inline-chat-turn"
            data-person={message.isPrompt}
            data-progress={message.progress || undefined}
          >
            <header>
              <strong>
                {message.isPrompt
                  ? t("Session input")
                  : message.progress
                    ? t("Progress update")
                    : clientDisplayName(source)}
              </strong>
              {message.timestamp && (
                <time
                  dateTime={message.timestamp}
                  title={
                    Number.isFinite(Date.parse(message.timestamp))
                      ? new Date(message.timestamp).toLocaleString(language)
                      : undefined
                  }
                >
                  {Number.isFinite(Date.parse(message.timestamp))
                    ? time.format(new Date(message.timestamp))
                    : message.timestamp}
                </time>
              )}
            </header>
            {markdown ? (
              <ChatMarkdown text={message.text} />
            ) : (
              <div className="inline-chat-source">{message.text}</div>
            )}
          </article>
        ))}
        {waiting.map((row) => (
          <article
            key={row.token}
            className="inline-chat-turn"
            data-person="true"
            data-receipt={row.queued ? "queued" : "accepted"}
          >
            <header>
              <strong>{t("Session input")}</strong>
              <span role="status">
                {row.queued
                  ? t("Queued · waiting for the session")
                  : t("Sent · waiting for history")}
              </span>
              <time dateTime={new Date(row.sent).toISOString()}>
                {time.format(new Date(row.sent))}
              </time>
            </header>
            <div className="inline-chat-source">{row.text}</div>
          </article>
        ))}
        {page?.messageNotice && !error && (
          <p className="inline-chat-status">{page.messageNotice}</p>
        )}
        {(refreshingPreview || (page?.messagesPending && !!messages.length)) &&
          !error && (
            <p role="status" className="inline-chat-status">
              {t("Reading your history again")}
            </p>
          )}
      </TranscriptViewport>
    </>
  );
}
