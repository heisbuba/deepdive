import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { auth } from "../auth";

// pre-check so anonymous visitors never trigger a database lookup.
export const hasSessionCookie = (headers: Headers) =>
  /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(headers.get("cookie") ?? "");

export type UserEnv = {
  Variables: { userId: string; user: typeof auth.$Infer.Session.user };
};

export const forwardCookies = (c: Context, headers: Headers) => {
  for (const cookie of headers.getSetCookie()) c.header("Set-Cookie", cookie, { append: true });
};

export const requireUser = createMiddleware<UserEnv>(async (c, next) => {
  const { headers, response: session } = await auth.api.getSession({
    headers: c.req.raw.headers,
    returnHeaders: true,
  });
  if (!session) return c.json({ error: "unauthorized" }, 401);
  c.set("userId", session.user.id);
  c.set("user", session.user);
  await next();
  // Send the refreshed session cache cookie unless the handler set its own cookies
  if (!c.res.headers.has("Set-Cookie")) {
    for (const cookie of headers.getSetCookie()) c.res.headers.append("Set-Cookie", cookie);
  }
});
