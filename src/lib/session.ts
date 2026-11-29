import { createMiddleware } from "hono/factory";
import { auth } from "../auth";

export type UserEnv = { Variables: { userId: string } };

export const requireUser = createMiddleware<UserEnv>(async (c, next) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "unauthorized" }, 401);
  c.set("userId", session.user.id);
  await next();
});
