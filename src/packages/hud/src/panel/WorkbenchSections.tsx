import {
  Fragment,
  type ReactNode,
  type CSSProperties,
  useRef,
  useLayoutEffect,
  useState,
} from "react";
import { useT } from "@agent-hud/ui/format-context";
import { PanelSplit } from "./PanelSplit";
import { useWorkbench } from "./workbench-layout";

function listRange(node?: HTMLElement) {
  const box = node?.closest(".hud-managed-sections");
  const parent = box?.closest(".hud-source-hover-panel");
  const available = parent
    ? (parseFloat((parent as HTMLElement).style.maxHeight) ||
        window.innerHeight) - 110
    : window.innerHeight - 145;
  const stacked = !!box?.closest(".hud-inline-chat-layout[data-stacked=true]");
  return {
    value: box?.querySelector(".hud-managed-session-slot")?.clientHeight || 340,
    min: stacked ? 85 : 120,
    max: Math.max(120, available),
  };
}
export function BelowSessions({
  entries,
}: {
  entries: { key: string; content: ReactNode }[];
}) {
  const t = useT();
  const { sizes } = useWorkbench();
  if (!entries.length) return null;
  return (
    <>
      <PanelSplit
        part="sessions"
        label={t("Resize session list")}
        range={listRange()}
        measure={listRange}
      />
      <div
        className="hud-managed-after"
        style={
          {
            "--quota-size": sizes.quota ? sizes.quota + "px" : undefined,
            "--chart-size": sizes.chart ? sizes.chart + "px" : undefined,
          } as CSSProperties
        }
      >
        {entries.map(({ key, content }) => {
          const part =
            key === "blocks" ? "quota" : key === "tokens" ? "chart" : null;
          const range =
            part === "chart"
              ? { min: 25, max: 270, value: 40 }
              : { min: 60, max: 500, value: 110 };
          return (
            <Fragment key={key}>
              {content}
              {part && (
                <PanelSplit
                  part={part}
                  label={
                    part === "chart"
                      ? t("Resize token chart")
                      : t("Resize quota panel")
                  }
                  range={range}
                  measure={(node) => {
                    const prev = node.previousElementSibling;
                    const target =
                      part === "chart"
                        ? prev?.querySelector(".hud-source-token-histogram")
                        : prev;
                    return {
                      ...range,
                      value: target?.clientHeight || range.value,
                    };
                  }}
                />
              )}
            </Fragment>
          );
        })}
      </div>
    </>
  );
}

export function ComposerSplit() {
  const t = useT();
  const { sizes } = useWorkbench();
  const marker = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(200);
  useLayoutEffect(() => {
    const chat = marker.current?.closest<HTMLElement>(".inline-session-chat");
    if (!chat) return;
    const measure = () => {
      const heading =
        chat.querySelector(".inline-chat-heading")?.clientHeight ?? 65;
      const compose =
        chat.querySelector(".inline-chat-compose")?.clientHeight ?? 120;
      const text = chat.querySelector("textarea")?.offsetHeight ?? 68;
      setRoom(
        Math.max(
          38,
          Math.min(480, chat.clientHeight - heading - compose + text - 62),
        ),
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(chat);
    for (const child of chat.children) observer.observe(child);
    measure();
    return () => observer.disconnect();
  }, []);
  const field = marker.current?.parentElement?.querySelector("textarea");
  const range = { min: 38, max: room, value: field?.offsetHeight ?? 68 };
  const height = Math.min(
    room,
    sizes.composer ?? (field?.rows === 5 ? 105 : 68),
  );
  useLayoutEffect(() => {
    const chat = marker.current?.parentElement;
    chat?.style.setProperty("--compose-height", height + "px");
    return () => {
      chat?.style.removeProperty("--compose-height");
    };
  }, [height]);
  return (
    <div ref={marker} className="hud-compose-divider">
      <PanelSplit
        part="composer"
        label={t("Resize reply box")}
        range={range}
        direction={-1}
        measure={(node) => ({
          ...range,
          value:
            node.closest(".inline-session-chat")?.querySelector("textarea")
              ?.offsetHeight ?? range.value,
        })}
      />
    </div>
  );
}
