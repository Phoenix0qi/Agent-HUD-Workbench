import { ComposerSplit } from "./WorkbenchSections";
import { ChatHeading, ReturnToParent } from "./ChatHeading";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { InspectTarget } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { ReturnToWindowButton } from "../ReturnToWindowButton";
import { DestinationNotice } from "./DestinationNotice";
import { usePanelServices, type SessionChatServices } from "../PanelContext";
import { InlineTranscript } from "./InlineTranscript";
import { useTranscriptFormat } from "./TranscriptFormat";
import {
  NewChatDestination,
  useNewChatDestination,
} from "./NewChatDestination";
import { invalidateTail } from "./chat-tail-cache";
import { noteDelivery } from "./chat-outbox";
import { shouldCloseAfterReturn } from "./return-to-session";
export { ReturnToWindowButton };
import {
  chatDraftKey,
  closeInlineSession,
  openInlineSession,
  deliverySummary,
  setDraftText,
  submitDraft,
  useChatDraft,
  type InlineSessionSelection,
} from "./inline-session-state";
import { DraftReceipt, sendLabel } from "./DraftReceipt";
import "./inline-session-chat.css";
import { ChatSendActions } from "./ChatSendActions";
import { replyDestination } from "./destination-state";

import { useChatDestinations } from "./chat-destinations";
import { GoalHint } from "./GoalHint";
import { goalKind } from "./goal-intent";
export { useChatDestinations };
export function InlineSessionChat({
  selection,
  light,
  handoff,
}: {
  selection: InlineSessionSelection;
  light: boolean;
  handoff?: () => void;
}) {
  const service = usePanelServices()?.chat;
  const transcriptFormat = useTranscriptFormat();
  if (!service) return null;
  return (
    <SessionChatPane
      key={
        selection.kind === "new"
          ? JSON.stringify(["new", selection.folder, selection.preferredClient])
          : "session"
      }
      service={service}
      selection={selection}
      preferredFolder={selection.kind === "new" ? selection.folder : undefined}
      light={light}
      onClose={closeInlineSession}
      onStarted={openInlineSession}
      transcriptFormat={transcriptFormat}
      windowButton={
        selection.kind === "session" && (
          <ReturnToWindowButton
            key={JSON.stringify([selection.source, selection.id])}
            id={handoff ? selection.id : undefined}
            source={selection.source}
            color="var(--chat-ink)"
            edge="var(--chat-border)"
            onOpened={() => {
              if (shouldCloseAfterReturn(selection)) handoff?.();
            }}
          />
        )
      }
    />
  );
}

export function SessionChatPane({
  service,
  selection,
  light,
  onClose,
  onStarted,
  active = true,
  preferredFolder = "",
  transcriptFormat,
  windowButton,
}: {
  service: SessionChatServices;
  selection: InlineSessionSelection;
  light: boolean;
  onClose?: () => void;
  onStarted?: (session: { id: string; source: string; title: string }) => void;
  active?: boolean;
  preferredFolder?: string;
  transcriptFormat?: ReturnType<typeof useTranscriptFormat>;
  windowButton?: ReactNode;
}) {
  const t = useT();
  const isNew = selection.kind === "new";
  const ancestors = !isNew ? selection.ancestors : undefined;
  const [creating, setCreating] = useState(false);
  const listing = useChatDestinations(
    service,
    active && !ancestors,
    isNew ? undefined : selection.id,
    isNew ? undefined : selection.source,
    isNew,
  );
  const { targets, error } = listing;
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const identity =
    selection.kind === "new"
      ? "new"
      : JSON.stringify([selection.source, selection.id]);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [identity],
  );
  const destination = useNewChatDestination(
    targets?.starts,
    preferredFolder,
    isNew,
    isNew ? selection.preferredClient : undefined,
    isNew && selection.folder !== undefined,
    targets?.catalogPending,
  );
  const target: InspectTarget = isNew
    ? destination.target
    : { kind: "session", client: selection.source, sessionId: selection.id };
  const { client } = target;
  const { row, eligible: canReply } = replyDestination(
    targets,
    error,
    client,
    isNew ? "" : selection.id,
  );
  const key = isNew ? destination.key : chatDraftKey(target);
  const draft = useChatDraft(key);
  const eligible = isNew ? destination.eligible : canReply;
  const goal = goalKind(draft.text, isNew, client);
  const canSend =
    !ancestors &&
    !creating &&
    (!goal || goal === "set") &&
    eligible &&
    !targets?.demo &&
    Boolean(draft.text.trim()) &&
    !draft.sending &&
    draft.result?.state !== "uncertain";
  const prompt = isNew ? t("First message") : t("Reply to this session");
  const checkingTargets = !targets && !error;
  const receipt = deliverySummary(draft.result, t);

  const goalReceipt = draft.goalSet && draft.result?.state === "taken";
  const shortStatus = goalReceipt
    ? ""
    : receipt || (checkingTargets ? t("Checking available sessions…") : "");

  const running = !goal && row?.state === "running";
  const immediate = running && row.steerable === true;
  async function send(queueOnly = running && !immediate) {
    if (!canSend) return;
    const current = generation.current;
    const sent = Date.now();
    const result = await submitDraft(
      target,
      (to, words) => service.send(to, words, queueOnly),
      key,
    );
    if (result) noteDelivery(service, target, draft.text, result, sent);
    if (result && target.kind === "session")
      invalidateTail(service, target.client, target.sessionId);
    if (generation.current !== current || !result) return;
    if (isNew && result.state === "started" && result.sessionId) {
      onStarted?.({
        id: result.sessionId,
        source: client,
        title: draft.text.trim().split(/\r?\n/)[0].slice(0, 80),
      });
    } else if (!isNew) {
      setRevision((n) => n + 1);
    }
  }

  return (
    <aside
      className="inline-session-chat"
      tabIndex={-1}
      data-light={light}
      aria-label={t("Session conversation")}
      style={{ colorScheme: light ? "light" : "dark" }}
    >
      <ChatHeading
        selection={selection}
        onClose={onClose}
        state={row?.state}
        transcriptFormat={transcriptFormat}
      />
      {isNew ? (
        <NewChatDestination
          value={destination}
          createProject={
            onClose && !targets?.demo ? service.createProject : undefined
          }
          creating={creating}
          setCreating={setCreating}
          sending={draft.sending}
          projectLabel={
            destination.target.folder === preferredFolder
              ? selection.label
              : undefined
          }
        />
      ) : (
        <InlineTranscript
          key={JSON.stringify([client, selection.id, selection.arrival])}
          service={service}
          id={selection.id}
          source={client}
          revision={revision}
          updatedAt={row?.updatedAt}
          queue={row?.queuedInputs}
          active={active}
          markdown={transcriptFormat?.format === "markdown"}
        />
      )}
      {ancestors?.length ? (
        <ReturnToParent ancestors={ancestors} />
      ) : (
        <>
          {onClose && <ComposerSplit />}
          <form
            className="inline-chat-compose"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            {goalReceipt && (
              <p role="status" className="inline-chat-status">
                {draft.result?.reason}
              </p>
            )}
            <DestinationNotice
              listing={listing}
              target={target}
              eligible={eligible}
              reason={row?.reason}
              inline={!!onClose}
              delivered={!!receipt || goalReceipt}
            />
            {draft.result && !receipt && (
              <DraftReceipt
                draftKey={key}
                result={draft.result}
                text={draft.text}
              />
            )}
            {goal && !draft.result && <GoalHint kind={goal} />}
            <label className="inline-chat-input">
              <textarea
                value={draft.text}
                readOnly={draft.sending || creating}
                rows={isNew ? 5 : 3}
                aria-label={prompt}
                placeholder={prompt}
                onChange={(e) => setDraftText(key, e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (
                    e.nativeEvent.isComposing ||
                    e.nativeEvent.keyCode === 229
                  )
                    return;
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!e.repeat) e.currentTarget.form?.requestSubmit();
                  }
                }}
              />
            </label>
            <ChatSendActions
              windowButton={windowButton}
              status={shortStatus}
              running={running}
              immediate={immediate}
              onQueue={
                immediate && row?.queueable !== false
                  ? () => void send(true)
                  : undefined
              }
              disabled={!canSend}
              sending={draft.sending}
              label={
                goal === "set" && !draft.sending
                  ? t("Set goal")
                  : sendLabel(draft.sending, draft.result, isNew, t)
              }
            />
          </form>
        </>
      )}
    </aside>
  );
}
