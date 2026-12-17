export type TextArea = "overview" | "chat" | "both";
export type TextScale = { overview: number; chat: number };
export const lower = 80,
  upper = 150;
export const normal: TextScale = { overview: 100, chat: 100 };

export function validScale(raw: unknown): TextScale | undefined {
  if (!raw || typeof raw !== "object") return;
  const { overview, chat } = raw as TextScale;
  if (
    [overview, chat].every(
      (n) => Number.isInteger(n) && n >= lower && n <= upper && n % 10 === 0,
    )
  )
    return { overview, chat };
}

export function adjustText(
  scale: TextScale,
  target: TextArea,
  change: -1 | 0 | 1,
): TextScale {
  const next = (v: number) =>
    change === 0 ? 100 : Math.max(lower, Math.min(upper, v + 10 * change));
  return {
    overview: target === "chat" ? scale.overview : next(scale.overview),
    chat: target === "overview" ? scale.chat : next(scale.chat),
  };
}

export function textKey(
  e: Pick<
    KeyboardEvent,
    "ctrlKey" | "metaKey" | "isComposing" | "key" | "code" | "keyCode"
  >,
) {
  if ((!e.ctrlKey && !e.metaKey) || e.isComposing || e.keyCode === 229) return;
  if (e.key === "+" || e.key === "=" || e.code === "NumpadAdd") return 1;
  if (e.key === "-" || e.key === "_" || e.code === "NumpadSubtract") return -1;
  if (e.key === "0" || e.code === "Numpad0") return 0;
}
