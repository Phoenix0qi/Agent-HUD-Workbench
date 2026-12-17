import { projectKey } from "../project-path.ts";
import { createPinStore } from "./pin-store.ts";

const projects = createPinStore<string>(
  "agenthud.workbench.project-pin.",
  (key) => key,
  (key) => (key.trim() ? projectKey(key) : undefined),
);
export const getProjectPins = projects.getPins;
export const useProjectPins = projects.usePins;
export function toggleProjectPin(path: string) {
  const key = projectKey(path);
  if (key.trim()) projects.toggle(key);
}
