import type { ReactNode } from "react";
import type { Snapshot } from "@agent-hud/protocol";
import type { Direction } from "../bots/mark-director";
import type { HUDRect } from "../geometry";
import type { LayGlass } from "./glass";
import type { HUDGuide } from "../GuideDock";
import type { HUDConfig, HUDDecision, HUDUpdateNotice } from "../model";
import type { StatsTarget } from "../panel/listed-sessions";
import type { HUDFlightCommand } from "./flight-queue";
import type { HUDDragPreview, HUDDragStartArgs } from "./useHUDDrag";
import type { HUDNativePointer } from "./useHUDInteraction";

export interface HUDSceneProps {
  snapshot: Snapshot;
  config: HUDConfig;
  onConfigure?: () => void;
  /** A local screen only. Picture/preview consumers need no write access. */
  onChangeLook?: (
    patch: Partial<
      Pick<
        HUDConfig,
        "appearance" | "lightPalette" | "darkPalette" | "solidTransparency"
      >
    >,
  ) => void;
  onChatWindowWidthChange?: (width: number) => void;
  onStats?: (target?: StatsTarget) => void;
  /** The product's newer version, and the way to it (the panel footer's arrow). */
  update?: HUDUpdateNotice | null;
  onUpdate?: () => void;
  /** The native host owns movement, edge snapping and configuration commits. */
  onDragStart?: (args: HUDDragStartArgs) => void | Promise<void>;
  /** Incremented by the host after its global mouse-button owner ends a drag. */
  dragEndSequence?: number;
  /** Transient native placement; it never changes the saved source configuration. */
  dragPreview?: HUDDragPreview | null;
  nativePointer?: HUDNativePointer;
  /** A Windows host compositor, never available in the preview. */
  layGlass?: LayGlass;
  /** Whether the global pointer currently resides on this HUD's screen. */
  underPointer?: boolean;
  /** Whether an editable text field inside this HUD holds keyboard focus. */
  textFocused?: boolean;
  botDirections?: Record<string, Direction>;
  onBotLooked?: (keys: string[] | null) => void;
  glowHidden?: boolean;
  /** Host-measured camera housing in this viewport's logical coordinates. */
  notchFrame?: HUDRect;
  onRequestDecision?: (
    id: string,
    decision: HUDDecision,
  ) => void | Promise<void>;
  className?: string;
  height?: number;
  /** Parent-owned scenery, such as a desktop wallpaper. It never receives pointer events. */
  renderBackdrop?: ReactNode;
  /** A host's order to open or close the usage panel, as a demo script's
   * panel step gives (Open DemoScriptRunner: island forceOpen/forceCollapse).
   * Each new `sequence` is one order. */
  panelCommand?: { open: boolean; sequence: number };
  /** Recent flights between two agents' marks or from the person's bubble, oldest first. */
  flights?: readonly HUDFlightCommand[];
  /** The guide's small window beside the resting HUD (GuideDock). */
  guide?: HUDGuide | null;
}
