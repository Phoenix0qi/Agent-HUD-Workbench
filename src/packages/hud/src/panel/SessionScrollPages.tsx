import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  Session,
  SessionsQuery,
  SessionsResponse,
} from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { usePanelQuery } from "../PanelContext";
import { useInlineSessionSelection } from "./inline-session-state";
import { useSessionFind } from "./session-find";
import { sessionNavigation } from "./session-navigation";
import { restoreSessionRows } from "./session-row-scroll";

const viewports = new Map<
  string,
  { offset: number; top: number; groups: Map<string, number> }
>();
function viewport(key: string) {
  let value = viewports.get(key);
  if (!value) {
    value = { offset: 0, top: 0, groups: new Map() };
    viewports.set(key, value);
    if (viewports.size > 20) viewports.delete(viewports.keys().next().value!);
  }
  return value;
}

type QueryProps = {
  params: SessionsQuery;
  revision?: number | string;
  active: boolean;
  onPage: (offset: number, page: SessionsResponse) => void;
};
type Memory = ReturnType<typeof viewport>;
function NextPage({
  offset,
  memory,
  ...props
}: QueryProps & { offset: number; memory: Memory }) {
  const t = useT();
  const marker = useRef<HTMLDivElement>(null);
  const [requested, setRequested] = useState(memory.offset >= offset);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const element = marker.current;
    if (
      !element ||
      element.closest("[data-hud-measurement]") ||
      requested ||
      !props.active
    )
      return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          memory.offset = Math.max(memory.offset, offset);
          setRequested(true);
        }
      },
      {
        root: element.closest(".hud-session-rows"),
        rootMargin: "0px 0px 100px",
      },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [offset, requested, props.active, memory]);
  if (!requested)
    return <div ref={marker} aria-hidden="true" style={{ height: 1 }} />;
  return (
    <Page
      key={retry}
      {...props}
      offset={offset}
      memory={memory}
      retry={() => setRetry((n) => n + 1)}
      label={t("Retry")}
    />
  );
}
function Page({
  params,
  revision,
  active,
  onPage,
  offset,
  memory,
  retry,
  label,
}: QueryProps & {
  offset: number;
  memory: Memory;
  retry: () => void;
  label: string;
}) {
  const answer = usePanelQuery<SessionsResponse>(
    "sessions",
    { ...params, offset },
    revision,
    active,
  );
  const page = answer.data;
  useEffect(() => {
    if (page) onPage(offset, page);
  }, [offset, page, onPage]);
  if (answer.error)
    return (
      <button type="button" title={answer.error} onClick={retry}>
        {label}
      </button>
    );
  if (!page) return null;
  return (
    <>
      {page.nextOffset != null && page.nextOffset > offset && (
        <NextPage
          key={page.nextOffset}
          params={params}
          revision={revision}
          active={active}
          offset={page.nextOffset}
          onPage={onPage}
          memory={memory}
        />
      )}
    </>
  );
}

/** The native HUD can render the panel in a new subtree as its chat opens.
 * Restore the scroll position once the previously visible pages are available. */
export function SessionScrollPages({
  children,
  rows,
  next,
  viewportKey,
  busy,
  refreshingPins,
  ...props
}: Omit<QueryProps, "onPage"> & {
  children: (rows: Session[], partial: boolean) => ReactNode;
  rows: Session[];
  next?: number | null;
  viewportKey: string;
  busy?: boolean;
  refreshingPins?: boolean;
}) {
  const t = useT();
  const element = useRef<HTMLDivElement>(null);
  const key = JSON.stringify(props.params);
  const memory = viewport(viewportKey);
  useEffect(() => {
    const box = element.current;
    if (box && props.active && !box.closest("[data-hud-measurement]"))
      return sessionNavigation(box);
  }, [props.active, viewportKey]);
  const selected = useInlineSessionSelection();
  const { locate } = useSessionFind(true);
  const selectedKey =
    selected?.kind === "session"
      ? JSON.stringify([selected.source, selected.id])
      : undefined;
  const [pages, setPages] = useState(
    () => new Map<number, { key: string; page: SessionsResponse }>(),
  );
  const onPage = useCallback(
    (offset: number, page: SessionsResponse) => {
      setPages((before) =>
        before.get(offset)?.page === page && before.get(offset)?.key === key
          ? before
          : new Map(before).set(offset, { key, page }),
      );
    },
    [key],
  );
  const loaded = [...rows];
  // Pinning in a deep page shifts every offset. Keep the old page chain
  // intact until all previously visible offsets have been repopulated.
  const committed = useRef<{
    rows: Session[];
    more: boolean;
  } | null>(null);
  let cursor = next;
  let pending = refreshingPins;
  while (cursor != null) {
    const chunk = pages.get(cursor);
    if (!chunk || chunk.key !== key) {
      pending ||= Boolean(chunk);
      break;
    }
    const { page } = chunk;
    loaded.push(...page.items);
    cursor =
      page.nextOffset != null && page.nextOffset > cursor
        ? page.nextOffset
        : null;
  }
  const shown =
    pending && committed.current
      ? committed.current
      : { rows: loaded, more: cursor != null };
  useLayoutEffect(() => {
    if (!pending) committed.current = shown;
  }, [pending, shown]);
  useLayoutEffect(() => {
    const box = element.current;
    if (!box || box.closest("[data-hud-measurement]")) return;
    return restoreSessionRows(
      box,
      memory.top,
      Boolean(selectedKey),
      memory.groups,
      !!locate,
    );
  }, [memory, selectedKey, locate?.serial]);
  return (
    <div
      ref={element}
      role="region"
      aria-busy={busy}
      inert={busy}
      aria-label={t("Session list")}
      tabIndex={0}
      className="hud-session-rows"
      onPointerDownCapture={(e) => {
        // A click can remount the list before the last scroll event arrives.
        memory.top = e.currentTarget.scrollTop;
      }}
      onScrollCapture={(e) => {
        const group = e.target;
        if (
          group instanceof HTMLElement &&
          group.matches(".hud-pin-group-viewport") &&
          group.offsetHeight
        ) {
          memory.groups.set(group.dataset.group!, group.scrollTop);
        }
      }}
      onScroll={(e) => {
        if (e.currentTarget.offsetHeight)
          memory.top = e.currentTarget.scrollTop;
      }}
    >
      {children(shown.rows, shown.more)}
      {next != null && next > 0 && (
        <NextPage
          key={key + ":" + next}
          {...props}
          onPage={onPage}
          offset={next}
          memory={memory}
        />
      )}
    </div>
  );
}
