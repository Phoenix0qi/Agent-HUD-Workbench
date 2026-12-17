export function goalKind(text: string, isNew: boolean, client: string) {
  const match = /^\s*\/goal(?=\s|$)/i.exec(text);
  if (!match) return;
  if (isNew || client !== "codex") return "unsupported";
  return text.slice(match[0].length).trim() ? "set" : "missing";
}
