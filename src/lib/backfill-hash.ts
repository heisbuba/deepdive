import { env } from "cloudflare:workers";
import { LIMITS } from "./limits";

const toHex = (digest: ArrayBuffer) =>
  [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

// Hashes charts uploaded before duplicate detection, a small batch per night.
// A chart missing from storage gets '' so it is not picked again.
export async function backfillHashes() {
  const { results } = await env.DB.prepare(
    "SELECT id, r2_key FROM images WHERE content_hash IS NULL LIMIT ?",
  )
    .bind(LIMITS.hashBackfillBatch)
    .all<{ id: string; r2_key: string }>();

  const updates = [];
  for (const { id, r2_key } of results) {
    const object = await env.IMAGES.get(r2_key);
    let hash = "";
    if (object) {
      const stream = new crypto.DigestStream("SHA-256");
      await object.body.pipeTo(stream);
      hash = toHex(await stream.digest);
    }
    updates.push(env.DB.prepare("UPDATE images SET content_hash = ? WHERE id = ?").bind(hash, id));
  }
  if (updates.length) await env.DB.batch(updates);
}
