import { getUsageStats, statsEmitter, getActiveRequests, getActiveProviders } from "@/lib/db/index.js";

export const dynamic = "force-dynamic";

// All listeners of one emitter event run synchronously and can share one read.
function shareRead(read) {
  let pending;
  return () => pending ??= Promise.resolve().then(() => {
    pending = undefined;
    return read();
  });
}

const readUsageStats = shareRead(getUsageStats);
const readActiveRequests = shareRead(getActiveRequests);

export async function GET() {
  const encoder = new TextEncoder();
  const state = { closed: false, keepalive: null, send: null, sendPending: null, sendActivity: null, cachedStats: null };
  const cleanup = () => {
    if (state.closed) return;
    state.closed = true;
    if (state.send) statsEmitter.off("update", state.send);
    if (state.sendPending) statsEmitter.off("pending", state.sendPending);
    statsEmitter.off("activity", state.sendActivity);
    clearInterval(state.keepalive);
  };

  const stream = new ReadableStream({
    async start(controller) {
      const fail = (error) => {
        if (state.closed) return;
        cleanup();
        controller.error(error);
      };
      // Frame aktivitas kecil tidak boleh menunggu total usage yang di-batch:
      // event "activity" berisi array id provider yang sedang aktif.
      state.sendActivity = () => {
        if (state.closed) return;
        try {
          controller.enqueue(encoder.encode(`event: activity\ndata: ${JSON.stringify(getActiveProviders())}\n\n`));
        } catch (error) {
          fail(error);
        }
      };
      statsEmitter.on("activity", state.sendActivity);
      state.sendActivity();

      // Full stats refresh (heavy) + immediate lightweight push
      state.send = async () => {
        if (state.closed) return;
        try {
          // Push lightweight update immediately so UI reflects changes fast
          if (state.cachedStats) {
            const { activeRequests, recentRequests, errorProvider } = await readActiveRequests();
            if (state.closed) return;
            const quickStats = { ...state.cachedStats, activeRequests, recentRequests, errorProvider };
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(quickStats)}\n\n`));
          }
          // Then do full recalc and update cache
          const stats = await readUsageStats();
          if (state.closed) return;
          state.cachedStats = stats;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(stats)}\n\n`));
        } catch (error) {
          fail(error);
        }
      };

      // Lightweight push: only refresh activeRequests + recentRequests on pending changes
      state.sendPending = async () => {
        if (state.closed || !state.cachedStats) return;
        try {
          const { activeRequests, recentRequests, errorProvider } = await readActiveRequests();
          if (state.closed) return;
          const stats = { ...state.cachedStats, activeRequests, recentRequests, errorProvider };
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(stats)}\n\n`));
        } catch (error) {
          fail(error);
        }
      };

      await state.send();
      if (state.closed) return;

      statsEmitter.on("update", state.send);
      statsEmitter.on("pending", state.sendPending);

      state.keepalive = setInterval(() => {
        if (state.closed) { clearInterval(state.keepalive); return; }
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch (error) {
          fail(error);
        }
      }, 25000);
    },

    cancel: cleanup,
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
