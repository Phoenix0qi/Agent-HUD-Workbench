import { useEffect, useRef, useState } from "react";
import { useFormat, useT } from "@agent-hud/ui/format-context";
import {
  Page,
  Row,
  Section,
  type SettingsPaneProps,
} from "./SettingsPrimitives";
import { SmallButton } from "./SettingsControls";

const upstream = "https://github.com/jazzenchen/agent-hud-open";
type Report = {
  status:
    | "ahead"
    | "identical"
    | "different"
    | "diverged"
    | "behind"
    | "error"
    | "unsupported"
    | "demo";
  base?: string;
  checkedAt?: string;
  reason?: string;
  ahead?: number;
  tip?: string;
};

export function UpdatesPane({
  snapshot,
  action,
  active = true,
}: SettingsPaneProps) {
  const t = useT();
  const { language } = useFormat();
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const previousAttempt = useRef(0);
  const demo = snapshot.mode === "demo";
  useEffect(() => {
    if (!active) return;
    let live = true;
    const refresh = previousAttempt.current !== attempt;
    previousAttempt.current = attempt;
    setBusy(true);
    void action("check_upstream", { refresh })
      .then((result) => {
        if (live) setReport(result as Report);
      })
      .catch(() => {
        if (live) setReport({ status: "error" });
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [action, active, attempt, demo]);

  if (report?.status === "unsupported") {
    return (
      <Page>
        <Section>
          <Row
            title={t("Automatic updates")}
            subtitle={t("This build does not update itself.")}
          >
            <SmallButton disabled>{t("Unavailable")}</SmallButton>
          </Row>
        </Section>
      </Page>
    );
  }

  function status() {
    if (demo) return t("Upstream checks are available in the live workbench.");
    if (busy || !report) return t("Checking…");
    switch (report.status) {
      case "ahead":
        return t("New upstream commits ({{total}})", {
          total: report.ahead ?? 0,
        });
      case "identical":
        return t("The workbench includes the current upstream revision.");
      case "different":
        return t("The upstream branch has changed.");
      case "diverged":
        return t("The upstream history has diverged.");
      case "behind":
        return t("The upstream branch points to an earlier revision.");
      case "error":
        return report.reason === "limited"
          ? t("GitHub rate limit reached. Try again later.")
          : t("Could not reach the upstream repository. Try again.");
    }
  }

  const compare = report?.base
    ? `${upstream}/compare/${report.base}...${report.tip ?? "main"}`
    : upstream;
  return (
    <Page>
      <Section
        title={t("Upstream repository")}
        footer={t(
          "Opening this page checks GitHub. Upstream changes can be reviewed before merging them into the workbench.",
        )}
      >
        <Row
          title="jazzenchen/agent-hud-open"
          subtitle={<span role="status">{status()}</span>}
          detail={
            report?.checkedAt &&
            t("Last checked {{time}}", {
              time: new Date(report.checkedAt).toLocaleString(language),
            })
          }
        >
          <SmallButton
            disabled={busy || demo}
            onClick={() => setAttempt((n) => n + 1)}
          >
            {t("Check now")}
          </SmallButton>
        </Row>
        <Row
          title={t("Source comparison")}
          subtitle={
            report?.base &&
            t("Includes upstream revision {{revision}}", {
              revision: report.base.slice(0, 10),
            })
          }
        >
          <a href={compare}>{t("View on GitHub")}</a>
        </Row>
        <Row title={t("Official releases")}>
          <a href={upstream + "/releases"}>{t("Release notes")}</a>
        </Row>
      </Section>
    </Page>
  );
}
