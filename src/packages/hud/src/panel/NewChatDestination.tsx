import { matchFolder, chooseStart } from "./project-destination";
import { ProjectCreator } from "./ProjectCreator";
import type { SessionChatServices } from "../PanelContext";
import { useLayoutEffect, useState } from "react";
import type { InspectStart } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { clientDisplayName } from "../IslandNews";
import { bindNewDraft, chatDraftKey } from "./inline-session-state";

function destination(client: string, folder: string) {
  const target = { kind: "new" as const, client, folder };
  return { target, key: chatDraftKey(target) };
}

export function useNewChatDestination(
  offers: InspectStart[] | undefined,
  preferredFolder: string,
  enabled: boolean,
  preferredClient?: string,
  scoped = false,
  catalogPending = false,
) {
  const [choice, setChoice] = useState<ReturnType<typeof destination> | null>(
    null,
  );
  const unaddressed = destination("", preferredFolder);
  useLayoutEffect(() => {
    if (!enabled || choice || !offers?.length) return;
    // A partial catalog can be missing only the preferred client's entry
    // for a shared directory. Do not bind its draft to a different client.
    const preferred =
      catalogPending && preferredFolder
        ? offers.find((offer) => offer.client === preferredClient)
        : undefined;
    const { client, folder } = chooseStart(
      preferred ? [preferred] : offers,
      preferredFolder,
      preferredClient,
      scoped,
    );
    const initial = destination(client, folder);
    initial.key = bindNewDraft(unaddressed.key, initial.key);
    setChoice(initial);
  }, [
    enabled,
    choice,
    offers,
    preferredFolder,
    preferredClient,
    scoped,
    catalogPending,
    unaddressed.key,
  ]);
  // Keep the address and draft even if a client disappears between polls.
  // Only an explicit change of agent or project can redirect these words.
  const { target: chosen, key } = choice ?? unaddressed;
  const offer = offers?.find((s) => s.client === chosen.client);
  // A later catalog may spell the same Windows root differently. Keep
  // this draft's key, but send the exact path offered by the host.
  const matched = offer && matchFolder(offer, chosen.folder);
  const target =
    matched === undefined ? chosen : { ...chosen, folder: matched };
  const eligible = matched !== undefined;
  return {
    target,
    key,
    offer,
    offers,
    eligible,
    selectAgent: (client: string) => {
      const next = offers?.find((s) => s.client === client);
      if (next) {
        const folder = matchFolder(next, target.folder);
        setChoice(
          destination(
            client,
            folder ??
              (target.folder || scoped
                ? target.folder
                : next.withoutFolder
                  ? ""
                  : (next.folders[0] ?? "")),
          ),
        );
      }
    },
    selectFolder: (folder: string) =>
      setChoice(destination(target.client, folder)),
  };
}

export function NewChatDestination({
  value,
  sending,
  projectLabel,
  createProject,
  creating,
  setCreating,
}: {
  createProject?: SessionChatServices["createProject"];
  creating: boolean;
  setCreating: (value: boolean) => void;
  projectLabel?: string;
  value: ReturnType<typeof useNewChatDestination>;
  sending: boolean;
}) {
  const t = useT();
  const { target, offer, offers } = value;
  return (
    <div className="inline-chat-new-fields">
      {createProject && offers?.some((s) => s.client === "codex") && (
        <ProjectCreator
          create={createProject}
          disabled={sending}
          open={creating}
          setOpen={setCreating}
        />
      )}
      {!creating && (
        <>
          {projectLabel && (
            <strong className="hud-new-project-label" title={target.folder}>
              {projectLabel}
            </strong>
          )}
          <label>
            {t("Agent")}
            <select
              value={target.client}
              disabled={!offers?.length || sending}
              onChange={(e) => value.selectAgent(e.currentTarget.value)}
            >
              {target.client && !offer && (
                <option disabled value={target.client}>
                  {clientDisplayName(target.client)}
                </option>
              )}
              {offers?.map((s) => (
                <option key={s.client} value={s.client}>
                  {clientDisplayName(s.client)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("Project")}
            <select
              value={target.folder}
              disabled={!offer || sending}
              onChange={(e) => value.selectFolder(e.currentTarget.value)}
            >
              {!value.eligible && (target.folder || target.client) && (
                <option disabled value={target.folder}>
                  {target.folder || t("Independent task")}
                </option>
              )}
              {offer?.withoutFolder && (
                <option value="">{t("Independent task")}</option>
              )}
              {offer?.folders.map((path) => (
                <option key={path} value={path}>
                  {path}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
    </div>
  );
}
