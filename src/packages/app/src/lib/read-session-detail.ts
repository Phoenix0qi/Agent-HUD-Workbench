import type { NativeMethod, SessionDetail } from "@agent-hud/protocol";
import type { Translate } from "@agent-hud/ui/format";
import {
  ChatReadTimeout,
  withReadDeadline,
} from "@agent-hud/ui/lib/read-deadline";

export type SessionAction = (
  method: NativeMethod,
  params?: Record<string, unknown>,
) => Promise<unknown>;

export async function readSessionDetail(
  action: SessionAction,
  params: {
    id: string;
    source?: string;
    turn?: string;
    messageCursor?: number;
    messageLimit?: number;
  },
  t: Translate,
) {
  try {
    const next = (await withReadDeadline(
      action("session_detail", params),
    )) as SessionDetail;
    if (
      next.session?.id !== params.id ||
      (params.source && next.session.source !== params.source)
    )
      throw Error(t("The session is not available yet."));
    return next;
  } catch (error) {
    if (error instanceof ChatReadTimeout)
      throw Error(t("Reading messages timed out."));
    throw error;
  }
}
