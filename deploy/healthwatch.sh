#!/usr/bin/env bash
# External heartbeat for the whole stack (item 11 of the production-readiness
# audit). Run from the HOST's cron every 5 minutes:
#
#   */5 * * * * cd /opt/easeit/deploy && HEALTHWATCH_PING_URL=https://hc-ping.com/<uuid> bash ./healthwatch.sh >> /var/log/easeit-healthwatch.log 2>&1
#
# Why outside the application: the worker sends EaseIt's own alerts (dead
# letters, stuck jobs, a business date the night audit did not roll). If the
# worker, Docker or the server itself is down, nothing inside can tell anyone.
# So this pings a dead-man's-switch service (healthchecks.io, Better Stack
# heartbeats, Cronitor, ...) ONLY while every service is running and none is
# unhealthy. When pings stop -- a dead container, an unhealthy backup or
# off-site copy (no good one for 26 hours), or the whole machine gone -- that
# service alerts you by email, SMS or phone.
#
#   HEALTHWATCH_PING_URL   required: pinged when everything is healthy
#   HEALTHWATCH_FAIL_URL   optional: pinged with the problem list when not
#                          (healthchecks.io: the same URL with /fail)
set -euo pipefail

cd "$(dirname "$0")"
ping_url="${HEALTHWATCH_PING_URL:?HEALTHWATCH_PING_URL is required}"
fail_url="${HEALTHWATCH_FAIL_URL:-}"

# Every long-running service in docker-compose.yml. `migrate` is one-shot.
expected="postgres redis api worker web-admin web-booking caddy backup offsite"

problems=""
# "<service> <state> <health>"; health is empty for services without a check.
if ! status="$(docker compose ps --all --format '{{.Service}} {{.State}} {{.Health}}' 2>&1)"; then
  problems="docker compose ps failed (is deploy/.env present?): $(printf '%s' "$status" | tail -n 1)"$'\n'
  expected=""
fi

for service in $expected; do
  line="$(printf '%s\n' "$status" | awk -v s="$service" '$1 == s { print; exit }')"
  if [ -z "$line" ]; then
    problems+="$service: not created"$'\n'
    continue
  fi
  state="$(echo "$line" | awk '{ print $2 }')"
  health="$(echo "$line" | awk '{ print $3 }')"
  # "starting" is a container still inside its start period: not a fault yet.
  if [ "$state" != "running" ] || [ "$health" = "unhealthy" ]; then
    problems+="$service: state=$state health=${health:-none}"$'\n'
  fi
done

stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
if [ -z "$problems" ]; then
  curl -fsS -m 10 --retry 3 -o /dev/null "$ping_url"
  echo "$stamp healthy"
else
  printf '%s unhealthy:\n%s' "$stamp" "$problems" >&2
  if [ -n "$fail_url" ]; then
    curl -fsS -m 10 --retry 3 -o /dev/null --data-raw "$problems" "$fail_url" || true
  fi
  exit 1
fi
