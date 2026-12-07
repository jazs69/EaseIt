# Deploying EaseIt

One Linux server runs everything with Docker Compose: PostgreSQL 17, Redis,
the API, the worker, the three web apps and Caddy in front for HTTPS. At ten
properties and ~50 staff that is the right size (CLAUDE.md section 1): one
database, scaled vertically.

```
            internet ─► Caddy :443 ─┬─► api           :4000 ─┬─► postgres (app role, RLS)
                                    ├─► web-admin     :3000  │
                                    ├─► web-booking   :3000  └─► redis ◄── worker
                                    └─► www (MARKETING_DOMAIN): redirect to the booking site
            migrate (one-shot, owner login): migrations → reference data → app role
```

Images come from GitHub Container Registry, published by
`.github/workflows/publish.yml` when a `vX.Y.Z` tag is pushed. That workflow runs
the full release checks and a smoke test of this exact stack first, and pushes
nothing if either fails. Deploying is always a person running the commands
below; GitHub holds no server credentials.

## 1. Once per repository

Set the public URLs the web images are built for, under _Settings → Secrets
and variables → Actions → Variables_:

| Variable               | Example                     |
| ---------------------- | --------------------------- |
| `PUBLIC_API_URL`       | `https://api.example.com`   |
| `PUBLIC_ADMIN_URL`     | `https://admin.example.com` |
| `PUBLIC_MARKETING_URL` | `https://www.example.com`   |
| `PUBLIC_BOOKING_URL`   | `https://book.example.com`  |

They are compiled into the browser bundles, so changing a domain means
publishing a new version. The workflow refuses to build without
`PUBLIC_API_URL`.

Publish a version:

```bash
git tag v1.0.0 && git push origin v1.0.0
```

## 2. Once per server

- Ubuntu 24.04 (or any Linux with Docker Engine and the Compose plugin), 4 vCPU,
  8 GB RAM, 80 GB disk is comfortable for ten properties.
- DNS A/AAAA records for the four hostnames pointing at the server, _before_
  the first start (Caddy requests certificates immediately).
- Ports 80 and 443 open. Nothing else needs to be: PostgreSQL and Redis
  publish no ports.
- An SMTP relay. Sign-in codes are emailed, so nobody can sign in without it.

```bash
sudo mkdir -p /opt/easeit && cd /opt/easeit
# copy deploy/docker-compose.yml, Caddyfile, backup.sh and .env.example here
cp .env.example .env && chmod 600 .env
# fill in .env: domains, EASEIT_REGISTRY/EASEIT_VERSION, and generate secrets:
openssl rand -hex 24   # POSTGRES_PASSWORD
openssl rand -hex 24   # APP_DB_PASSWORD
openssl rand -hex 32   # JWT_SECRET
```

If the GHCR packages are private, log in once with a token that has
`read:packages`: `echo <token> | docker login ghcr.io -u <user> --password-stdin`.

**GSTIN lookups.** Production needs a real provider, `sandbox` (Sandbox.co.in: an API key and
secret) or `cashfree` (Secure ID: client id as `GST_API_KEY`, client secret as `GST_API_SECRET`;
whitelist the server's IP in the Cashfree dashboard). Production also needs
`GST_ENVIRONMENT=live`. Check the keys from a checkout of the repository before deploying. Each run
is one metered lookup:

```bash
pnpm --filter @repo/api build
GST_PROVIDER=sandbox GST_API_KEY=... GST_API_SECRET=... GST_ENVIRONMENT=live \
  pnpm gst:smoke -- <a real GSTIN>      # exit 0 and "OK: sandbox answered (VERIFIED)"
```

With the provider's test keys, use `GST_ENVIRONMENT=test`. Those answers are tagged MOCK and
marked "(PROVIDER TEST DATA)", never VERIFIED.

## 3. First start

```bash
docker compose pull
docker compose up -d
docker compose logs migrate     # [ops] 1/3 migrations ... [ops] done
docker compose ps               # api, web-* healthy; worker running
```

`migrate` runs before the API and worker on every `up`: it applies pending
migrations with the owner login, refreshes the permission catalog, system
roles and amenities, and (re)asserts the app role the API connects as. It is
idempotent.

## 4. Add a hotel and its first administrator

Nothing in the application creates a property, so each hotel is provisioned
once:

```bash
docker compose run --rm \
  -e PROPERTY_NAME="Grand Marine Goa" \
  -e PROPERTY_SLUG=grand-marine-goa \
  -e PROPERTY_TIMEZONE=Asia/Kolkata \
  -e ADMIN_EMAIL=owner@example.com \
  -e ADMIN_FIRST_NAME=Asha -e ADMIN_LAST_NAME=Rao \
  -e WEB_ADMIN_URL=https://admin.example.com \
  migrate provision
```

It creates the property (with the default GST slabs for INR) and prints its
**hotel ID**, assigned automatically: the next free number, `10001` for the
first hotel. To choose it yourself, add `-e PROPERTY_CODE=31001`. The ID appears
in every booking code (`EST-10001-482137`), on folios and in staff addresses,
and there is no screen to change it later. It then grants the
administrator (`ADMIN_ROLE`, default `SUPER_ADMIN`; use `PROPERTY_ADMIN` for a
single-hotel manager) and prints a **single-use invitation link valid for 72
hours**. Send it to that person only; they choose their own password. Re-running
never edits an existing property; for an administrator who has not signed in
yet it issues a fresh link and revokes the old one.

Then, in the admin app: room types and rooms, rates, Settings → General
(the hotel's GSTIN and invoice prefix), taxes and policies. Further staff are
invited from the Staff screen.

## 5. Upgrade

```bash
# in .env: EASEIT_VERSION=1.1.0
docker compose pull
docker compose up -d            # migrate runs first; api/worker restart after it
docker compose ps
```

Take a backup first: `docker compose run --rm backup now` (it dumps, restores
the dump into a scratch database, checks it and only then reports success).

Migrations only ever roll forward. **Rolling back** to an earlier image is safe
only when the release being undone added no migration; otherwise restore that
pre-upgrade backup (section 6) with the earlier `EASEIT_VERSION`, or ship a
fix forward.

## 6. Backups and recovery

The `backup` service dumps the database once a day at `BACKUP_TIME` (UTC;
default 22:00, which is 03:30 in India, after the 03:00 night audit), into `BACKUP_DIR` (default
`/opt/easeit/backups`). **A backup only counts once it has been restored**: each
dump is restored into a scratch database and checked in four layers (object
inventory, the double-booking guards and every constraint, each table's row
count against a manifest read in the same snapshot as the dump, and the
inventory and booking invariants), then the scratch database is dropped. Files
older than `BACKUP_RETENTION_DAYS` (14) are deleted, except the newest
`BACKUP_MIN_KEEP` (3) verified ones. The service turns **unhealthy** when no
backup has succeeded for 26 hours.

```bash
docker compose run --rm backup list      # what exists and whether it verified
docker compose run --rm backup now       # an extra backup, e.g. before an upgrade
docker compose run --rm backup verify    # rehearse a restore of the newest one again
docker compose ps backup                 # healthy = a good backup in the last 26 h
```

Each backup is four files: the `.dump`, its `.sha256`, the `.manifest` it is
checked against and a `.verified` record. Keep them together.

### Off-site copies (required)

A backup on the same disk does not survive losing the disk. The `offsite`
service (`deploy/offsite.sh`, rclone) copies every **verified** backup to
storage you choose, **encrypted on this server first**: it refuses any rclone
remote that is not of type `crypt`, because the dumps hold guests' names,
contacts and identity document numbers. It checks each upload by reading it
back, keeps `OFFSITE_RETENTION_DAYS` (90) of copies, and turns **unhealthy**
when no pass has succeeded for 26 hours. Compose will not start without
`OFFSITE_REMOTE`.

Set it up once. Any rclone storage works; an S3-compatible bucket (Backblaze
B2, Cloudflare R2, AWS S3 in `ap-south-1`) with static keys is simplest. Make
the bucket private, give the key access to that bucket only, and turn on the
bucket's versioning or object lock if it has one, so that a stolen server
cannot also delete its backups.

```bash
# Writes /opt/easeit/rclone.conf (the path RCLONE_CONFIG_FILE names).
docker run --rm -it -v /opt/easeit:/config/rclone rclone/rclone:1.75.2 config
#   n) New remote  name: easeit-store  type: s3 (or b2, ...)  then keys, region, endpoint
#   n) New remote  name: easeit-crypt  type: crypt
#        remote: easeit-store:<bucket>/easeit
#        filename_encryption: standard   directory_name_encryption: true
#        password: g (generate)          password2 (salt): g (generate)
chmod 600 /opt/easeit/rclone.conf

docker compose up -d offsite
docker compose run --rm offsite now     # one pass now
docker compose run --rm offsite list    # what the remote holds (decrypted names)
docker compose ps offsite               # healthy = a good pass in the last 26 h
```

**Save `rclone.conf` (or at least the two crypt passwords) in your password
manager, away from this server.** Without them the copies cannot be decrypted,
by you or anyone else; that is the point, and it is also how backups get lost.

The release smoke test (`deploy/smoke.sh`, step 6b) proves this path on every
release with a local crypt remote: the remote holds only ciphertext, a plain
remote is refused, and a fetched copy is byte-identical and restores.

### Recovering the database

Nothing here ever writes into the live database. A restore goes into a new
one, and switching is a separate, explicit step that keeps the old database.

```bash
# 1. Restore the newest verified backup (or name a file) into a NEW database.
#    It is checked exactly like the nightly rehearsal; the live data is untouched.
docker compose run --rm backup restore
#    ... RESTORED_DATABASE=easeit_restored_20261117t013110z

# 2. Stop everything that talks to the database. Activate refuses otherwise.
docker compose stop api worker

# 3. Swap: the restored database becomes `easeit`, the old one is kept as
#    easeit_before_<time> (drop it by hand once you are sure).
docker compose run --rm backup activate easeit_restored_20261117t013110z

# 4. Start again. `migrate` re-grants the app role and applies any migration
#    newer than the backup before the API starts.
docker compose up -d
```

On a **new server**: set it up as in sections 2 and 3, put the saved
`rclone.conf` at `RCLONE_CONFIG_FILE`, fetch a backup from the off-site copy,
then run the four steps above:

```bash
docker compose run --rm offsite list                     # pick a stamp
docker compose run --rm offsite fetch 20261117T013110Z   # into BACKUP_DIR
docker compose run --rm backup restore /backups/easeit-20261117T013110Z.dump
```

Restoring a dump loses everything written after it: with one dump a day, up
to 24 hours. To lose less, recover to a moment instead (below).

### Point-in-time recovery

PostgreSQL archives every finished WAL segment, gzipped, into `BACKUP_DIR/wal`
(`postgres-start.sh`, `wal-archive.sh`), closing a segment at least every
`WAL_ARCHIVE_TIMEOUT` seconds (300). That is the **recovery point objective:
at most 5 minutes of committed work** if the server's disk is lost, plus the
off-site copy's interval (`OFFSITE_INTERVAL_MIN`, 60) if the whole server is.
Each nightly run also takes a **base backup** into `BACKUP_DIR/base`, replays
it to consistency in a throwaway server inside the backup container and runs
the same guard and invariant checks as a dump. The newest `BASEBACKUP_KEEP`
(7) verified ones are kept, which is how far back a recovery can go, and WAL
older than the oldest of them is deleted. A nightly run fails, and `backup`
turns unhealthy, while PostgreSQL reports archiving failures.

```bash
# Recover to a moment (give the zone). The replay happens in a throwaway
# server; the result is restored into a NEW database and verified like a dump.
docker compose run --rm backup pitr '2026-11-28 14:30:00+05:30'
#    ... RESTORED_DATABASE=easeit_pitr_20261128t091512z
# Then steps 2-4 above, with that name:
docker compose stop api worker
docker compose run --rm backup activate easeit_pitr_20261128t091512z
docker compose up -d

docker compose run --rm backup pitr-check   # replay to the latest moment and check it
docker compose run --rm backup list         # base backups, and the newest archived WAL
```

A recovery restores the moment's data into a new database (dumped from the
replayed copy and restored), so it takes a few minutes for this database's
size: the **recovery time objective is under 30 minutes**, most of it the
stop/activate/start above. Rehearsed 2026-11-28 against throwaway containers
wired like this stack: recovered to a second between two writes, with the
earlier write present, the later absent and the live database untouched.

On a **new server**, fetch the base backups and the WAL first:
`docker compose run --rm offsite fetch-pitr`, then `pitr` as above.

Turning this on for an existing install needs PostgreSQL restarted once
(`docker compose up -d` recreates it with the new entrypoint); the first base
backup is taken at the next nightly run, or now with `backup now`.

## 7. Day to day

| Task                   | Command                                                                       |
| ---------------------- | ----------------------------------------------------------------------------- |
| Logs                   | `docker compose logs -f api worker`                                           |
| Outbox backlog         | `curl https://api.example.com/api/v1/health/outbox`                           |
| Database shell (owner) | `docker compose exec postgres psql -U easeit easeit`                          |
| Restart one service    | `docker compose restart worker`                                               |
| Backups                | `docker compose run --rm backup list`                                         |
| Night audit dry run    | `docker compose run --rm worker node dist/audit-dry-run.js --property=<slug>` |
| Queue dashboard        | see below                                                                     |

The worker drains the outbox (booking confirmations, night audit runs) and runs
each property's night-audit schedule; if it is down, bookings still work and
the emails go out when it returns.

**Night audit dry run** (`audit:dry-run`): what tonight's audit would do, step
by step (no-shows, each night's charge, folios closed or flagged, the projected
snapshot, the date roll), without doing any of it. It reads in one READ ONLY
transaction, so PostgreSQL refuses any write. Exit status 0 means the run
would complete, 2 that it would stop at a step (the output says which and why).
Add `--date=YYYY-MM-DD` to check a date, `--json` for the full detail.

**Queue dashboard** (`queue:ui`, Bull Board, read-only): the outbox queue in
Redis. It has no login, so it is never exposed: run it on the server, bound to
the server's loopback, and reach it through an SSH tunnel.

```bash
# on the server
docker compose run --rm -p 127.0.0.1:3100:3100 -e QUEUE_UI_HOST=0.0.0.0 -e QUEUE_UI_ALLOW_NON_LOOPBACK=true worker node dist/queue-ui.js
# on your machine, then open http://localhost:3100
ssh -L 3100:127.0.0.1:3100 <server>
```

Retries and removals are off on purpose: PostgreSQL (`outbox_event`) owns
delivery and retries, and the dispatcher re-publishes anything Redis loses.

### Guest messages by WhatsApp or SMS

Booking confirmations go by email always, and also to the booker's phone when
they tick "send my confirmation to my phone" on the booking site (or the desk
ticks it with their agreement). Set `GUEST_MESSAGING_PROVIDER` and restart:

- `whatsapp`: in Meta Business Manager, add a WhatsApp Business number, create
  a system-user **permanent** access token with `whatsapp_business_messaging`,
  and get a **Utility** template approved with five body variables, in this
  order: `{{1}}` guest name, `{{2}}` hotel, `{{3}}` booking code, `{{4}}`
  check-in, `{{5}}` check-out. Set `WHATSAPP_PHONE_NUMBER_ID`,
  `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_TEMPLATE_NAME` and its language.
- `msg91`: register the hotel and an SMS template on DLT (Indian law), link it
  to an MSG91 Flow whose variables are `var1`..`var5` in the same order, and
  set `MSG91_AUTH_KEY` and `MSG91_TEMPLATE_ID`.

A number written without a country code gets `GUEST_MESSAGING_DEFAULT_COUNTRY_CODE`
(91). Each booking is messaged at most once; a refusal the provider will
repeat (bad number, unapproved template) ends DEAD and alerts like a failed
email, and a timeout is retried.

### Alerts

The worker reports three conditions to `ALERT_EMAIL_TO`, and to
`ALERT_WEBHOOK_URL` if one is set:

- **A background job failed for good** (it used up its retries, or its input can
  never succeed). The alert names the job type, its id, the hotel code and the
  recorded error. The job stays in `outbox_event` with status `DEAD`. Each one
  is reported once. If no alert channel accepts it (mail server down, webhook
  failing), it is retried every 30 seconds until one does. A burst is sent in
  batches of 20.
- **Work is stuck**: a job's worker lease ran out more than 2 minutes ago and
  nothing reclaimed it. That means no worker is running, or all of them are
  stuck. Repeated every 30 minutes while it lasts. If the worker itself is
  down, it cannot send this, so also watch the API's `/api/v1/health/outbox`
  (`staleLeases`, `oldestPendingAgeSeconds`) from an external uptime monitor.
- **The business date is behind**: the night audit should have closed the day
  (by `NIGHT_AUDIT_LOCAL_TIME`, 03:00, plus 2 hours in the hotel's timezone)
  and the business date has not moved. Until it does, room charges and
  no-shows for those nights are not posted and the booking engine treats the
  old date as today; the scheduler never catches up a missed night by itself.
  Run the audit from **Night audit**, one day at a time, oldest first. Repeated
  every 3 hours while it lasts, and at once if another day is lost. On by
  default in production (`ALERT_BUSINESS_DATE_LAG`).

To find dead jobs:

```sh
docker compose exec postgres psql -U easeit easeit -c \
  "SELECT id, \"eventType\", \"lastError\", \"completedAt\" FROM outbox_event WHERE status = 'DEAD' ORDER BY \"completedAt\" DESC LIMIT 20"
```

Tuning (optional): `ALERT_CHECK_MS` (30000), `ALERT_STALE_LEASE_GRACE_MS`
(120000), `ALERT_REPEAT_MS` (1800000), `ALERT_TIMEOUT_MS` (10000),
`ALERT_BUSINESS_DATE_GRACE_MIN` (120), `ALERT_BUSINESS_DATE_REPEAT_MS` (10800000).

### Uptime monitoring (required)

Everything above is sent **by the worker**, so it cannot report the worker,
Docker or the server being down. Two outside checks close that gap; any
monitoring service with phone or SMS alerts will do (UptimeRobot, Better
Stack, healthchecks.io, Cronitor).

1. **HTTP checks**, every 1 to 5 minutes, alert after two failures:

   | Check              | URL                                        | Expect         |
   | ------------------ | ------------------------------------------ | -------------- |
   | API and database   | `https://<API_DOMAIN>/api/v1/health/ready` | 200            |
   | Guest booking site | `https://<BOOKING_DOMAIN>/<hotel slug>`    | 200            |
   | Staff app          | `https://<ADMIN_DOMAIN>/login`             | 200            |
   | TLS certificate    | all three hosts                            | > 14 days left |

2. **Heartbeat** (dead-man's switch) from this server's cron, which also
   covers the worker, backups and off-site copies:

   ```bash
   # crontab -e  (as a user in the docker group)
   */5 * * * * cd /opt/easeit/deploy && HEALTHWATCH_PING_URL=https://hc-ping.com/<uuid> HEALTHWATCH_FAIL_URL=https://hc-ping.com/<uuid>/fail bash ./healthwatch.sh >> /var/log/easeit-healthwatch.log 2>&1
   ```

   `deploy/healthwatch.sh` pings only while every long-running service is
   running and none is unhealthy (a backup or off-site copy older than 26
   hours makes its service unhealthy). Set the heartbeat's period to 5 minutes
   and its grace to 10: a missed ping means a dead container, a failed backup,
   or the machine itself is gone.

Staff see who changed what in the admin app under **Audit Log** (permission
`audit_log:read`, held by property administrators).

## Images

| Image                  | Runs                                                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `easeit-api`           | `node dist/main.js` (API), `node dist/worker.js`, and the operator tools `dist/audit-dry-run.js` and `dist/queue-ui.js` |
| `easeit-ops`           | `ops.sh migrate` (default) or `ops.sh provision`                                                                        |
| `easeit-web-admin`     | staff dashboard (Next.js standalone)                                                                                    |
| `easeit-web-booking`   | public booking engine                                                                                                   |
| `easeit-web-marketing` | marketing site (built by hand only; not deployed)                                                                       |

`web-marketing` describes EaseIt the software, not a hotel, so a single-hotel
deployment does not run it: Caddy answers `MARKETING_DOMAIN` with a temporary
(302) redirect to the booking site, and the release workflow no longer builds
or publishes that image.

All five build from the repository's root `Dockerfile` (`--target <name>`);
`deploy/smoke.sh` starts this stack from locally built images and checks it,
including a backup, its restore rehearsal and the full recovery above; it is
what the publish workflow runs before pushing. The `backup` service uses the
stock `postgres:17` image with `backup.sh` mounted in.
