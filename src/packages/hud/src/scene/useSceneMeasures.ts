import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type RefObject,
} from "react";
import { useReducedMotion } from "motion/react";
import { defaultHUDConfig } from "../model";
import type { HUDSceneProps } from "./scene-props";

export function useSceneConfig(
  supplied: HUDSceneProps["config"],
  dragPreview: HUDSceneProps["dragPreview"],
  animations: boolean,
  glass: HUDSceneProps["layGlass"],
) {
  const sourceConfig = useMemo(
    () => ({ ...defaultHUDConfig, ...supplied }),
    [supplied],
  );
  const config = useMemo(
    () => ({ ...sourceConfig, ...dragPreview }),
    [sourceConfig, dragPreview],
  );
  const reduced = useReducedMotion();
  const reduceMotion = Boolean(reduced || !config.animations || !animations);
  // Each Windows backdrop must track its own visible rectangle immediately.
  const nativeGlass = Boolean(glass && config.windowsAcrylic && !config.hidden);
  return { sourceConfig, config, reduceMotion, nativeGlass };
}

/** The canvas's real logical width, including narrow high-DPI displays. */
export function useSceneWidth(scene: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(720);
  useLayoutEffect(() => {
    if (!scene.current) return;
    setWidth(Math.max(1, scene.current.getBoundingClientRect().width));
    const observer = new ResizeObserver((entries) =>
      setWidth(Math.max(1, entries[0].contentRect.width)),
    );
    observer.observe(scene.current);
    return () => observer.disconnect();
  }, []);
  return width;
}

/** Whether the system appearance is light. */
export function useSystemLight(): boolean {
  const [light, setLight] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const change = () => setLight(media.matches);
    change();
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return light;
}
