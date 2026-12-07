/**
 * Environment validation. The API refuses to boot on invalid configuration
 * rather than failing later with a confusing runtime error (CLAUDE.md
 * section 2).
 */

import { z } from 'zod';

/**
 * z.coerce.boolean() is wrong for env vars: it applies JS truthiness, so the
 * string "false" becomes true. Parse the literal spellings instead.
 */
const booleanFromEnv = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((value) => (typeof value === 'boolean' ? value : value === 'true' || value === '1'));

/**
 * `8h`, `45m`, `30s`, `7d`, or a bare count of seconds.
 *
 * Parsed here rather than handed to a JWT library's own parser, because the
 * cookie's `Max-Age` and the token's `exp` have to agree exactly — deriving
 * both from one integer is what guarantees that.
 */
/**
 * Compose passes an unset optional variable as an empty string
 * (`${ALERT_WEBHOOK_URL:-}`); treat that as absent rather than as a value.
 */
const emptyAsUndefined = (value: unknown): unknown => (value === '' ? undefined : value);

const durationSecondsFromEnv = z
  .string()
  .trim()
  .regex(/^\d+(?:[smhd])?$/, 'Expected a duration like 8h, 45m, 3600 or 7d')
  .transform((value) => {
    const unit = value.at(-1) ?? '';
    const multiplier = { s: 1, m: 60, h: 3_600, d: 86_400 }[unit];
    return multiplier === undefined
      ? Number.parseInt(value, 10)
      : Number.parseInt(value.slice(0, -1), 10) * multiplier;
  })
  .pipe(z.number().int().positive());

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4000),

    /** Pooled connection used at runtime. */
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    /** Unpooled connection for Prisma Migrate. Optional outside migrations. */
    DIRECT_URL: z.string().min(1).optional(),

    REDIS_URL: z.string().min(1).default('redis://localhost:6379'),

    /**
     * BullMQ key prefix for the outbox queue.
     *
     * Defaults to `bull`, which is BullMQ's own default, so leaving this unset
     * is byte-for-byte the behaviour every existing deployment already has --
     * same keys, same jobs, no migration. Setting it namespaces every
     * `bull:outbox:*` key, which is what lets a destructive test run bound its
     * own blast radius instead of sharing one keyspace with the development
     * worker. `Queue` and `Worker` must receive the SAME value or they
     * silently never see each other; `outbox.prefix.ts` is the one resolver.
     */
    OUTBOX_QUEUE_PREFIX: z.string().min(1).default('bull'),

    /* -- Outbox dispatcher and worker -------------------------------------
     *
     * Read by the worker process. The API validates them too, so a typo is
     * caught at API boot rather than only when the worker is next deployed,
     * and so one `.env` serves both processes.
     * -------------------------------------------------------------------- */

    /* -- Night audit scheduler (NA-03), read by the worker ---------------
     *
     * Off unless set, except in production. A development database usually
     * sits weeks behind the calendar, and an enabled scheduler would start
     * auditing it -- rolling no-shows and posting nights on real dev data.
     * The scheduler never catches up a stale property anyway (see
     * `night-audit.schedule.ts`), but it should not even start by surprise.
     * -------------------------------------------------------------------- */
    NIGHT_AUDIT_SCHEDULER: booleanFromEnv.optional(),
    /** Local wall-clock time, per property timezone, at which a day is audited. */
    NIGHT_AUDIT_LOCAL_TIME: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM, 24-hour')
      .default('03:00'),
    /** How often the scheduler checks every property. */
    NIGHT_AUDIT_TICK_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(60_000),

    /** How often the dispatcher looks for due events. */
    OUTBOX_POLL_MS: z.coerce.number().int().min(100).max(60_000).default(1_000),
    /** Rows claimed per poll. Bounds how much work one crash can strand. */
    OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(50),
    /**
     * How long a claim is held before another dispatcher may reclaim it.
     *
     * Must exceed OUTBOX_HANDLER_TIMEOUT_MS with room to spare, or a slow but
     * healthy handler gets its row stolen mid-flight and the side effect runs
     * twice. The refinement below enforces that.
     */
    OUTBOX_LEASE_MS: z.coerce.number().int().min(5_000).max(3_600_000).default(60_000),
    /** Jobs handled in parallel by one worker process. */
    OUTBOX_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
    /** First retry delay; doubles per attempt, with full jitter. */
    OUTBOX_BACKOFF_BASE_MS: z.coerce.number().int().min(100).max(600_000).default(2_000),
    /** Ceiling on the backoff window. */
    OUTBOX_BACKOFF_MAX_MS: z.coerce.number().int().min(1_000).max(86_400_000).default(300_000),
    /** A handler exceeding this is abandoned and the attempt counted failed. */
    OUTBOX_HANDLER_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(600_000).default(30_000),
    /** How often the worker logs backlog figures. */
    OUTBOX_BACKLOG_LOG_MS: z.coerce.number().int().min(5_000).max(3_600_000).default(60_000),

    /**
     * Signs session tokens, and — via a labelled HKDF-style derivation, never
     * directly — peppers the stored OTP hashes. One secret, two
     * domain-separated keys, so rotating it invalidates both at once.
     */
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters of real entropy'),
    // `prefault`, not `default`: this field parses a string into a number, and
    // zod 4's `default` applies on the *output* side (so it would demand a
    // number here). `prefault` substitutes the value before parsing, which
    // keeps the default spelled the way the env var is.
    JWT_EXPIRES_IN: durationSecondsFromEnv.prefault('8h'),

    /* -- Session cookie --------------------------------------------------- */

    AUTH_COOKIE_NAME: z.string().min(1).default('easeit_session'),
    /**
     * Set to the registrable domain (`.yourdomain.com`) in production so the
     * cookie the API sets on api.yourdomain.com is readable by the admin app
     * on pms.yourdomain.com. Left unset in development: `localhost` is
     * host-only and cookies ignore the port, so :4000 and :3001 already share.
     */
    AUTH_COOKIE_DOMAIN: z.string().min(1).optional(),
    /**
     * Unset means "Secure in production, not in development". Overriding it
     * to false in production is refused below — an auth cookie sent over
     * cleartext is interceptable.
     */
    AUTH_COOKIE_SECURE: booleanFromEnv.optional(),

    /* -- Outbound mail ---------------------------------------------------- */

    /**
     * Unset in development selects the logging transport, which writes the
     * rendered message to the API log instead of sending it. Required in
     * production, where there is no fallback: without a transport no operator
     * could ever receive a code and every sign-in would fail.
     */
    SMTP_HOST: z.string().min(1).optional(),
    /** Tests only: write mail to JSON files here instead of sending it. Refused in production. */
    MAIL_CAPTURE_DIR: z.string().min(1).optional(),
    /**
     * The staff app's public origin, for links in emails (password reset,
     * invitation). The token travels in the URL fragment, so it is never sent
     * to any server or written to an access log.
     */
    WEB_ADMIN_URL: z.url().default('http://localhost:3001'),
    SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
    /** True for implicit TLS on 465. Leave false for STARTTLS on 587. */
    SMTP_SECURE: booleanFromEnv.default(false),
    SMTP_USER: z.string().min(1).optional(),
    /**
     * Whitespace is stripped before use.
     *
     * Google displays an App Password as four groups of four characters
     * ("xxxx xxxx xxxx xxxx") and people paste it exactly as shown. Gmail's
     * SMTP server rejects it with those spaces, and the resulting error is an
     * unhelpful "Username and Password not accepted" that looks like a wrong
     * password rather than a formatting problem. Normalising here means the
     * value can be pasted either way.
     */
    SMTP_PASS: z
      .string()
      .min(1)
      .transform((value) => value.replace(/\s+/g, ''))
      .optional(),
    /** RFC 5322 From header, e.g. `"EaseIt Security" <no-reply@example.com>`. */
    SMTP_FROM: z.string().min(1).default('EaseIt Security <no-reply@easeit.local>'),
    SMTP_REPLY_TO: z.string().min(1).optional(),

    /**
     * Which GSTIN verification provider to use.
     *
     * `mock` returns synthetic taxpayer data so the booking form can be built
     * and demonstrated without paid API credits. It is **refused in
     * production** by the refinement below, because a fabricated legal name is
     * not a harmless placeholder: it is the name a tax invoice is issued in,
     * and one that reached a real invoice would be filed, claimed against, and
     * discovered by an auditor rather than by us.
     */
    GST_PROVIDER: z.enum(['mock', 'sandbox', 'cashfree']).default('mock'),
    GST_API_KEY: z.string().min(1).optional(),
    GST_API_SECRET: z.string().min(1).optional(),
    /**
     * Which of the provider's hosts to call. `test` answers with the
     * provider's canned data, so those answers are tagged MOCK, never
     * VERIFIED; production refuses it.
     */
    GST_ENVIRONMENT: z.enum(['test', 'live']).default('test'),
    /** Overrides the provider host. For tests and smoke runs; refused in production. */
    GST_BASE_URL: z.url().optional(),

    /**
     * Razorpay payment links (FO-15). Optional: without the key pair no link
     * can be sent and the screens say why. `rzp_test_` keys are test mode.
     */
    RAZORPAY_KEY_ID: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
    RAZORPAY_KEY_SECRET: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
    /** The webhook secret set in the Razorpay dashboard; checks every webhook. */
    RAZORPAY_WEBHOOK_SECRET: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
    /** Overrides https://api.razorpay.com. For tests only; refused in production. */
    RAZORPAY_BASE_URL: z.url().optional(),
    RAZORPAY_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(30_000).default(8_000),
    PAYMENT_LINK_EXPIRY_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    /**
     * How often the worker checks open payment links at Razorpay, the safety
     * net for a payment whose webhook never arrived (PaymentsService.startPolling).
     */
    PAYMENT_LINK_POLL_MS: z.coerce.number().int().min(5_000).max(3_600_000).default(30_000),
    /**
     * The public booking site, e.g. https://book.example.com. Razorpay sends
     * a guest back to their booking page here after paying, where the payment
     * shows at once. Unset outside production means http://localhost:3002;
     * unset in production means no redirect (the page still updates when the
     * guest returns to it).
     */
    BOOKING_SITE_URL: z.preprocess(emptyAsUndefined, z.url().optional()),

    /**
     * NO-06: booking confirmations by WhatsApp (Meta Cloud API) or SMS
     * (MSG91), to bookers who agreed to it. `none` sends nothing. Each needs
     * a template approved on the provider's side; see deploy/README.md.
     */
    GUEST_MESSAGING_PROVIDER: z.enum(['none', 'whatsapp', 'msg91']).default('none'),
    GUEST_MESSAGING_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(30_000).default(8_000),
    /** Added to a ten-digit number written without one: the hotel's country. */
    GUEST_MESSAGING_DEFAULT_COUNTRY_CODE: z
      .string()
      .regex(/^[1-9][0-9]{0,2}$/, 'A country calling code, digits only (91 for India).')
      .default('91'),
    WHATSAPP_PHONE_NUMBER_ID: z.preprocess(
      emptyAsUndefined,
      z
        .string()
        .regex(/^[0-9]+$/)
        .optional(),
    ),
    WHATSAPP_ACCESS_TOKEN: z.preprocess(emptyAsUndefined, z.string().min(20).optional()),
    WHATSAPP_TEMPLATE_NAME: z
      .string()
      .regex(/^[a-z0-9_]+$/)
      .default('booking_confirmation'),
    WHATSAPP_TEMPLATE_LANGUAGE: z.string().min(2).max(10).default('en'),
    WHATSAPP_API_VERSION: z
      .string()
      .regex(/^v[0-9]+\.[0-9]+$/)
      .default('v21.0'),
    /** Test override only (a local stand-in); refused in production. */
    WHATSAPP_BASE_URL: z.preprocess(emptyAsUndefined, z.url().optional()),
    MSG91_AUTH_KEY: z.preprocess(emptyAsUndefined, z.string().min(10).optional()),
    MSG91_TEMPLATE_ID: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
    /** Test override only; refused in production. */
    MSG91_BASE_URL: z.preprocess(emptyAsUndefined, z.url().optional()),

    /**
     * Channel manager (CM-01 .. CM-05), through Channex. Optional: without a
     * key a connection can be set up and mapped, and the screen says the
     * provider is not configured; nothing is pushed or pulled.
     */
    CHANNEX_API_KEY: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
    /**
     * https://app.channex.io (production) or https://staging.channex.io (the
     * sandbox). Plain http is for the test stand-in and refused in production.
     */
    CHANNEX_BASE_URL: z.url().default('https://app.channex.io'),
    CHANNEX_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(30_000).default(10_000),
    /**
     * Whether this worker schedules channel pushes and pulls. Off by default
     * outside production, like the night-audit scheduler, so a developer's
     * worker never talks to a provider by surprise.
     */
    CHANNEL_SYNC_SCHEDULER: booleanFromEnv.optional(),
    CHANNEL_SYNC_TICK_MS: z.coerce.number().int().min(500).max(600_000).default(5_000),
    /** How long changes settle before a push, so a burst becomes one push. */
    CHANNEL_ARI_DEBOUNCE_MS: z.coerce.number().int().min(0).max(600_000).default(2_000),
    /** How often each connection's new bookings are fetched. */
    CHANNEL_PULL_INTERVAL_MS: z.coerce.number().int().min(5_000).max(3_600_000).default(60_000),
    /** How far ahead, from the business date, ARI is pushed. */
    CHANNEL_ARI_WINDOW_DAYS: z.coerce.number().int().min(7).max(730).default(365),

    /**
     * OB-05. Bearer token for `GET /api/v1/metrics`. Required in production;
     * unset elsewhere leaves the endpoint open for local inspection.
     */
    METRICS_TOKEN: z.preprocess(emptyAsUndefined, z.string().min(24).optional()),
    /** How often the unexpected-error digest is sent through the alert sinks. */
    ERROR_REPORT_INTERVAL_MS: z.coerce.number().int().min(10_000).max(3_600_000).default(60_000),
    /** Seconds before a provider lookup is abandoned. */
    GST_TIMEOUT_MS: z.coerce.number().int().min(500).max(15_000).default(4_000),

    /** Comma-separated list of allowed browser origins. */
    API_CORS_ORIGINS: z.string().default(''),

    SWAGGER_ENABLED: booleanFromEnv.default(true),

    /* -- Operator alerting (OB-06, WK-11) --------------------------------- */

    /**
     * An incoming webhook that receives JSON `{ text, alert }` -- Slack,
     * Teams, Mattermost or any HTTP receiver. Optional; see ALERT_EMAIL_TO.
     */
    ALERT_WEBHOOK_URL: z.preprocess(emptyAsUndefined, z.url({ protocol: /^https?$/ }).optional()),
    /**
     * Comma-separated addresses that receive alerts through the SMTP
     * transport. Production requires this or ALERT_WEBHOOK_URL: a dead letter
     * must reach a person, not only a log line.
     */
    ALERT_EMAIL_TO: z.preprocess(
      emptyAsUndefined,
      z
        .string()
        .transform((value) =>
          value
            .split(',')
            .map((part) => part.trim())
            .filter((part) => part !== ''),
        )
        .pipe(z.array(z.email()).min(1))
        .optional(),
    ),
    /** How often the worker scans for unalerted dead letters and stuck leases. */
    ALERT_CHECK_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(30_000),
    /** A lease expired this long without being reaped is an alert, not a blip. */
    ALERT_STALE_LEASE_GRACE_MS: z.coerce.number().int().min(0).max(86_400_000).default(120_000),
    /** While a stale-lease incident persists, repeat its alert this often. */
    ALERT_REPEAT_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(1_800_000),
    /** Per-attempt bound on a webhook delivery. */
    ALERT_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(10_000),
    /**
     * Alert when a property's business date was not rolled by the night audit
     * (business-date-lag.ts). Unset means on in production, off elsewhere: a
     * development database is weeks behind the calendar on purpose.
     */
    ALERT_BUSINESS_DATE_LAG: booleanFromEnv.optional(),
    /** Minutes after NIGHT_AUDIT_LOCAL_TIME before a missing roll counts as behind. */
    ALERT_BUSINESS_DATE_GRACE_MIN: z.coerce.number().int().min(0).max(720).default(120),
    /** While a business date stays behind, repeat its alert this often. */
    ALERT_BUSINESS_DATE_REPEAT_MS: z.coerce
      .number()
      .int()
      .min(600_000)
      .max(86_400_000)
      .default(10_800_000),
  })
  .superRefine((env, ctx) => {
    // Applies in every environment: a transport configured with a username
    // and no password (or the reverse) authenticates as nobody and fails on
    // the first send, which is a long way from the typo that caused it.
    if (env.SMTP_HOST !== undefined) {
      const hasUser = env.SMTP_USER !== undefined;
      const hasPass = env.SMTP_PASS !== undefined;
      if (hasUser !== hasPass) {
        ctx.addIssue({
          code: 'custom',
          path: [hasUser ? 'SMTP_PASS' : 'SMTP_USER'],
          message:
            'SMTP_USER and SMTP_PASS must be set together. Set both for an ' +
            'authenticated relay, or neither for an open local one.',
        });
      }
    }

    // NO-06: a messaging provider without its credentials would fail every
    // confirmation; say so at boot instead.
    if (env.GUEST_MESSAGING_PROVIDER === 'whatsapp') {
      for (const key of ['WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN'] as const) {
        if (env[key] === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is required when GUEST_MESSAGING_PROVIDER=whatsapp.`,
          });
        }
      }
    }
    if (env.GUEST_MESSAGING_PROVIDER === 'msg91') {
      for (const key of ['MSG91_AUTH_KEY', 'MSG91_TEMPLATE_ID'] as const) {
        if (env[key] === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is required when GUEST_MESSAGING_PROVIDER=msg91.`,
          });
        }
      }
    }

    // A live provider with no credentials would fall back to mock data
    // silently, which is the failure mode this whole feature has to avoid.
    // A Razorpay key id is useless without its secret, and vice versa.
    if ((env.RAZORPAY_KEY_ID === undefined) !== (env.RAZORPAY_KEY_SECRET === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['RAZORPAY_KEY_SECRET'],
        message: 'Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET together, or neither.',
      });
    }

    // Both live providers authenticate with a key AND a secret (Sandbox's
    // /authenticate; Cashfree's x-client-id + x-client-secret).
    if (env.GST_PROVIDER !== 'mock' && env.GST_API_SECRET === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['GST_API_SECRET'],
        message: `GST_PROVIDER is "${env.GST_PROVIDER}" but GST_API_SECRET is unset.`,
      });
    }

    if (env.GST_PROVIDER !== 'mock' && env.GST_API_KEY === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['GST_API_KEY'],
        message:
          `GST_PROVIDER is "${env.GST_PROVIDER}" but GST_API_KEY is unset. ` +
          'Set the key, or use GST_PROVIDER="mock" to work with clearly ' +
          'marked synthetic data.',
      });
    }

    /**
     * A lease shorter than the handler timeout is a duplicate-delivery
     * generator: the reaper returns the row to PENDING while the first
     * handler is still running, a second worker claims it, and the external
     * side effect happens twice. 2x is the margin, not 1x, to leave room for
     * the poll interval and the write that records the outcome.
     */
    if (env.OUTBOX_LEASE_MS < env.OUTBOX_HANDLER_TIMEOUT_MS * 2) {
      ctx.addIssue({
        code: 'custom',
        path: ['OUTBOX_LEASE_MS'],
        message:
          `OUTBOX_LEASE_MS (${String(env.OUTBOX_LEASE_MS)}) must be at least ` +
          `twice OUTBOX_HANDLER_TIMEOUT_MS (${String(env.OUTBOX_HANDLER_TIMEOUT_MS)}). ` +
          'A shorter lease lets a second worker claim a row while the first ' +
          'handler is still working, which delivers the side effect twice.',
      });
    }

    if (env.NODE_ENV !== 'production') return;

    if (env.MAIL_CAPTURE_DIR !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_CAPTURE_DIR'],
        message:
          'MAIL_CAPTURE_DIR is a test transport and is refused in production: ' +
          'reset and invitation links would be written to disk instead of sent.',
      });
    }

    if (env.ALERT_WEBHOOK_URL === undefined && env.ALERT_EMAIL_TO === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['ALERT_EMAIL_TO'],
        message:
          'Set ALERT_EMAIL_TO or ALERT_WEBHOOK_URL in production. A background ' +
          'job that fails permanently (a confirmation email, a night-audit step) ' +
          'must alert a person; without a sink it would only be a log line.',
      });
    }

    if (env.SMTP_HOST === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_HOST'],
        message:
          'SMTP_HOST is required in production: sign-in needs a real mail ' +
          'transport to deliver two-factor codes, and the development log ' +
          'fallback is not available here.',
      });
    }

    if (env.GST_PROVIDER !== 'mock' && env.GST_ENVIRONMENT !== 'live') {
      ctx.addIssue({
        code: 'custom',
        path: ['GST_ENVIRONMENT'],
        message:
          'GST_ENVIRONMENT must be "live" in production: the provider test host ' +
          'returns canned taxpayers, which must never reach a tax invoice.',
      });
    }

    if (env.METRICS_TOKEN === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['METRICS_TOKEN'],
        message:
          'METRICS_TOKEN is required in production: /api/v1/metrics exposes route and ' +
          'error counts and must not be public. Generate one with `openssl rand -hex 32`.',
      });
    }

    if (env.RAZORPAY_BASE_URL !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['RAZORPAY_BASE_URL'],
        message: 'RAZORPAY_BASE_URL is a test override and is refused in production.',
      });
    }

    for (const key of ['WHATSAPP_BASE_URL', 'MSG91_BASE_URL'] as const) {
      if (env[key] !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is a test override and is refused in production.`,
        });
      }
    }

    if (!env.CHANNEX_BASE_URL.startsWith('https://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['CHANNEX_BASE_URL'],
        message: 'CHANNEX_BASE_URL must be https in production (plain http is the test stand-in).',
      });
    }

    // Payments arrive by webhook in production; without its secret every
    // webhook is refused and payments wait for someone to press "Check".
    if (env.RAZORPAY_KEY_ID !== undefined && env.RAZORPAY_WEBHOOK_SECRET === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['RAZORPAY_WEBHOOK_SECRET'],
        message: 'RAZORPAY_WEBHOOK_SECRET is required in production when Razorpay keys are set.',
      });
    }

    if (env.GST_BASE_URL !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['GST_BASE_URL'],
        message: 'GST_BASE_URL is a test override and is refused in production.',
      });
    }

    if (env.GST_PROVIDER === 'mock') {
      ctx.addIssue({
        code: 'custom',
        path: ['GST_PROVIDER'],
        message:
          'GST_PROVIDER cannot be "mock" in production. Mock lookups return ' +
          'invented company names, and a fabricated legal name on a tax ' +
          'invoice is a document somebody files and claims against.',
      });
    }

    if (env.AUTH_COOKIE_SECURE === false) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_COOKIE_SECURE'],
        message: 'AUTH_COOKIE_SECURE cannot be disabled in production.',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);

  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'root'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }

  return result.data;
}

export function corsOrigins(env: Env): string[] {
  return env.API_CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}
