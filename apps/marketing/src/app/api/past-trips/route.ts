import { z } from "zod";

import { allowRequest, clientIp } from "@/server/abuse";
import { badRequest, json, tooManyRequests, unavailable } from "@/server/http";
import { getPastTrips } from "@/server/lane-rates";
import { log } from "@/server/log";

const slug = z.string().regex(/^[a-z0-9-]{1,60}$/);
const QuerySchema = z.object({
  from: slug,
  to: slug,
  truck: slug,
  offset: z.coerce.number().int().min(0).max(5000).default(0),
});

const CACHE = "public, max-age=0, s-maxage=300, stale-while-revalidate=60";

/** GET /api/past-trips?from=&to=&truck=[&offset=]: recent trips behind a lane's rate. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const parsed = QuerySchema.safeParse(Object.fromEntries(params));
  if (!parsed.success) return badRequest();
  if (!(await allowRequest("pastTrips", clientIp(request.headers)))) return tooManyRequests();
  try {
    const { from, to, truck, offset } = parsed.data;
    const result = await getPastTrips(from, to, truck, offset);
    if (!result) return json({ error: "not_found" }, { status: 404 });
    return json(result, { headers: { "Cache-Control": CACHE } });
  } catch (error) {
    log.error("past trips failed", error);
    return unavailable();
  }
}
