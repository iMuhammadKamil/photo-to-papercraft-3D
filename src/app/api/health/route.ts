import { connection } from "next/server";
import { checkDatabaseHealth } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";

export const GET = withApiHandler(async (_request, ctx) => {
  // Ensure Next.js 16 (`cacheComponents: true`) always evaluates health dynamically at request time
  await connection();

  const database = await checkDatabaseHealth();
  const isHealthy = database.status === "healthy";

  return apiSuccess(
    {
      service: "kami-papercraft-studio",
      status: isHealthy ? "ok" : "degraded",
      database,
    },
    {
      status: isHealthy ? 200 : 503,
      requestId: ctx.requestId,
    }
  );
});
