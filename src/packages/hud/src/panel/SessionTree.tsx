import { useState } from "react";
import { ChevronDown, ChevronRight, GitBranch } from "lucide-react";
import type { Session, SessionsResponse } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { sessionStatus } from "@agent-hud/ui/lib/session-status";
import { usePanelQuery } from "../PanelContext";
import {
  openInlineSession,
  useInlineSessionSelection,
} from "./inline-session-state";
import { SessionTokens } from "./SessionTokens";
import { sessionKey } from "./session-pins";
import { directChildren } from "./session-tree";
import "./session-tree.css";

type Props = {
  path: Session[];
  active: boolean;
  revision?: number | string;
  onDetails?: (session: Session) => void;
};

const pageSize = 16;

export function SessionTree(props: Props) {
  const [open, setOpen] = useState(false);
  const t = useT();
  const item = props.path.at(-1)!;
  const label = t("Sub-agents ({{total}})", { total: item.childCount ?? 0 });
  const root = props.path.length === 1;
  if (!item.childCount || props.path.length > 32) return null;
  return (
    <div
      className={root ? "hud-session-tree" : "hud-subtree"}
      onContextMenu={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="hud-branches"
        title={label + " · " + item.title}
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {root && <GitBranch size={13} aria-hidden />}
        {root ? item.childCount : label}
        {open ? (
          <ChevronDown size={13} aria-hidden />
        ) : (
          <ChevronRight size={13} aria-hidden />
        )}
      </button>
      {open && <Children {...props} />}
    </div>
  );
}

function Children({ path, active, revision, onDetails }: Props) {
  const t = useT();
  const selected = useInlineSessionSelection();
  const [offset, setOffset] = useState(0);
  const [attempt, retry] = useState(0);
  const parent = path.at(-1)!;
  const answer = usePanelQuery<SessionsResponse>(
    "sessions",
    {
      parentId: parent.id,
      source: parent.source,
      rootsOnly: false,
      scope: "all",
      includeTitleHints: true,
      limit: pageSize,
      offset,
    },
    JSON.stringify([revision, attempt]),
    active,
  );
  const data = answer.data;
  const children = directChildren(path, data?.items ?? []);
  const next = data?.nextOffset;
  return (
    <div
      className="hud-child-list"
      role="group"
      aria-label={parent.title}
      aria-busy={!data && !answer.error}
    >
      {answer.error ? (
        <button type="button" onClick={() => retry((v) => v + 1)}>
          {t("Retry")}
        </button>
      ) : (
        !children.length && (
          <small role="status">
            {t(data ? "No sessions match" : "Loading sessions")}
          </small>
        )
      )}
      {children.map((child) => {
        const status = sessionStatus(child, t);
        const title = child.title || t("(untitled session)");
        const current =
          selected?.kind === "session" &&
          selected.source === child.source &&
          selected.id === child.id;
        return (
          <div key={sessionKey(child)} className="hud-child">
            <button
              type="button"
              className="hud-child-label"
              data-state={child.state}
              aria-pressed={current}
              title={[title, child.titleHint, status, t("Read only")]
                .filter(Boolean)
                .join("\n")}
              onClick={() =>
                onDetails
                  ? onDetails(child)
                  : openInlineSession(child, undefined, path)
              }
            >
              <span>{title}</span>
              <small>{status}</small>
              <SessionTokens session={child} />
            </button>
            <SessionTree
              path={[...path, child]}
              active={active}
              revision={revision}
              onDetails={onDetails}
            />
          </div>
        );
      })}
      {(offset > 0 || next != null) && (
        <div className="hud-child-nav">
          <button
            type="button"
            disabled={offset === 0}
            onClick={() => setOffset((v) => Math.max(0, v - pageSize))}
          >
            {t("Back")}
          </button>
          <small>
            {offset + 1}–{offset + children.length} /{" "}
            {data?.total ?? parent.childCount}
          </small>
          <button
            type="button"
            disabled={next == null || next <= offset}
            onClick={() => {
              if (next != null) setOffset(next);
            }}
          >
            {t("Next")}
          </button>
        </div>
      )}
    </div>
  );
}
