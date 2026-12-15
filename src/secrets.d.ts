// Secrets set with `wrangler secret put` (or .dev.vars); wrangler types cannot see them
declare namespace Cloudflare {
  interface Env {
    BETTER_AUTH_SECRET: string;
    GOOGLE_CLIENT_ID: string;
    GOOGLE_CLIENT_SECRET: string;
    TURNSTILE_SECRET_KEY: string;
    RESEND_API_KEY: string;
  }
}
