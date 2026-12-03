import { createMiddleware } from "hono/factory";
import { auth } from "../auth";

// Cheap pre-check so anonymous visitors never trigger a database lookup.
// better-auth names the cookie "better-auth.session_token", with a
// "__Secure-" prefix on HTTPS.
export const hasSessionCookie = (headers: Headers) =>
  /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(headers.get("cookie") ?? "");

export type UserEnv = { Variables: { userId: string } };

export const requireUser = createMiddleware<UserEnv>(async (c, next) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "unauthorized" }, 401);
  c.set("userId", session.user.id);
  await next();
});
