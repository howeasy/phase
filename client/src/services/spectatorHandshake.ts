import { HandshakeError } from "./openPhaseSocket";

/** A lookup socket can still hold a server slot after the client closes it. */
export function spectatorHandshakeBackoff(signal?: AbortSignal) {
  const delays = [100, 250, 500].values();
  return async (error: unknown): Promise<void> => {
    const delay = delays.next();
    // A refused upgrade surfaces as a WebSocket error before ServerHello.
    if (delay.done || !(error instanceof HandshakeError) || error.kind !== "ws_error" || signal?.aborted) {
      throw error;
    }
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, delay.value);
      signal?.addEventListener("abort", finish, { once: true });
    });
    if (signal?.aborted) throw new HandshakeError("aborted", "Handshake aborted");
  };
}

export async function retrySpectatorHandshake<T>(
  open: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const backoff = spectatorHandshakeBackoff(signal);
  while (true) {
    try {
      return await open();
    } catch (error) {
      await backoff(error);
    }
  }
}
