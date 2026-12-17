import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Toaster } from "sonner";
import { Tabs, TabsList, TabsTrigger } from "@agent-hud/ui/components/tabs";
import { TooltipProvider } from "@agent-hud/ui/components/tooltip";
import type { NativeMethod, Session, Snapshot } from "@agent-hud/protocol";
import { useFormat, useT } from "@agent-hud/ui/format-context";
import { LoadingState } from "./LoadingState";
import { ViewErrorBoundary } from "./ViewErrorBoundary";
import { themeFor } from "./statistics/StatsTheme";
import { PagePlaceholder } from "./statistics/dashboard/Placeholder";
import { readLayout, saveLayout } from "./lib/statistics-layout";
import { SessionReadProvider } from "./sessions/SessionRead";

// Statistics does not need the shader/bot renderer, nor the settings panes.
const Statistics = lazy(() => import("./Statistics"));
const SessionStatistics = lazy(() => import("./SessionStatistics"));
const SessionWorkspace = lazy(() => import("./sessions/SessionWorkspace"));
type Selection = {
  id: string;
  source?: string;
  title?: string;
  view?: "chat" | "record";
};
type StatisticsTarget = {
  tab?: string | null;
  sessionId?: string | null;
  source?: string | null;
};

/** Keep a visited tab's filters without loading its code before its first visit. */
function StatisticsPane({
  active,
  children,
  fallback,
  onReset,
}: {
  active: boolean;
  children: ReactNode;
  fallback: ReactNode;
  onReset: () => void;
}) {
  const [visited, setVisited] = useState(active);
  useEffect(() => {
    if (active) setVisited(true);
  }, [active]);
  if (!active && !visited) return null;
  return (
    <div style={{ display: active ? "block" : "none" }}>
      <ViewErrorBoundary onReset={onReset}>
        <Suspense fallback={fallback}>{children}</Suspense>
      </ViewErrorBoundary>
    </div>
  );
}

/** The Statistics window: its Tokens and Sessions tabs, and the tab or
 * session the host asks it to show. */
export function StatisticsWindow({
  snapshot,
  theme,
  act,
  windowActive,
  demo,
  error,
  refresh,
  sourceMenu,
}: {
  snapshot: Snapshot | null;
  theme: "dark" | "light";
  act: (
    method: NativeMethod,
    params?: Record<string, unknown>,
  ) => Promise<unknown>;
  windowActive: boolean;
  demo: boolean;
  error: string | null;
  refresh: () => Promise<unknown>;
  sourceMenu: ReactNode;
}) {
  const t = useT();
  const { language } = useFormat();
  const [saved] = useState(() => readLayout(!demo));
  const [statisticsTab, setStatisticsTab] = useState<string>(saved.tab);
  const [requestedProvider, setRequestedProvider] = useState<{
    source: string;
  } | null>(null);
  const [selectedSession, setSelectedSession] = useState<Selection | null>(
    null,
  );
  const [newSession, setNewSession] = useState(false);
  // A trip to a full record unmounts the workspace. Keep its place in memory.
  const [workspaceFilters, setWorkspaceFilters] = useState({
    project: saved.workspaceProject,
    state: saved.workspaceState,
    search: "",
  });
  const openChat = (session: Selection) => {
    setNewSession(false);
    setSelectedSession(session);
    setStatisticsTab("workspace");
  };
  const mode = useRef(demo);
  useEffect(() => {
    if (mode.current !== demo) {
      mode.current = demo;
      const next = readLayout(!demo);
      setStatisticsTab(next.tab);
      setSelectedSession(null);
      setWorkspaceFilters({
        project: next.workspaceProject,
        state: next.workspaceState,
        search: "",
      });
      return;
    }
    if (!demo && snapshot?.mode === "live")
      saveLayout({
        tab: statisticsTab,
        workspaceProject: workspaceFilters.project,
        workspaceState: workspaceFilters.state,
      });
  }, [
    demo,
    snapshot?.mode,
    statisticsTab,
    workspaceFilters.project,
    workspaceFilters.state,
  ]);
  useEffect(() => {
    if (!isTauri()) return;
    const subscription = getCurrentWebviewWindow().listen<string>(
      "statistics:tab",
      (event) => setStatisticsTab(event.payload),
    );
    return () => {
      void subscription.then((unlisten) => unlisten());
    };
  }, []);
  const sessionsRef = useRef<Session[]>([]);
  sessionsRef.current = snapshot?.sessions ?? [];
  useEffect(() => {
    if (!isTauri()) return;
    const applySession = (target: StatisticsTarget) => {
      const id = target.sessionId;
      if (!id) return;
      const session = sessionsRef.current.find(
        (s) => s.id === id && (!target.source || s.source === target.source),
      );
      setSelectedSession({
        ...session,
        id,
        source: target.source ?? session?.source,
        view: "record",
      });
      setNewSession(false);
      setStatisticsTab(
        target.tab === "workspace" && (target.source || session?.source)
          ? "workspace"
          : "sessions",
      );
    };
    const pendingSession = getCurrentWebviewWindow().listen<StatisticsTarget>(
      "statistics:session",
      (event) => {
        applySession(event.payload);
      },
    );
    const pendingProvider = getCurrentWebviewWindow().listen<{
      provider: string;
      at: number;
    }>("statistics:provider", ({ payload }) => {
      setSelectedSession(null);
      setStatisticsTab("tokens");
      if (payload.provider) setRequestedProvider({ source: payload.provider });
    });
    void Promise.all([pendingSession, pendingProvider])
      .then(() => invoke<StatisticsTarget | null>("take_statistics_target"))
      .then((target) => {
        if (!target) return;
        if (target.sessionId) applySession(target);
        else if (target.tab) {
          setStatisticsTab(target.tab);
          if (target.tab === "tokens" && target.source)
            setRequestedProvider({ source: target.source });
        }
      });
    return () => {
      void pendingSession.then((unlisten) => unlisten());
      void pendingProvider.then((unlisten) => unlisten());
    };
  }, []);
  // Before the page has anything to draw, its shape in grey.
  const placeholder = (
    <PagePlaceholder theme={themeFor(theme === "light", language)} />
  );
  return (
    <TooltipProvider>
      <div className="statistics-window" data-theme={theme}>
        <header className="statistics-toolbar" data-tauri-drag-region>
          <span className="statistics-toolbar-spacer" data-tauri-drag-region />
          <Tabs value={statisticsTab} onValueChange={setStatisticsTab}>
            <TabsList>
              <TabsTrigger value="tokens">{t("Usage")}</TabsTrigger>
              <TabsTrigger value="sessions">{t("Sessions")}</TabsTrigger>
              <TabsTrigger value="workspace">{t("Workspace")}</TabsTrigger>
            </TabsList>
          </Tabs>
          <div>{sourceMenu}</div>
        </header>
        {snapshot ? (
          <SessionReadProvider
            snapshot={snapshot}
            active={windowActive}
            theme={theme}
            tab={statisticsTab}
          >
            <StatisticsPane
              active={statisticsTab === "tokens"}
              fallback={placeholder}
              onReset={() => setSelectedSession(null)}
            >
              <Statistics
                snapshot={snapshot}
                light={theme === "light"}
                action={act}
                requestedProvider={requestedProvider}
                active={windowActive && statisticsTab === "tokens"}
                onSelectSession={(session) => {
                  setSelectedSession(session);
                  setStatisticsTab("sessions");
                }}
              />
            </StatisticsPane>
            <StatisticsPane
              active={statisticsTab === "sessions"}
              fallback={null}
              onReset={() => setSelectedSession(null)}
            >
              <SessionStatistics
                snapshot={snapshot}
                light={theme === "light"}
                action={act}
                active={windowActive && statisticsTab === "sessions"}
                initialSession={selectedSession}
                onChat={openChat}
                onClearSelection={() => setSelectedSession(null)}
              />
            </StatisticsPane>
            {statisticsTab === "workspace" && (
              <StatisticsPane
                active
                fallback={null}
                onReset={() => setSelectedSession(null)}
              >
                <SessionWorkspace
                  filters={workspaceFilters}
                  onFilter={setWorkspaceFilters}
                  snapshot={snapshot}
                  action={act}
                  active={windowActive}
                  light={theme === "light"}
                  selected={selectedSession}
                  newSession={newSession}
                  onSelect={openChat}
                  onNew={() => setNewSession(true)}
                  onClear={() => {
                    setNewSession(false);
                    setSelectedSession(null);
                  }}
                  onRecords={(session) => {
                    setSelectedSession({ ...session, view: "record" });
                    setStatisticsTab("sessions");
                  }}
                />
              </StatisticsPane>
            )}
          </SessionReadProvider>
        ) : (
          <LoadingState
            label={
              error
                ? t("Couldn’t read local activity")
                : t("Reading local activity…")
            }
            failed={!!error}
            detail={error}
            retryLabel={t("Retry")}
            onRetry={() => void refresh()}
          />
        )}
        <Toaster theme={theme} />
      </div>
    </TooltipProvider>
  );
}
