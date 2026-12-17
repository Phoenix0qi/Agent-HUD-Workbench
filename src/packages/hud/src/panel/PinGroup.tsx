import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "@agent-hud/ui/format-context";
import { PanelSplit } from "./PanelSplit";
import { useWorkbench } from "./workbench-layout";
import { pinGroupRange, type PinGroupPart } from "./pin-group-layout";

export function PinGroup({
  part,
  children,
}: {
  part: PinGroupPart;
  children: ReactNode;
}) {
  const t = useT();
  const { sizes } = useWorkbench();
  const content = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState(0);
  useLayoutEffect(() => {
    const node = content.current;
    if (!node) return;
    const measure = () => {
      if (node.offsetHeight) setNatural(node.offsetHeight);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, []);
  const range = pinGroupRange(part, natural, sizes);
  return (
    <>
      <div
        className="hud-pin-group-viewport"
        data-group={part}
        style={{ height: natural && sizes[part] ? range.height : undefined }}
      >
        <div ref={content}>{children}</div>
      </div>
      <PanelSplit
        part={part}
        style={{ height: range.gap }}
        label={
          part === "globalPins"
            ? t("Resize global pins and spacing")
            : t("Resize pinned projects and spacing")
        }
        range={range}
        measure={() =>
          pinGroupRange(part, content.current?.offsetHeight || natural, sizes)
        }
      />
    </>
  );
}
