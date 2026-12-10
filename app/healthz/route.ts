import { healthInfo } from "../../lib/hotlist-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(): Response {
  return new Response(JSON.stringify(healthInfo()), {
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
