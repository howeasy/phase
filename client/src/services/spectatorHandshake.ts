import { HandshakeError } from "./openPhaseSocket";

/** A lookup socket can still hold a server slot after the client closes it. */
export async function retrySpectatorHandshake<T>(
  open: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  for (const delay of [100, 250, 500]) {
    try {
      return await open();
    } catch (error) {
      // A refused upgrade surfaces as a WebSocket error before ServerHello.
      if (!(error instanceof HandshakeError) || error.kind !== "ws_error" || signal?.aborted) throw error;
    }
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, delay);
      signal?.addEventListener("abort", finish, { once: true });
    });
    if (signal?.aborted) throw new HandshakeError("aborted", "Handshake aborted");
  }
  return open();
}
