import { Hono } from "hono";
import { listImages } from "../lib/image-queries";
import { requireUser, type UserEnv } from "../lib/session";
import { getSetupsOverview } from "../lib/setup-queries";
import { getUsageSummary } from "../lib/usage";

// Everything the library page needs on load, in one request
const library = new Hono<UserEnv>();
library.use("*", requireUser);

library.get("/", async (c) => {
  const userId = c.get("userId");
  const [{ setups, ...counts }, usage, list] = await Promise.all([
    getSetupsOverview(userId),
    getUsageSummary(userId),
    listImages(userId, c.req.query()),
  ]);
  return c.json({ setups, counts, usage, ...list });
});

export default library;
