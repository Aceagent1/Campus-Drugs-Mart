import { getRepositories } from "@/lib/adapters";
import {
  healthPayload,
  unhealthyPayload,
  withTimeout,
} from "@/lib/observability/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Public liveness/readiness probe. It proves the repository layer answers a
 * cheap read without exposing any shop, customer or order data.
 */
export async function GET() {
  try {
    const repos = getRepositories();

    await withTimeout(
      Promise.all([repos.getSettings(), repos.listCategories()]),
    );

    return Response.json(healthPayload(repos.mode, process.uptime()), {
      status: 200,
      headers: NO_STORE,
    });
  } catch {
    return Response.json(unhealthyPayload(), {
      status: 503,
      headers: NO_STORE,
    });
  }
}
