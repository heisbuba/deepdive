import { Hono } from "hono";
import { LIMITS } from "../lib/limits";
import { requireUser, type UserEnv } from "../lib/session";
import { getUsage } from "../lib/usage";

const account = new Hono<UserEnv>();
account.use("*", requireUser);

account.get("/usage", async (c) =>
  c.json({
    ...(await getUsage(c.get("userId"))),
    maxImages: LIMITS.maxImages,
    maxBytes: LIMITS.maxTotalBytes,
    maxFileBytes: LIMITS.maxFileBytes,
  }),
);

export default account;
