import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, RotateCcw } from "lucide-react";
import { useT } from "@agent-hud/ui/format-context";
import { usePanelServices } from "./PanelContext";
import { CardButton } from "./permissions/CardButton";

export function ReturnToWindowButton({
  id,
  source,
  onOpened,
  openClient,
  fill,
  color,
  edge,
}: {
  id?: string;
  source: string;
  onOpened?: () => void;
  openClient?: (id: string, source: string) => Promise<boolean>;
  fill?: string;
  color: string;
  edge?: string;
}) {
  const t = useT();
  const open = usePanelServices()?.openSession;
  const [status, setStatus] = useState<"idle" | "opening" | "failed">("idle");
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const unavailable = !id || !source || (!open && !openClient);
  const opening = useRef(false);
  const notice = unavailable
    ? t("Session return unavailable")
    : status === "failed"
      ? t("Couldn't return to session. Try again.")
      : "";
  async function returnToWindow() {
    if (unavailable || opening.current) return;
    opening.current = true;
    setStatus("opening");
    try {
      if (
        (openClient
          ? await openClient(id, source)
          : await open!({ id, source }, { clientOnly: true })) === true
      ) {
        if (mounted.current) {
          setStatus("idle");
          onOpened?.();
        }
        return;
      }
    } catch {
      // A client can close between collection and the user's click.
    } finally {
      opening.current = false;
    }
    if (mounted.current) setStatus("failed");
  }
  const Icon = status === "failed" ? RotateCcw : ArrowUpRight;
  return (
    <div style={{ display: "grid", justifyItems: "start", gap: 3 }}>
      <CardButton
        data-return-to-window=""
        disabled={unavailable || status === "opening"}
        aria-busy={status === "opening"}
        title={notice || t("Return to original window")}
        onClick={(event) => {
          event.stopPropagation();
          void returnToWindow();
        }}
        color={color}
        fill={fill}
        edge={edge}
        style={{ whiteSpace: "nowrap", opacity: unavailable ? 0.5 : 1 }}
      >
        <Icon size={11} strokeWidth={2.4} />
        {t("Return to window")}
      </CardButton>
      {notice && (
        <small role="status" style={{ fontSize: 11 }}>
          {notice}
        </small>
      )}
    </div>
  );
}
