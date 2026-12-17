import {
  memo,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { MotionConfig } from "motion/react";
import type { Snapshot } from "@agent-hud/protocol";
import { Button } from "@agent-hud/ui/components/button";
import {
  defaultHUDConfig,
  type HUDConfig,
  type HUDUpdateNotice,
} from "./model";
import { usePanelServices } from "./PanelContext";
import { useGround } from "./ground";
import { PanelDraftBar } from "./panel/PanelDraftBar";
import { PanelFooter } from "./panel/PanelFooter";
import { latestReading } from "./panel/account-labels";
import { QuotaBlocks, usePanelBlocks } from "./panel/QuotaBlocks";
import {
  card,
  densityMetrics,
  inPanelOrder,
  palette,
  type Logo,
} from "./panel/theme";
import { OwnSection, ownSectionShown } from "./panel/OwnSection";
import { ManagedPanelSections } from "./panel/ManagedPanelSections";
import {
  sessionListShare,
  useSessionListExpanded,
} from "./panel/session-list-layout";
import "./panel/session-list.css";
import { SourceIndexing } from "./panel/IndexingSection";
import { CustomControl } from "./panel/custom/CustomControl";
import { heldSections, SECTIONS } from "./panel/custom/custom-data";
import { snapshotLanguage } from "@agent-hud/ui/format";
import { useT } from "@agent-hud/ui/format-context";

export { SOURCE_PANEL } from "./panel/theme";

export interface SourceHoverPanelProps {
  config?: HUDConfig;
  snapshot: Snapshot;
  focusVendor?: string;
  light: boolean;
  Logo: Logo;
  onConfigure?: () => void;
  onStats?: () => void;
  /** The product's newer version, as Open's HUD showed it: an arrow beside
   * Statistics that opens the update in Settings. */
  update?: HUDUpdateNotice | null;
  onUpdate?: () => void;
  maxHeight?: number;
  workHeight?: number;
  active?: boolean;
  inlineAlert?: ReactNode;
}

/** Default HoverPanelView arrangement. Missing account plans and per-cycle measures remain unknown. */
export const SourceHoverPanel = memo(function SourceHoverPanel({
  config = defaultHUDConfig,
  snapshot,
  focusVendor,
  light,
  Logo,
  onConfigure,
  onStats,
  update,
  onUpdate,
  maxHeight,
  workHeight,
  active = true,
  inlineAlert,
}: SourceHoverPanelProps) {
  const colors = palette(useGround(light));
  const services = usePanelServices();
  const t = useT();
  const listExpanded = useSessionListExpanded();
  const panelElement = useRef<HTMLDivElement>(null),
    [contentWidth, setContentWidth] = useState<number>();
  useEffect(() => {
    const element = panelElement.current;
    if (!element) return;
    const measure = () => setContentWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const density = densityMetrics[config.layoutDensity] ?? densityMetrics.normal;
  const separated = config.panelLayout.style?.separators !== false;
  const carded = separated ? card(colors) : undefined;
  const custom = focusVendor ? {} : (config.panelLayout.custom ?? {});
  const customAt = (key: string) => {
    const node = custom[key];
    return node && node.hidden !== true ? (
      <CustomControl
        node={node}
        snapshot={snapshot}
        light={light}
        Logo={Logo}
        active={active}
        showReset={config.resetCountdown}
        onStats={onStats}
        section={(key, width, bare) => sectionContent(key, width, bare)}
        separated={separated}
      />
    ) : null;
  };
  const workbench = Boolean(config.workbenchSummary || services?.chat);
  const { blocks, vendorNames, summary } = usePanelBlocks({
    snapshot,
    focusVendor,
    config,
    light,
    Logo,
    active,
    onStats,
    custom,
    customAt,
    workbench,
  });
  const sectionContent = (
    key: string,
    width?: number,
    bare = false,
  ): ReactNode => {
    if (key === "blocks")
      return (
        config.quotaDetails &&
        (summary || blocks.length > 0) && (
          <QuotaBlocks
            blocks={blocks}
            custom={custom}
            layouts={config.panelLayout.blocks}
            summary={summary}
            width={width ?? contentWidth ?? config.panelWidth - 40}
            density={density}
            separated={separated}
            colors={colors}
          />
        )
      );
    return (
      ownSectionShown(key, config) && (
        <OwnSection
          id={key}
          config={config}
          snapshot={snapshot}
          focusVendor={focusVendor}
          light={light}
          Logo={Logo}
          onStats={onStats}
          active={active}
          bare={bare}
        />
      )
    );
  };
  // A section a row, column or grid of an agent's holds is drawn there instead.
  const held = new Set(
    ((config.panelSections ?? []) as string[]).flatMap((key) =>
      custom[key] ? heldSections(custom[key]) : [],
    ),
  );
  const order = config.panelSections ?? defaultHUDConfig.panelSections;
  const sections = inPanelOrder<{
    key: string;
    content: ReactNode;
    custom?: boolean;
  }>(
    [
      ...SECTIONS.filter((key) => !held.has(key)).map((key) => ({
        key,
        // In a card a section draws no line above itself.
        content: sectionContent(key, undefined, separated),
      })),
      ...((config.panelSections ?? []) as string[])
        .filter((key) => custom[key] && custom[key].hidden !== true)
        .map((key) => ({ key, content: true, custom: true })),
    ],
    workbench
      ? ["sessions", ...order.filter((key) => key !== "sessions")]
      : order,
  );
  const managed = Boolean(
    (services?.chat || services?.pictureProjectKey) &&
    workHeight &&
    config.sessionList &&
    !held.has("sessions"),
  );
  const entries = [
    {
      key: "inline-alert",
      content: inlineAlert && (
        <div key="inline-alert" data-hud-section="inline-alert" style={carded}>
          {inlineAlert}
        </div>
      ),
    },
    {
      key: "indexing",
      content: snapshot.indexing?.kind && (
        <div key="indexing" data-hud-section="indexing" style={carded}>
          <SourceIndexing snapshot={snapshot} light={light} />
        </div>
      ),
    },
    {
      key: "vendor",
      content:
        focusVendor && !vendorNames.length ? (
          <strong key="vendor" style={{ fontSize: 13, fontWeight: 600 }}>
            {focusVendor}
          </strong>
        ) : null,
    },
    ...sections
      .filter((section) => section.content)
      .map((section) => ({
        key: section.key,
        content: (
          <div
            key={section.key}
            data-hud-section={section.key}
            style={
              (section.key === "blocks" && !workbench) ||
              (section.custom && heldSections(custom[section.key]).length)
                ? undefined
                : managed && carded
                  ? card(colors, section.key)
                  : carded
            }
          >
            {section.custom ? customAt(section.key) : section.content}
          </div>
        ),
      })),
  ].filter((entry) => entry.content);
  const panel = (
    <div
      ref={panelElement}
      className="hud-source-hover-panel"
      tabIndex={services?.chat ? -1 : undefined}
      data-bare={!separated || undefined}
      data-work-light={light}
      data-density={config.layoutDensity}
      data-session-managed={managed || undefined}
      data-session-expanded={listExpanded || undefined}
      style={
        {
          "--hud-available": maxHeight ? `${maxHeight}px` : undefined,
          "--hud-work-height": workHeight ? `${workHeight}px` : "440px",
          "--hud-session-share": sessionListShare(listExpanded),
          "--hud-section-gap": `${density.section}px`,
          "--hud-block-gap": `${density.block}px`,
          "--hud-row-padding": `${density.row}px`,
          "--hud-session-gap": `${density.session}px`,
          "--hud-divided-gap": `${density.divided}px`,
          display: "flex",
          flexDirection: "column",
          gap: density.section,
          maxHeight,
          color: colors.text,
        } as CSSProperties
      }
    >
      {managed ? (
        <ManagedPanelSections entries={entries} />
      ) : (
        <div
          data-hud-natural-scroll
          className="hud-bare-scroll"
          style={{
            overflowX: "hidden",
            overflowY: "auto",
            minHeight: 0,
            scrollbarWidth: "none",
            flex: "1 1 auto",
          }}
        >
          <div
            className="hud-source-sections"
            style={{
              display: "flex",
              flexDirection: "column",
              gap: density.section,
            }}
          >
            {entries.map((entry) => entry.content)}
          </div>
        </div>
      )}
      <PanelDraftBar
        draft={services?.draft}
        language={snapshotLanguage(snapshot)}
        colors={colors}
      />
      {services?.draft?.heldUntil && (
        <Button size="xs" variant="ghost" onClick={services.draft.release}>
          {t("Finish editing")}
        </Button>
      )}
      <PanelFooter
        language={snapshotLanguage(snapshot)}
        colors={colors}
        lined={!separated}
        onConfigure={onConfigure}
        onStats={onStats}
        update={update}
        onUpdate={onUpdate}
        readAt={latestReading(snapshot)}
        onRefresh={services?.refresh}
      />
    </div>
  );
  return (
    <MotionConfig
      reducedMotion={
        config.animations && snapshot.settings.animations ? "user" : "always"
      }
    >
      {panel}
    </MotionConfig>
  );
});
