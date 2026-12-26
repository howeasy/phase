import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SpectatorDraftView } from "../../adapter/draft-adapter";
import { connectDraftSpectator } from "../draftSpectatorSession";
import { openPhaseSocket, type PhaseSocketTransport } from "../openPhaseSocket";

vi.mock("../openPhaseSocket", async (importOriginal) => ({
  ...await importOriginal<typeof import("../openPhaseSocket")>(),
  openPhaseSocket: vi.fn(),
}));

const SERVER_URL = "wss://spectate.example/ws";

interface SocketEvents {
  close: CloseEvent;
  message: MessageEvent<string>;
}

class MockWebSocket implements PhaseSocketTransport {
  readyState = 1;
  onopen = null;
  onmessage = null;
  onerror = null;
  onclose = null;
  send = vi.fn<(frame: string) => void>();
  close = vi.fn();
  private readonly listeners: { [K in keyof SocketEvents]: Set<(event: SocketEvents[K]) => void> } = {
    close: new Set(),
    message: new Set(),
  };

  addEventListener<K extends keyof SocketEvents>(type: K, listener: (event: SocketEvents[K]) => void) {
    this.listeners[type].add(listener);
  }

  removeEventListener<K extends keyof SocketEvents>(type: K, listener: (event: SocketEvents[K]) => void) {
    this.listeners[type].delete(listener);
  }

  publishInitialView() {
    const view: SpectatorDraftView = {
      status: "Lobby",
      kind: "Premier",
      current_pack_number: 0,
      pick_number: 0,
      pass_direction: "Left",
      seats: [],
      cards_per_pack: 14,
      pick_steps_per_pack: 14,
      pack_count: 3,
      min_deck_size: 40,
      addable_cards: [],
      standings: [],
      current_round: 0,
      tournament_format: "Swiss",
      pod_policy: "Casual",
      pairings: [],
      match_config: { match_type: "Bo1" },
    };
    const data = JSON.stringify({ type: "DraftSpectatorView", data: { view } });
    for (const listener of this.listeners.message) listener(new MessageEvent("message", { data }));
  }

  fireClose() {
    for (const listener of this.listeners.close) listener(new CloseEvent("close"));
  }
}

function mockOpen(ws: MockWebSocket): void {
  vi.mocked(openPhaseSocket).mockResolvedValue({
    ws,
    serverInfo: {
      version: "0.0.0",
      buildCommit: "test",
      protocolVersion: 1,
      mode: "Full",
    },
    close: () => ws.close(),
  });
}

function framesOfType(ws: MockWebSocket, type: string) {
  return ws.send.mock.calls.filter(([frame]) => JSON.parse(frame).type === type);
}

beforeEach(() => {
  vi.mocked(openPhaseSocket).mockReset();
});

describe("draft spectator keepalive", () => {
  it("pings a spectator socket that is idle in both directions", async () => {
    vi.useFakeTimers();
    try {
      const ws = new MockWebSocket();
      mockOpen(ws);

      await connectDraftSpectator(SERVER_URL, "ABC123");
      // Reach guard: the session's own subscribe frame is on this mock, so a
      // ping count read below belongs to a socket that really was opened.
      expect(framesOfType(ws, "SpectateDraft")).toHaveLength(1);
      ws.publishInitialView();

      // Nothing is delivered to the socket in between: a draft that is waiting
      // to start or already complete pushes no view after the first.
      await vi.advanceTimersByTimeAsync(11_000);

      expect(framesOfType(ws, "Ping").length).toBeGreaterThanOrEqual(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops pinging once the spectator socket closes", async () => {
    vi.useFakeTimers();
    try {
      const ws = new MockWebSocket();
      mockOpen(ws);

      await connectDraftSpectator(SERVER_URL, "ABC123");
      expect(framesOfType(ws, "SpectateDraft")).toHaveLength(1);
      ws.publishInitialView();
      await vi.advanceTimersByTimeAsync(11_000);
      // Reach guard: the interval was running before the close ended it, so a
      // zero below means the stopper fired rather than that it never started.
      expect(framesOfType(ws, "Ping").length).toBeGreaterThanOrEqual(2);

      ws.fireClose();
      ws.send.mockClear();
      await vi.advanceTimersByTimeAsync(11_000);

      expect(framesOfType(ws, "Ping")).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops pinging when the session is closed", async () => {
    vi.useFakeTimers();
    try {
      const ws = new MockWebSocket();
      mockOpen(ws);

      const session = await connectDraftSpectator(SERVER_URL, "ABC123");
      expect(framesOfType(ws, "SpectateDraft")).toHaveLength(1);
      ws.publishInitialView();
      await vi.advanceTimersByTimeAsync(11_000);
      // Reach guard: the interval was running before `close()` ended it. The
      // mock raises no close event, so only the explicit stopper can end it.
      expect(framesOfType(ws, "Ping").length).toBeGreaterThanOrEqual(2);

      session.close();
      ws.send.mockClear();
      await vi.advanceTimersByTimeAsync(11_000);

      expect(framesOfType(ws, "Ping")).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes a draft Watch when the server never sends its first view", async () => {
    vi.useFakeTimers();
    try {
      const ws = new MockWebSocket();
      mockOpen(ws);
      const session = await connectDraftSpectator(SERVER_URL, "ABC123");
      expect(framesOfType(ws, "SpectateDraft")).toHaveLength(1);
      const onEvent = vi.fn();
      session.onEvent(onEvent);

      await vi.advanceTimersByTimeAsync(5_000);
      expect(onEvent).toHaveBeenCalledExactlyOnceWith({ type: "disconnected" });
      expect(ws.close).toHaveBeenCalledOnce();
      ws.publishInitialView();
      session.close();
      expect(onEvent).toHaveBeenCalledOnce();
      expect(ws.close).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
