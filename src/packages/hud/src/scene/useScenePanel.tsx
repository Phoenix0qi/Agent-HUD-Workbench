import { replyHistory } from "../panel/reply-history";
import { useSessionFind } from "../panel/session-find";
import { useEffect, useMemo, type ComponentProps } from "react";
import type { Snapshot } from "@agent-hud/protocol";
import { InspectPanel } from "../inspect/InspectPanel";
import type { ClipEnd } from "../inspect/useClipEnd";
import type { HUDVendor } from "../model";
import type { PanelServices } from "../PanelContext";
import type { ListedSessions } from "../panel/listed-sessions";
import { AlertStack } from "./AlertStack";
import { useMeasured } from "./MeasuringCopy";
import { PanelBody } from "./PanelBody";

type Alerts = ComponentProps<typeof AlertStack>;
type Body = ComponentProps<typeof PanelBody>;

/** The usage panel's body: the alert on show or the clipboard's inspector
 * over the usage panel. The panel on show draws it, and so does a hidden
 * copy that measures its natural height (no `maxHeight`) for its next
 * opening, over the snapshot that copy last drew (`measured`). */
export function useScenePanel({
  snapshot,
  workHeight,
  config,
  clip,
  light,
  handoff,
  requests,
  request,
  event,
  news,
  decide,
  openSettings,
  onStats,
  inUsagePanel,
  open,
  chatOpen,
  phase,
  pointerInside,
  focusedVendor,
  footer,
  update,
  delivery,
  services,
  listed,
}: Omit<Alerts, "botLogos"> &
  Omit<Body, "alertStack" | "dismissNews" | "focusVendor"> & {
    clip: ClipEnd;
    /** The hover's phase: anything but collapsed draws the copy again. */
    phase: string;
    chatOpen: boolean;
    pointerInside: boolean;
    focusedVendor?: HUDVendor;
    services: PanelServices | null;
    listed: ListedSessions;
  }) {
  const { locate } = useSessionFind(chatOpen);
  const monitor =
    snapshot.mode === "live" && !!services?.chat && !services.pictureProjectKey;
  const events = snapshot.islandEvents?.items;
  useEffect(() => {
    if (monitor)
      replyHistory.collect(
        events ?? [],
        snapshot.sessions,
        snapshot.codexDesktopUnreadIds,
        snapshot.codexDesktopIds,
      );
  }, [
    monitor,
    events,
    snapshot.sessions,
    snapshot.codexDesktopUnreadIds,
    snapshot.codexDesktopIds,
  ]);
  useEffect(() => {
    if (!monitor) return;
    const timer = setInterval(() => replyHistory.collect([]), 60000);
    return () => clearInterval(timer);
  }, [monitor]);
  const eventContent = clip.viewing ? (
    <InspectPanel clip={clip} light={light} handoff={handoff} />
  ) : request || event ? (
    <AlertStack
      requests={requests}
      request={request}
      event={event}
      news={news}
      decide={decide}
      openSettings={openSettings}
      onStats={onStats}
      handoff={handoff}
      light={light}
      snapshot={snapshot}
      botLogos={config.botLogos}
    />
  ) : null;
  // Keep measuring the ordinary usage column behind a temporary alert. The
  // visible column still shows the alert and scrolls within its allotted space.
  const panelBody = (shown: Snapshot, maxHeight?: number) => {
    const showAlerts = !chatOpen || maxHeight !== undefined;
    return (
      <PanelBody
        snapshot={shown}
        workHeight={workHeight}
        maxHeight={maxHeight}
        alertStack={showAlerts ? eventContent : null}
        inUsagePanel={
          inUsagePanel || !!(locate && !clip.viewing && (request || event))
        }
        event={showAlerts ? event : undefined}
        open={open}
        config={
          locate && !config.sessionList
            ? { ...config, sessionList: true }
            : config
        }
        focusVendor={locate ? undefined : focusedVendor?.name}
        light={light}
        footer={footer}
        update={update}
        dismissNews={news.dismiss}
        delivery={showAlerts ? delivery : undefined}
      />
    );
  };
  // A pointer move never draws the copy again, and at rest (collapsed, no
  // card out, the pointer away) neither does a data update: it keeps the
  // snapshot it last drew and catches up as the pointer arrives, the panel
  // opens or a card comes out.
  const measuring =
    open || phase !== "collapsed" || pointerInside || Boolean(request || event);
  const configKey = useMemo(() => JSON.stringify(config), [config]);
  // What the copy draws, taken when something it shows changes.
  const measured = useMeasured(snapshot, services, listed, measuring, [
    configKey,
    workHeight,
    light,
    open,
    chatOpen,
    focusedVendor?.name,
    request,
    event,
    news.queue,
    news.ends.view === "tail" ? news.ends.tail : news.ends.view,
    clip.viewing && clip.panel.shape,
    inUsagePanel,
    delivery,
  ]);
  return { panelBody, measured };
}
