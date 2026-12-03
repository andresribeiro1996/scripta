// Loads and validates process.env once, at startup. Every other module
// reads config through this typed object — never process.env directly —
// so a missing/malformed var fails loudly at boot instead of silently
// deep inside a request handler.

import "dotenv/config";
import { dirname, join, resolve, sep } from "node:path";
import { z } from "zod";

// "15m", "1h", "30d" — a single integer + unit. Kept intentionally
// stricter than jsonwebtoken's own underlying `ms`-style parsing (which
// accepts things like "2 days" or a bare number of seconds) so that a
// value valid here is guaranteed valid everywhere it's used, without each
// call site needing to know which parser it's feeding.
const durationString = z
  .string()
  .regex(/^\d+[smhd]$/, 'must look like "15m", "1h", or "30d" — a number followed by s/m/h/d');

function hexSecret(name: string) {
  return z
    .string()
    .regex(
      /^[0-9a-f]{64,}$/i,
      `${name} must be a hex string of at least 64 chars (32 bytes) — generate with node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
    );
}

const urlOrBlank = z.union([z.literal(""), z.string().url()]).default("");

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),

  // The frontend's origin, for CORS — see app.ts. Also the base every
  // share link is built on top of — modules/murals/plugin.ts's and
  // modules/library/plugin.ts's own publicUrlFor both template a share
  // token onto this (e.g. `${FRONTEND_URL}/shared/murals/:token`), and
  // those are the exact links postToSocial (modules/socials) posts out to
  // X/Threads/etc. A dev Vite server defaults to 5173; change this once
  // the frontend is actually deployed somewhere else — getting this wrong
  // in production means share links (and anything posted to social) point
  // at localhost.
  FRONTEND_URL: z.string().url().default("http://localhost:5173"),

  // Widens CORS to accept any private-network origin (192.168.x.x,
  // 10.x.x.x, 172.16–31.x.x, loopback) on top of FRONTEND_URL above —
  // see config/corsOrigin.ts for why that's needed to open the app on a
  // phone over the LAN, and why it's opt-in rather than inferred. Set by
  // `npm run dev:mobile`; leave it out everywhere else, and never turn
  // it on in production.
  ALLOW_LAN_ORIGINS: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),

  // Absolute paths to a TLS cert/key pair — set together or not at all
  // (config/devCerts.ts only trusts the pair, never one alone). When
  // both resolve to real files, app.ts serves the API over https instead
  // of http. Needed for testing "Add to Home Screen"/offline caching on
  // a phone: a service worker only runs in a secure context, and a LAN
  // address over plain http isn't one. `npm run dev:mobile` sets these
  // itself once you've run `node scripts/gen-mobile-certs.mjs` at the
  // repo root (see that script and frontend/vite.config.ts, which reads
  // the same pair for the frontend's own dev/preview servers) — nothing
  // to set here by hand, and blank in every real deployment.
  DEV_HTTPS_CERT_PATH: z.string().optional().default(""),
  DEV_HTTPS_KEY_PATH: z.string().optional().default(""),

  AUTH_DB_PATH: z.string().min(1),
  LIBRARY_DB_PATH: z.string().min(1),
  GALLERY_DB_PATH: z.string().min(1),

  // modules/murals' own SQLite file — same one-file-per-module isolation as
  // every other module's *_DB_PATH above.
  MURALS_DB_PATH: z.string().min(1).default("./data/murals.sqlite"),

  COVERS_DB_PATH: z.string().min(1).default("./data/covers.sqlite"),
  R2_ENDPOINT: urlOrBlank,
  R2_ACCESS_KEY_ID: z.string().default(""),
  R2_SECRET_ACCESS_KEY: z.string().default(""),
  R2_IMAGES_BUCKET: z.string().default(""),
  R2_IMAGES_PUBLIC_URL: urlOrBlank,
  R2_REPORTS_BUCKET: z.string().default(""),
  FILES_STORAGE_PATH: z.string().min(1).default("./data/files"),
  // modules/socials' own SQLite file — same one-file-per-module isolation
  // as every other module's *_DB_PATH above.
  SOCIALS_DB_PATH: z.string().min(1).default("./data/socials.sqlite"),
  // modules/arena's own SQLite file — same one-file-per-module isolation
  // as every other module's *_DB_PATH above.
  ARENA_DB_PATH: z.string().min(1).default("./data/arena.sqlite"),
  // modules/tierlists' own SQLite file — same one-file-per-module
  // isolation as every other module's *_DB_PATH above.
  TIERLISTS_DB_PATH: z.string().min(1).default("./data/tierlists.sqlite"),
  QUIZZES_DB_PATH: z.string().min(1).default("./data/quizzes.sqlite"),
  COMMUNITY_DB_PATH: z.string().min(1).default("./data/community.sqlite"),
  WAITLIST_DB_PATH: z.string().min(1).optional(),
  SUPPORTERS_DB_PATH: z.string().min(1).optional(),
  REPORTS_DB_PATH: z.string().min(1).optional(),
  MODERATION_DB_PATH: z.string().min(1).optional(),
  // This API's own externally-reachable base URL — needed to build
  // absolute URLs (the filesystem object store's GET /files/*, shared
  // mural images) that resolve correctly from the frontend's own origin,
  // which a relative path wouldn't. Defaults to the dev
  // backend's own address; set this to the real deployed origin in prod.
  PUBLIC_API_URL: z.string().url().default("http://localhost:3000"),

  // Hex, not just "long": a copied-but-unedited .env booted fine under
  // min(32) with the publicly-known .env.example placeholder, letting
  // anyone forge tokens. Same stance as SOCIALS_ENCRYPTION_KEY below.
  // Generate with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  JWT_ACCESS_SECRET: hexSecret("JWT_ACCESS_SECRET"),
  JWT_REFRESH_SECRET: hexSecret("JWT_REFRESH_SECRET").optional(),
  ACCESS_TOKEN_TTL: durationString.default("15m"),
  REFRESH_TOKEN_TTL: durationString.default("30d"),

  // Task 4A — one-time-code Google OAuth redirect targets for the mobile
  // client. Comma-separated exact origins (https App Link origins, or a
  // dev-only custom scheme). The mobile exchange endpoint rejects any
  // redirect target not on this list; blank disables the mobile flow.
  MOBILE_OAUTH_REDIRECT_ALLOWLIST: z.string().optional().default(""),
  // Task 4B — server-side import pipeline: hard wall-clock kill for the
  // worker-thread SQLite parse, and the multipart upload size cap for
  // POST /library/import/preview.
  IMPORT_PARSE_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  IMPORT_MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(104857600),
  // Task 5A/4B — explicit bodyLimit for PUT /library (Fastify's default
  // 1 MiB is far below a real Kobo export carrying per-book highlights).
  LIBRARY_BODY_LIMIT_BYTES: z.coerce.number().int().positive().default(10485760),

  RESEND_API_KEY: z.string().default(""),
  AUTH_EMAIL_FROM: z.string().default(""),

  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
  GOOGLE_CALLBACK_URL: z.string().optional().default(""),
  OAUTH_SUCCESS_REDIRECT_URL: z.string().optional().default(""),

  ISBNDB_API_KEY: z.string().optional().default(""),
  TYPESAFE_API_KEY: z.string().optional().default(""),
  ALERT_EMAIL: z.string().optional().default(""),
  ADMIN_USER_ID: z.string().optional().default(""),
  CLOUDFLARE_ZONE_ID: z.string().optional().default(""),
  CLOUDFLARE_PURGE_TOKEN: z.string().optional().default(""),
  METRICS_TOKEN: z
    .string()
    .optional()
    .default("")
    .refine((v) => v === "" || v.length >= 32, "must be blank, or at least 32 characters — generate with openssl rand -hex 32"),

  // modules/socials — one client id/secret/callback triple per platform,
  // same "optional, quietly skipped if blank" shape as Google above.
  // Each platform requires the user to register a real developer
  // app on that platform's own site; see backend/.env.example for links.
  X_CLIENT_ID: z.string().optional().default(""),
  X_CLIENT_SECRET: z.string().optional().default(""),
  X_CALLBACK_URL: z.string().optional().default(""),

  INSTAGRAM_CLIENT_ID: z.string().optional().default(""),
  INSTAGRAM_CLIENT_SECRET: z.string().optional().default(""),
  INSTAGRAM_CALLBACK_URL: z.string().optional().default(""),

  THREADS_CLIENT_ID: z.string().optional().default(""),
  THREADS_CLIENT_SECRET: z.string().optional().default(""),
  THREADS_CALLBACK_URL: z.string().optional().default(""),

  // TikTok's own docs call this "client_key", not "client_id" — kept
  // named that way here so it's obvious which value from their developer
  // portal goes here, even though modules/socials still sends it as
  // whatever OAuth2 param name that provider's config specifies.
  TIKTOK_CLIENT_KEY: z.string().optional().default(""),
  TIKTOK_CLIENT_SECRET: z.string().optional().default(""),
  TIKTOK_CALLBACK_URL: z.string().optional().default(""),

  // Where to send the browser back after a connect/disconnect round trip
  // completes (success or failure) — the settings page, not a dedicated
  // callback route like OAUTH_SUCCESS_REDIRECT_URL, since no tokens ride
  // this redirect (see modules/socials/routes.ts): the backend already
  // stored the connection server-side, so the frontend just needs to
  // land back on Settings and re-fetch the list.
  SOCIALS_SUCCESS_REDIRECT_URL: z.string().optional().default(""),

  STRIPE_SECRET_KEY: z.string().optional().default(""),
  STRIPE_WEBHOOK_SECRET: z.string().optional().default(""),

  GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: z.string().optional().default(""),
  GOOGLE_PLAY_PACKAGE_NAME: z.string().default("com.atmyshelf.app"),

  // Symmetric key (AES-256-GCM) used to encrypt every social platform's
  // access/refresh token at rest — see modules/socials/crypto.ts. Blank
  // by default like the other optional integrations above, but unlike
  // those, leaving it blank doesn't just skip one provider: it disables
  // ALL of socials' write endpoints (connect/disconnect), Bluesky
  // included, since Bluesky needs nowhere else to prove "configured".
  // Generate with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  SOCIALS_ENCRYPTION_KEY: z
    .string()
    .optional()
    .default("")
    .refine(
      (v) => v === "" || /^[0-9a-f]{64}$/i.test(v),
      "must be blank, or a 64-character hex string (32 bytes) — generate with node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\""
    )
});

const parsed = envSchema
  .transform((e) => ({ ...e, WAITLIST_DB_PATH: e.WAITLIST_DB_PATH ?? join(dirname(e.AUTH_DB_PATH), "waitlist.sqlite"), REPORTS_DB_PATH: e.REPORTS_DB_PATH ?? join(dirname(e.AUTH_DB_PATH), "reports.sqlite"), SUPPORTERS_DB_PATH: e.SUPPORTERS_DB_PATH ?? join(dirname(e.AUTH_DB_PATH), "supporters.sqlite"), MODERATION_DB_PATH: e.MODERATION_DB_PATH ?? join(dirname(e.AUTH_DB_PATH), "moderation.sqlite") }))
  .superRefine((e, ctx) => {
    const volume = process.env.RAILWAY_VOLUME_MOUNT_PATH;
    if (volume || e.R2_IMAGES_BUCKET) {
      const missing = ["R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_IMAGES_BUCKET", "R2_IMAGES_PUBLIC_URL"].filter((name) => !e[name as keyof typeof e]);
      if (missing.length > 0) ctx.addIssue({ code: "custom", path: ["R2_IMAGES_BUCKET"], message: `images live in R2 on Railway or whenever R2_IMAGES_BUCKET is set — missing ${missing.join(", ")}` });
    }
    if (volume && !e.R2_REPORTS_BUCKET) {
      ctx.addIssue({ code: "custom", path: ["R2_REPORTS_BUCKET"], message: "bug report screenshots live in a private R2 bucket on Railway — set R2_REPORTS_BUCKET" });
    }
    if (e.R2_REPORTS_BUCKET) {
      if (e.R2_REPORTS_BUCKET === e.R2_IMAGES_BUCKET || e.R2_REPORTS_BUCKET === process.env.R2_BACKUPS_BUCKET) {
        ctx.addIssue({ code: "custom", path: ["R2_REPORTS_BUCKET"], message: "must be its own private bucket, not the images or backups bucket" });
      }
      const missing = ["R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"].filter((name) => !e[name as keyof typeof e]);
      if (missing.length > 0) ctx.addIssue({ code: "custom", path: ["R2_REPORTS_BUCKET"], message: `report screenshots live in R2 whenever R2_REPORTS_BUCKET is set — missing ${missing.join(", ")}` });
    }
    if (!volume) return;
    for (const [key, value] of Object.entries(e)) {
      if (key.endsWith("_DB_PATH") && !resolve(String(value)).startsWith(resolve(volume) + sep)) {
        ctx.addIssue({ code: "custom", path: [key], message: `must be under the volume at ${volume}, or every deploy wipes it` });
      }
    }
  })
  .safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid environment configuration:");
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join(".")}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = parsed.data;

// Google OAuth is optional — the module runs fine as email/password-only
// if these are left blank, it just skips registering the Google routes.
export const googleOAuthConfigured =
  env.GOOGLE_CLIENT_ID !== "" && env.GOOGLE_CLIENT_SECRET !== "" && env.GOOGLE_CALLBACK_URL !== "";

export const isbndbConfigured = env.ISBNDB_API_KEY !== "";

// modules/socials — same "all three or none" shape as googleOAuthConfigured
// above, one per platform. See modules/socials/providerConfig.ts for where
// these actually get used.
export const xOAuthConfigured = env.X_CLIENT_ID !== "" && env.X_CLIENT_SECRET !== "" && env.X_CALLBACK_URL !== "";
export const instagramOAuthConfigured =
  env.INSTAGRAM_CLIENT_ID !== "" && env.INSTAGRAM_CLIENT_SECRET !== "" && env.INSTAGRAM_CALLBACK_URL !== "";
export const threadsOAuthConfigured =
  env.THREADS_CLIENT_ID !== "" && env.THREADS_CLIENT_SECRET !== "" && env.THREADS_CALLBACK_URL !== "";
export const tiktokOAuthConfigured =
  env.TIKTOK_CLIENT_KEY !== "" && env.TIKTOK_CLIENT_SECRET !== "" && env.TIKTOK_CALLBACK_URL !== "";

// Gates every write endpoint in modules/socials, Bluesky included — see
// SOCIALS_ENCRYPTION_KEY's own comment above for why.
export const socialsEncryptionConfigured = env.SOCIALS_ENCRYPTION_KEY !== "";

export const stripeConfigured = env.STRIPE_SECRET_KEY !== "" && env.STRIPE_WEBHOOK_SECRET !== "";

export const playConfigured = env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON !== "";
