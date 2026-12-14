import { getOrderByToken } from "@/lib/services/orders";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Server-Sent Events with rate limiting, backpressure and clean teardown. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const limit = await rateLimit(`live:${clientIp(request)}`, 12, 60_000);
  if (!limit.allowed) {
    return new Response("Too many live connections. Please retry shortly.", {
      status: 429,
      headers: { "Retry-After": String(limit.retryAfterSeconds) },
    });
  }

  const { token } = await params;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let pushing = false;
      let lastPayload = "";
      let timer: ReturnType<typeof setInterval> | null = null;

      const stop = () => {
        if (closed) return;
        closed = true;
        if (timer) clearInterval(timer);
        request.signal.removeEventListener("abort", stop);
        try { controller.close(); } catch { /* already closed */ }
      };

      const send = (chunk: string) => {
        if (closed) return false;
        // Backpressure: drop this frame if the client is not keeping up.
        if (controller.desiredSize !== null && controller.desiredSize <= 0) return false;
        try {
          controller.enqueue(encoder.encode(chunk));
          return true;
        } catch {
          stop();
          return false;
        }
      };

      const push = async () => {
        if (closed || pushing) return;
        pushing = true;
        try {
          const result = await getOrderByToken(token);
          if (!result.ok) {
            send(`event: error\ndata: ${JSON.stringify(result.error)}\n\n`);
            stop();
            return;
          }
          const payload = JSON.stringify(result.data);
          if (payload !== lastPayload) {
            lastPayload = payload;
            send(`data: ${payload}\n\n`);
          } else {
            send(": keep-alive\n\n");
          }
        } catch {
          stop();
        } finally {
          pushing = false;
        }
      };

      timer = setInterval(() => { void push(); }, 5000);
      request.signal.addEventListener("abort", stop);
      void push();
    },
    cancel() {
      // The abort listener handles teardown; nothing else to release here.
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
