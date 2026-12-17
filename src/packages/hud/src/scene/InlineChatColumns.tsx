import { useWorkbench, clampSize } from "../panel/workbench-layout";
import { PanelSplit } from "../panel/PanelSplit";
import { useT } from "@agent-hud/ui/format-context";
import type { ComponentProps, CSSProperties, ReactNode } from "react";
import { InlineSessionChat } from "../panel/InlineSessionChat";
import { stackedListHeight } from "./session-panel-height";
type Chat = ComponentProps<typeof InlineSessionChat>;

/** Both panes scroll in the same native HUD window. On a narrow display
 * the usage list stays above the conversation and gets its own scroll area. */
export function InlineChatColumns({
  selection,
  light,
  handoff,
  before,
  scrollbarOpacity,
  width,
  height,
  usageWidth,
  overviewRange,
  usage,
}: Omit<Chat, "selection"> & {
  selection: Chat["selection"] | null;
  before: boolean;
  scrollbarOpacity: number;
  width: number;
  height: number;
  usageWidth: number;
  overviewRange?: {
    value: number;
    min: number;
    max: number;
    centerRoom?: number;
  };
  usage: (height: number) => ReactNode;
}) {
  const { sizes } = useWorkbench(),
    t = useT();
  const stacked = !!selection && (width < 660 || !overviewRange);
  const gap = 10;
  const natural = stackedListHeight(height, gap);
  const minStack = Math.max(70, Math.min(140, Math.round(height * 0.3)));
  const maxStack = Math.max(minStack, height - gap - 235);
  const listHeight = stacked
    ? clampSize(sizes.stack ?? natural, minStack, maxStack)
    : height;
  const maxWidth = width - gap - 304;
  const listWidth = clampSize(usageWidth, 300, maxWidth);
  const columns =
    !selection || stacked
      ? "minmax(0,1fr)"
      : before
        ? `minmax(0, 1fr) ${gap}px ${listWidth}px`
        : `${listWidth}px ${gap}px minmax(0, 1fr)`;
  // Keep the overview in the same DOM position throughout open, switch
  // and close. React then preserves footer controls, scroll and focus.
  return (
    <div
      className={selection ? "hud-inline-chat-layout" : "hud-overview-layout"}
      data-stacked={stacked}
      style={
        {
          "--hud-chat-scrollbar-opacity": scrollbarOpacity,
          display: "grid",
          width,
          // The motion shell may still be at the previous width for one
          // paint. Keep the overview flush against a right-edge dock.
          marginLeft: before ? "calc(100% - " + width + "px)" : undefined,
          gridTemplateColumns: columns,
          gridTemplateRows: stacked
            ? `${listHeight}px ${gap}px minmax(0, 1fr)`
            : "minmax(0, 1fr)",
          height,
        } as CSSProperties
      }
    >
      <div
        style={
          {
            gridColumn: selection && !stacked && before ? 3 : 1,
            gridRow: 1,
            minWidth: 0,
            overflow: "auto",
            scrollbarWidth: "thin",
            ...(stacked
              ? { "--hud-stacked-list-height": `${listHeight}px` }
              : {}),
          } as CSSProperties
        }
      >
        {usage(listHeight)}
      </div>
      {selection &&
        (stacked ? (
          <PanelSplit
            part="stack"
            label={t("Resize stacked conversation")}
            range={{ min: minStack, max: maxStack, value: listHeight }}
            style={{ gridRow: 2, gridColumn: 1 }}
          />
        ) : (
          <PanelSplit
            part="width"
            grip="columns"
            vertical
            direction={before ? -1 : 1}
            label={t("Resize conversation columns")}
            range={
              overviewRange ?? { min: 300, max: maxWidth, value: listWidth }
            }
            style={{ gridRow: 1, gridColumn: 2 }}
          />
        ))}
      {selection && (
        <div
          style={{
            gridColumn: stacked || before ? 1 : 3,
            gridRow: stacked ? 3 : 1,
            display: "grid",
            gridTemplateRows: "minmax(232px, 1fr)",
            minWidth: 0,
            minHeight: 0,
            overflowY: "auto",
          }}
        >
          <InlineSessionChat
            selection={selection}
            light={light}
            handoff={handoff}
          />
        </div>
      )}
    </div>
  );
}
