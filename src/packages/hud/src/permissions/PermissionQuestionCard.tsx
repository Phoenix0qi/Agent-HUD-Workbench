import { useT } from "@agent-hud/ui/format-context";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Check, ChevronLeft, LoaderCircle } from "lucide-react";
import type { Approval, RequestDecision } from "@agent-hud/protocol";
import { alertText, permissionColors } from "../tokens";
import { useGround } from "../ground";
import { cardColumn } from "../card-column";
import { CardButton } from "./CardButton";
import { QuestionAnswerElsewhere } from "./QuestionAnswerElsewhere";
import { QuestionHeading } from "./QuestionHeading";
import "./question-controls.css";
import { QuestionStatus } from "./QuestionStatus";
import type { useQuestionDraft } from "./useQuestionDraft";
import { QuestionPager } from "./QuestionPager";
import { QuestionDraft } from "./QuestionDraft";
import { QuestionOptions } from "./QuestionOptions";
import { isWorkbenchRequest } from "../alerts/workbench-request";
import {
  answerDecision,
  allowsQuestionSkip,
  questionAnswerMode,
} from "./question-drafts";

export function PermissionQuestionCard({
  request,
  draft,
  disabled,
  pending,
  canLocate = false,
  canOpen = false,
  opening = false,
  checking = false,
  cancelCheck,
  light = false,
  answer,
  openSettings,
  returnButton,
}: {
  request: Approval;
  draft: ReturnType<typeof useQuestionDraft>;
  disabled: boolean;
  pending: boolean;
  canLocate?: boolean;
  canOpen?: boolean;
  opening?: boolean;
  checking?: boolean;
  cancelCheck?: () => void;
  light?: boolean;
  answer: (
    decision: RequestDecision,
    delivered?: () => void,
    openFirst?: boolean,
  ) => Promise<void>;
  /** Settings, on a page such as "agents/claude"; without it the card only says where to go. */
  openSettings?: (page: string) => void;
  returnButton?: ReactNode;
}) {
  const t = useT();
  const { answers, page, setPage, changeAnswer, clear, error } = draft;
  const [editingCustomKey, setEditingCustomKey] = useState<string | null>(null);
  const customInputRef = useRef<HTMLInputElement | null>(null);

  const questions = request.questions ?? [];
  const mode = questionAnswerMode(request);
  const draftOnly = mode === "draft" && !canLocate;
  const submitsViaWindow = mode === "via-window";
  const detailText = request.detail?.trim() || null;

  const ink = (alpha: number) =>
    light ? `rgba(0,0,0,${alpha})` : `rgba(255,255,255,${alpha})`;
  const primary = "var(--ah-ink, " + ink(0.92) + ")";
  const secondary = "var(--ah-muted, " + ink(0.55) + ")";
  const tertiary = "var(--ah-faint, " + ink(0.48) + ")";
  const ground = useGround(light);
  const controls = permissionColors(ground);
  const allow = "var(--ah-action, " + controls.allowFill + ")";
  const onAllow = "var(--hud-on-question-action, " + controls.onAllow + ")";
  const signalText = alertText("warning", ground);

  const submitAllAnswers = (omitKey?: string) => {
    void answer(answerDecision(answers, questions, omitKey), clear);
  };

  const safePage = Math.min(page, Math.max(0, questions.length - 1));
  const q = questions[safePage];
  const key = q?.answerKey;
  const editingCustom = editingCustomKey === key || q?.options.length === 0;
  const focusInput = isWorkbenchRequest(request)
    ? editingCustomKey === key
    : editingCustom;
  useEffect(() => {
    // A workbench question can open over the app the person is typing in.
    if (!key || !focusInput) return;
    const input = customInputRef.current;
    if (!input || input.closest("[inert], [aria-hidden=true]")) return;
    input.focus({ preventScroll: true });
  }, [focusInput, key]);

  const dismiss = () => void answer({ kind: "leave" }, clear);
  if (mode === "client")
    return (
      <QuestionAnswerElsewhere
        request={request}
        disabled={disabled}
        light={light}
        openSettings={openSettings}
        returnButton={returnButton}
        dismiss={dismiss}
      />
    );

  const value = answers[key] ?? { selected: [] };
  const hasCustom = Boolean(value.own && value.custom?.trim());
  const isAnswered = value.selected.length > 0 || hasCustom;
  const lastQuestion = safePage + 1 === questions.length;
  const asyncQuestion =
    request.source === "codex" &&
    request.toolName === "request_user_input_async";
  const grouped =
    asyncQuestion && questions.length > 1 && (canLocate || submitsViaWindow);
  const done = questions.map(({ answerKey }) => {
    const d = answers[answerKey];
    return Boolean(d && (d.selected.length || (d.own && d.custom?.trim())));
  });
  const canAdvance = grouped
    ? done.every(Boolean)
    : draftOnly
      ? !lastQuestion
      : isAnswered;
  const go = (page: number) => {
    setEditingCustomKey(null);
    setPage(page);
  };
  const text = checking
    ? opening
      ? t("Opening and checking…")
      : t("Checking in the background…")
    : pending
      ? t("Sending…")
      : !lastQuestion && !grouped
        ? t("Next [question]")
        : canLocate || asyncQuestion
          ? t("Verify and send")
          : request.source === "codex"
            ? t("Send answer")
            : t("Submit");
  const advanceOrSubmit = (fromInput = false) => {
    if (grouped && fromInput && !disabled && isAnswered && !lastQuestion)
      return go(safePage + 1);
    if (!canAdvance || disabled) return;
    if (!lastQuestion && !grouped) go(safePage + 1);
    else submitAllAnswers();
  };

  const choices = (
    <QuestionOptions
      key={key}
      question={q}
      value={value}
      hasCustom={hasCustom}
      editingCustom={editingCustom || request.source === "codex"}
      disabled={disabled}
      light={light}
      customInputRef={customInputRef}
      changeAnswer={changeAnswer}
      setEditingCustomKey={setEditingCustomKey}
      advanceOrSubmit={() => advanceOrSubmit(true)}
    />
  );

  return (
    <div
      className="hud-question-form"
      data-route={canLocate ? "locate" : mode}
      style={cardColumn(8)}
    >
      {grouped && (
        <QuestionPager
          page={safePage}
          done={done}
          disabled={disabled}
          go={go}
        />
      )}
      <div
        key={key}
        className={asyncQuestion ? "hud-question-page" : undefined}
        style={cardColumn(8)}
      >
        <QuestionHeading
          {...{
            detailText,
            primary,
            secondary,
            tertiary,
            signalText,
            q,
            safePage,
          }}
          count={grouped ? 1 : questions.length}
        />
        {draftOnly ? (
          pending ? (
            <div role="status" style={{ fontSize: 11, color: secondary }}>
              {t("Waiting for Codex to confirm submission.")}
            </div>
          ) : (
            <QuestionDraft
              key={key}
              question={q}
              value={value}
              disabled={disabled}
              color={secondary}
              edge={ink(0.18)}
            >
              {choices}
            </QuestionDraft>
          )
        ) : (
          choices
        )}
      </div>
      <QuestionStatus
        opening={opening}
        canOpen={canOpen}
        {...{
          error,
          signalText,
          checking,
          cancelCheck,
          primary,
          secondary,
          grouped,
          canLocate,
          submitsViaWindow,
        }}
        edge={ink(0.18)}
        show={
          !pending &&
          request.source === "codex" &&
          !draftOnly &&
          (canLocate || submitsViaWindow || request.toolName === "hud_ask_user")
        }
      />
      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 6,
        }}
      >
        {returnButton}
        {draftOnly && !pending && (
          <CardButton
            disabled={disabled}
            onClick={dismiss}
            edge={ink(0.18)}
            color={secondary}
          >
            {t("Dismiss [acknowledge]")}
          </CardButton>
        )}
        {!draftOnly && allowsQuestionSkip(request) && (
          <CardButton
            disabled={disabled}
            onClick={() => {
              setEditingCustomKey(null);
              if (safePage + 1 < questions.length) {
                changeAnswer(key, { selected: [], own: false });
                setPage(safePage + 1);
              } else {
                submitAllAnswers(key);
              }
            }}
            edge={ink(0.18)}
            color={secondary}
          >
            <ArrowRight size={9} strokeWidth={2.6} />
            {t("Skip")}
          </CardButton>
        )}
        <span style={{ flex: 1, minWidth: 8 }} />
        {canOpen && !pending && (
          <CardButton
            data-open-and-send=""
            disabled={disabled || !canAdvance}
            edge={ink(0.18)}
            color={primary}
            style={{ opacity: canAdvance ? 1 : 0.45, height: "auto" }}
            onClick={() =>
              void answer(answerDecision(answers, questions), clear, true)
            }
          >
            {t("Open question and send")}
          </CardButton>
        )}
        {!grouped && safePage > 0 && (
          <CardButton
            disabled={disabled}
            onClick={() => go(safePage - 1)}
            edge={ink(0.18)}
            color={secondary}
          >
            <ChevronLeft size={9} strokeWidth={2.6} />
            {t("Back")}
          </CardButton>
        )}
        {(!draftOnly || (!lastQuestion && !pending)) && (
          <CardButton
            data-send-answer=""
            aria-busy={pending}
            disabled={disabled || !canAdvance}
            onClick={() => advanceOrSubmit()}
            fill={allow}
            color={onAllow}
            style={{ opacity: canAdvance ? 1 : 0.45 }}
          >
            {pending ? (
              <LoaderCircle size={9} className="animate-spin" />
            ) : !grouped && safePage + 1 < questions.length ? (
              <ArrowRight size={9} strokeWidth={2.6} />
            ) : (
              <Check size={9} strokeWidth={2.6} />
            )}
            {text}
          </CardButton>
        )}
      </div>
    </div>
  );
}
