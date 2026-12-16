import { env, waitUntil } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { captcha } from "better-auth/plugins";
import { changeEmailConfirmation, resetEmail, verificationEmail } from "./lib/email";
import { hashPassword, verifyPassword } from "./lib/password";
import { seedRegimes } from "./lib/regime-queries";

export const auth = betterAuth({
  database: env.DB,
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  socialProviders: {
    google: {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    },
  },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: 10,
    revokeSessionsOnPasswordReset: true,
    password: { hash: hashPassword, verify: verifyPassword },
    sendResetPassword: async ({ user, url }) => {
      waitUntil(resetEmail(user.email, url));
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      waitUntil(verificationEmail(user.email, url));
    },
  },
  user: {
    changeEmail: {
      enabled: true,
      sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
        waitUntil(changeEmailConfirmation(user.email, newEmail, url));
      },
    },
  },
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          await seedRegimes(user.id).catch((error) => console.error("seedRegimes", error));
        },
      },
    },
  },
  account: { encryptOAuthTokens: true },
  session: { cookieCache: { enabled: true, maxAge: 2 * 60 } },
  plugins: [captcha({ provider: "cloudflare-turnstile", secretKey: env.TURNSTILE_SECRET_KEY })],
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: 100,
    customRules: {
      "/sign-up/email": { window: 600, max: 5 },
      "/request-password-reset": { window: 600, max: 3 },
      "/send-verification-email": { window: 600, max: 3 },
      "/change-email": { window: 600, max: 3 },
    },
  },
  advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
});
