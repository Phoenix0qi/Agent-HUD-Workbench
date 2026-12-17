export const READ_TIMEOUT_MS = 12000;

export class ChatReadTimeout extends Error {}

// A native read cannot be interrupted. Its late result must never reach the
// cache or replace a successful retry. Writes have separate receipt rules.
export async function withReadDeadline<T>(pending: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new ChatReadTimeout()),
          READ_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
