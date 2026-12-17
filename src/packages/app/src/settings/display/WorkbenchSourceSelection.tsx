import type { PanelLayout, Snapshot } from "@agent-hud/protocol";
import { HUDArtwork } from "@agent-hud/hud/HUDArtwork";
import {
  selectedWorkbenchAgents,
  toggleWorkbenchAgent,
  workbenchAgentOptions,
} from "@agent-hud/hud/workbench-agents";
import { Switch } from "@agent-hud/ui/components/switch";
import { useT } from "@agent-hud/ui/format-context";
import { MoreRows, Notice, Row, Section } from "../SettingsPrimitives";
import { useLightTheme } from "../agent-plugins/use-status";
import { usePending } from "../use-pending";

export function WorkbenchSourceSelection({
  snapshot,
  layout,
  onLayout,
}: {
  snapshot: Snapshot;
  layout: PanelLayout;
  onLayout: (layout: PanelLayout) => Promise<unknown>;
}) {
  const t = useT();
  const light = useLightTheme();
  const { pending, error, run } = usePending();
  const shown = selectedWorkbenchAgents(layout);
  const options = workbenchAgentOptions(snapshot, layout);
  const primary = options.filter((a) => a.preferred || shown.includes(a.key));
  const other = options.filter((a) => !a.preferred && !shown.includes(a.key));
  const row = (agent: (typeof options)[number]) => {
    const on = shown.includes(agent.key);
    const last = on && shown.length === 1;
    return (
      <Row
        key={agent.key}
        title={agent.name}
        subtitle={last ? t("One agent always stays.") : undefined}
        icon={<HUDArtwork source={agent.key} size={18} light={light} />}
      >
        <Switch
          aria-label={t("Show {{agent}}", { agent: agent.name })}
          checked={on}
          disabled={last || pending}
          onCheckedChange={() =>
            void run(() => onLayout(toggleWorkbenchAgent(layout, agent.key)))
          }
        />
      </Row>
    );
  };
  return (
    <Section
      title={t("Agents on this HUD")}
      subtitle={t(
        "Choose which sources appear on the HUD and in the quota summary.",
      )}
    >
      {primary.map(row)}
      {other.length > 0 && (
        <MoreRows label={t("Other agents")}>{other.map(row)}</MoreRows>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </Section>
  );
}
