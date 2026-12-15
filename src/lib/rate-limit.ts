import { env } from "cloudflare:workers";
import type { MiddlewareHandler } from "hono";
import type { UserEnv } from "./session";

type LimiterName = "WRITE_LIMITER" | "EXPORT_LIMITER";

// Answers 429 when the signed-in user is over the named limit
export const rateLimit =
  (limiterName: LimiterName): MiddlewareHandler<UserEnv> =>
  async (c, next) => {
    const { success } = await env[limiterName].limit({ key: c.get("userId") });
    if (!success) {
      c.header("Retry-After", "60");
      return c.json({ error: "Too many requests. Try again in a minute." }, 429);
    }
    await next();
  };
