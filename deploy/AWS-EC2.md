# EaseIt on one AWS server (Mumbai)

A step-by-step setup for running all of EaseIt on **one EC2 server in Mumbai**
(`ap-south-1`), using the existing Docker stack (`docker-compose.yml` in this
folder). It is sized for 10 hotels over a pilot of about two months, paid for
by AWS sign-up credits.

| What                         | Choice                                        | Per month   |
| ---------------------------- | --------------------------------------------- | ----------- |
| Server (EC2)                 | `t3a.large`: 2 vCPU, 8 GB RAM, Ubuntu 24.04   | $35.99      |
| Disk (EBS)                   | 40 GB gp3, encrypted                          | about $3.65 |
| Fixed public address         | 1 Elastic IP                                  | $3.65       |
| Disk snapshots               | daily, 7 kept                                 | about $1–2  |
| Alarms, budgets, email (SNS) | CloudWatch, AWS Budgets                       | free        |
| DNS and off-site backups     | Cloudflare DNS and R2 (not AWS)               | free ≤10 GB |
| **Total**                    |                                               | **≈ $45**   |

The cost is the server being on, by the hour. It does not depend on how many
requests it serves. Prices were checked on 2026-12-03, apart from the disk
and snapshot figures, which are approximate.

**What this setup does not give you**
- **No standby server.** If the machine fails, the hotels are offline until
  it is restored, which can take hours.
- **Up to about an hour of data can be lost** if the server and its disk are
  both lost, because off-site copies are made hourly.

This is a pilot setup. Around week 6, decide whether to stay on it or move to
the full AWS design (RDS + Fargate).

Work through the parts in order. Anything shown in `<angle brackets>` is
yours to fill in. **Never paste passwords, keys or tokens into a chat,
including with Claude.**

---

## Part A: Before AWS (once)

### A1. A domain on Cloudflare

You need a domain, for example `myhotels.in`. If it isn't on Cloudflare yet:
1. In the Cloudflare dashboard, choose **Add a site** and pick the Free plan.
2. At your registrar, change the domain's nameservers to the two Cloudflare
   gives you.

These four hostnames are used throughout this guide (rename them if you
like):

| Hostname                | Serves                             |
| ----------------------- | ---------------------------------- |
| `api.<domain>`          | the API                            |
| `admin.<domain>`        | staff app                          |
| `book.<domain>`         | guest booking site                 |
| `www.<domain>`          | redirects to the booking site      |

### A2. Publish the release images

The server runs images that GitHub Actions builds and tests
(`.github/workflows/publish.yml`). No version has been published yet.

1. Commit the pending work and merge it to `master`.
2. On GitHub, open **jazs69/EaseIt → Settings → Secrets and variables →
   Actions → Variables** and add four repository variables, using your real
   domain:

   | Name                   | Value                    |
   | ---------------------- | ------------------------ |
   | `PUBLIC_API_URL`       | `https://api.<domain>`   |
   | `PUBLIC_ADMIN_URL`     | `https://admin.<domain>` |
   | `PUBLIC_MARKETING_URL` | `https://www.<domain>`   |
   | `PUBLIC_BOOKING_URL`   | `https://book.<domain>`  |

   These URLs are compiled into the web apps, so changing a domain later means
   publishing a new version.
3. Tag the release:
   ```bash
   git tag v1.0.0 && git push origin v1.0.0
   ```
4. Open the **Actions** tab and wait for "Publish images" to go green. It
   runs every release check and a full smoke test before it pushes anything.
5. Confirm the images exist under **jazs69 → Packages**: `easeit-api`,
   `easeit-ops`, `easeit-web-admin` and `easeit-web-booking`.

### A3. Have these ready

- **SMTP login** (host, port 587, user, password, from address). Staff
  sign-in codes are sent by email, so nobody can sign in without it.
- **A live GSTIN provider key and secret** (Sandbox or Cashfree).
- **Optional:** Razorpay live keys, a Channex key, WhatsApp or MSG91
  credentials.
- **A password manager.** You will generate about eight secrets.

---

## Part B: The AWS account

### B1. Create the account and choose the Paid plan

1. Go to <https://aws.amazon.com>, choose **Create an AWS account**, and
   enter your email address and an account name, for example `easeit-prod`.
2. When asked to choose a plan, choose **Paid plan**, not Free plan.
   - AWS says Free-plan accounts are for evaluation and should not hold
     sensitive data. EaseIt stores guests' ID numbers.
   - A Free-plan account closes when its credits run out, taking the hotels
     offline with it.
   - The Paid plan gets the same $100 sign-up credit.
3. Enter your contact details as an individual or a business. Add a card;
   AWS makes a small refundable verification charge. Verify your phone.
4. For support, choose **Basic support (free)**.
5. Sign in to the console as the root user, with the email and password.
6. Open **Billing and Cost Management → Credits** and check that the
   $100 credit is listed. **If it isn't, stop here.** Without it, everything
   below bills to your card.

> Indian accounts are billed by Amazon Internet Services Pvt Ltd, in rupees,
> with 18% GST. It is not confirmed whether credits cover the GST. If they
> don't, expect about ₹800 a month on your card.

### B2. Lock down the root user

1. Top right, click the account name → **Security credentials**.
2. Under **Multi-factor authentication (MFA)**, choose **Assign MFA device**
   and use a passkey or an authenticator app.
3. Do not create access keys for root. After B3, use root only for billing
   emergencies.

### B3. Create your everyday admin login

Use a plain IAM user here, **not IAM Identity Center**. Turning on Identity
Center creates an AWS Organization, and accounts in an Organization stop
earning the extra credits.

1. Open **IAM → Users → Create user**. Name: `<yourname>-admin`.
2. Tick **Provide user access to the AWS Management Console**, choose
   **I want to create an IAM user**, and set a custom password.
3. Permissions: **Attach policies directly** → **AdministratorAccess**.
4. Create the user, then copy the **console sign-in URL** it shows.
5. Sign out. Sign in with that URL as the new user, then add MFA to it
   (top right → **Security credentials** → **Assign MFA device**).

From here on, always work as this user.

### B4. Switch the console to Mumbai

Top right, next to your name, choose the region **Asia Pacific (Mumbai)
ap-south-1**. Check it every time you create something: resources in another
region are separate and still cost money.

### B5. Budgets and billing alerts

Billing settings are global, so the region doesn't matter here.

1. **Billing and Cost Management → Billing preferences**: turn on **Receive
   AWS Free Tier alerts** and **PDF invoices by email**.
2. **Budgets → Create budget → Use a template → Zero spend budget**, with
   your email address. It emails you when your card is actually charged,
   meaning the credits are gone or something isn't covered by them.
3. **Budgets → Create budget → Customize (advanced) → Cost budget**:
   - Monthly, fixed amount **$50**.
   - Under **Advanced options → Charge types**, untick **Credits**, so the
     budget counts what you use, not what you pay.
   - Alerts at 80% actual and 100% forecasted, to your email address.

   This tells you if usage is running above the planned $45.
4. On the console home page, open the **Explore AWS** credit activities
   panel. Setting up a budget is usually one of the activities, worth extra
   credit. If you do any of the others, delete everything they create as soon
   as the activity shows complete, especially an RDS database.

---

## Part C: The server

### C1. Key pair (for SSH)

1. **EC2 → Network & Security → Key pairs → Create key pair**.
   - Name: `easeit-prod`. Type: **ED25519**. Format: **.pem**.
2. Move the downloaded file to `C:\Users\<you>\.ssh\easeit-prod.pem`.
3. In PowerShell, restrict the file to your own Windows user; SSH refuses a
   key file that others can read:
   ```powershell
   icacls "$HOME\.ssh\easeit-prod.pem" /inheritance:r /grant:r "$($env:USERNAME):R"
   ```

Keep a copy of this file in your password manager. AWS cannot give it to you
again.

### C2. Security group (firewall)

**EC2 → Security Groups → Create security group**.
- Name: `easeit-web`. Description: `EaseIt server`. VPC: the default.
- Inbound rules:

| Type        | Port | Source                    | Why                     |
| ----------- | ---- | ------------------------- | ----------------------- |
| HTTP        | 80   | Anywhere-IPv4 (0.0.0.0/0) | HTTPS certificates, redirect |
| HTTPS       | 443  | Anywhere-IPv4             | the sites               |
| Custom UDP  | 443  | Anywhere-IPv4             | HTTP/3 (Caddy)          |
| SSH         | 22   | **My IP**                 | your login only         |

Leave outbound at the default (all allowed). **Never open 5432 (PostgreSQL)
or 6379 (Redis)**. They publish no ports, and that's deliberate.

If your home or office IP changes, SSH stops connecting. Edit this rule and
pick **My IP** again.

### C3. Launch the instance

**EC2 → Instances → Launch instances**:

| Setting                         | Value                                                      |
| ------------------------------- | ---------------------------------------------------------- |
| Name                            | `easeit-prod`                                              |
| AMI                             | **Ubuntu Server 24.04 LTS**, 64-bit **(x86)**, not Arm. The images are built for x86. |
| Instance type                   | **t3a.large**. It isn't marked "free tier eligible". That's fine: it bills to your credits. |
| Key pair                        | `easeit-prod`                                              |
| Network settings → Edit         | default VPC, any subnet, **Auto-assign public IP: Enable**, **Select existing security group → easeit-web** |
| Configure storage               | **40 GiB, gp3**. Open **Advanced** and set **Encrypted: Yes** with the default key. |
| Advanced details → Termination protection | **Enable**                                       |
| Advanced details → Credit specification   | **Standard** (see below)                         |
| Advanced details → Metadata version       | **V2 only (token required)**                     |

Click **Launch instance**. In under a minute it shows **Running** with
**2/2 checks passed**.

**Standard** credit mode means the server can never charge for extra CPU.
Under sustained heavy load it slows down instead. With **Unlimited**, it stays
fast and bills about $0.05 per vCPU-hour above the baseline. Normal traffic
for 10 hotels stays under the baseline. Change it any time from **Actions →
Instance settings → Change credit specification**.

### C4. Fixed public address (Elastic IP)

1. **EC2 → Elastic IPs → Allocate Elastic IP address → Allocate**.
2. Select it → **Actions → Associate Elastic IP address** → instance
   `easeit-prod` → **Associate**.
3. Write down this IP. The rest of the guide calls it `<EIP>`.

An Elastic IP still bills when it isn't attached to a running server. Release
it if you ever delete the server.

### C5. Daily disk snapshots

These are a third safety layer. The application's own verified backups and
the off-site copies are the main ones.

1. **EC2 → Elastic Block Store → Lifecycle Manager → Create lifecycle policy
   → Default policy → EBS snapshots**.
2. Create one every **1 day** and keep them **7 days**.

If the console's wording differs, any daily schedule that keeps 7 days is
right. A snapshot of the running database is crash-consistent: PostgreSQL
can start from it, but restore from the application's backups first.

### C6. Alarms

1. **SNS → Topics → Create topic**: Standard, name `easeit-alerts`.
2. **Create subscription**: protocol Email, endpoint your email address.
   Click the confirmation link AWS emails you.
3. In **CloudWatch → Alarms → Create alarm → EC2 → Per-Instance Metrics**,
   create three alarms for `easeit-prod`:

| Metric                       | Condition                               | Actions                                          |
| ---------------------------- | --------------------------------------- | ------------------------------------------------ |
| `StatusCheckFailed_System`   | ≥ 1 for 2 of 2 periods of 1 minute      | Notify `easeit-alerts` **and** EC2 action **Recover** |
| `CPUUtilization`             | ≥ 80 for 3 of 3 periods of 5 minutes    | Notify `easeit-alerts`                           |
| `CPUCreditBalance`           | ≤ 50 for 1 period of 5 minutes          | Notify `easeit-alerts`                           |

**Recover** moves the server to healthy hardware, keeping its disk and IP, if
AWS's own hardware fails. A low CPU credit balance means the server is about
to be slowed down: switch to Unlimited (C3) or find what is busy.

---

## Part D: DNS

In **Cloudflare → your domain → DNS → Records**, add four **A** records:

| Name    | IPv4 address | Proxy status                     |
| ------- | ------------ | -------------------------------- |
| `api`   | `<EIP>`      | **DNS only** (grey cloud)        |
| `admin` | `<EIP>`      | DNS only                         |
| `book`  | `<EIP>`      | DNS only                         |
| `www`   | `<EIP>`      | DNS only                         |

Keep all four records **DNS only**, never proxied (orange cloud).
- Caddy on the server gets the HTTPS certificates itself.
- The API needs each guest's real IP address for its per-guest booking
  limits. Cloudflare's proxy would replace it with Cloudflare's.

Check from PowerShell that each name resolves to `<EIP>`:
```powershell
nslookup api.<domain> 1.1.1.1
```

---

## Part E: Set up the server

### E1. Connect

From PowerShell on your PC:
```powershell
ssh -i "$HOME\.ssh\easeit-prod.pem" ubuntu@<EIP>
```
Answer `yes` to the fingerprint question the first time. Everything in E2–E9
runs **on the server**.

### E2. Update, swap and Docker

```bash
sudo apt update && sudo apt -y upgrade

# 2 GB of swap as a safety margin if memory runs short (8 GB RAM is the main budget)
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# Docker Engine and the Compose plugin (Docker's official installer)
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh
sudo usermod -aG docker ubuntu

sudo reboot
```
Wait a minute, reconnect (E1), then check Docker:
```bash
docker version && docker compose version
```

Ubuntu installs security updates automatically (`unattended-upgrades`). The
server stays on UTC; that is what `BACKUP_TIME` assumes.

### E3. Copy the deploy folder to the server

On the server:
```bash
sudo mkdir -p /opt/easeit/backups && sudo chown -R ubuntu:ubuntu /opt/easeit
```

On your **PC**, from `D:\EaseIt`, checked out at the tag you published (`git
checkout v1.0.0`), so the scripts match the images:
```powershell
scp -i "$HOME\.ssh\easeit-prod.pem" -r deploy ubuntu@<EIP>:/opt/easeit/
```

Back on the server:
```bash
chmod +x /opt/easeit/deploy/*.sh
ls /opt/easeit/deploy        # docker-compose.yml, Caddyfile, backup.sh, ...
```

### E4. Fill in `.env`

```bash
cd /opt/easeit/deploy
cp .env.example .env && chmod 600 .env
openssl rand -hex 24   # POSTGRES_PASSWORD
openssl rand -hex 24   # APP_DB_PASSWORD
openssl rand -hex 32   # JWT_SECRET
openssl rand -hex 32   # METRICS_TOKEN
nano .env              # Ctrl+O, Enter to save; Ctrl+X to exit
```

Paste each generated value into `.env`, and save each one in your password
manager too. Set:

| Variable              | Value                                               |
| --------------------- | --------------------------------------------------- |
| `EASEIT_REGISTRY`     | `ghcr.io/jazs69`                                    |
| `EASEIT_VERSION`      | `1.0.0` (the tag, without the `v`)                  |
| `API_DOMAIN` etc.     | `api.<domain>`, `admin.<domain>`, `book.<domain>`, `www.<domain>` |
| `ACME_EMAIL`          | your email (certificate expiry notices)            |
| `AUTH_COOKIE_DOMAIN`  | `.<domain>`, with the leading dot                   |
| `DEFAULT_PROPERTY_SLUG` | leave empty for now (set in E8)                   |
| `SMTP_*`              | your mail relay                                     |
| `GST_*`               | live provider, key, secret; `GST_ENVIRONMENT=live`  |
| `ALERT_EMAIL_TO`      | where failed background jobs are reported           |
| `BACKUP_DIR`          | `/opt/easeit/backups` (the default)                 |
| `RCLONE_CONFIG_FILE`  | `/opt/easeit/rclone.conf` (the default)             |

Razorpay, Channex and WhatsApp can stay empty and be added later. After
changing them, restart with `docker compose up -d`. If you use Cashfree for
GSTIN lookups, whitelist `<EIP>` in its dashboard.

### E5. Let the server pull the images

The GitHub packages are private, so the server needs a read-only token.

1. On GitHub: **Settings → Developer settings → Personal access tokens →
   Tokens (classic) → Generate new token**.
   - Scope: **`read:packages` only**.
   - Expiry: 90 days. Put a reminder in your calendar to renew it.
2. On the server, log in to the registry. It prompts for the password; paste
   the token there, not on the command line:
   ```bash
   docker login ghcr.io -u jazs69
   ```

### E6. Off-site backups (Cloudflare R2)

The stack refuses to start without an encrypted off-site copy.

1. In **Cloudflare → R2**, enable R2. It may ask for a card; up to 10 GB is
   free. Then **Create bucket** `easeit-backups`, with location hint
   **Asia-Pacific**.
2. In **R2 → Manage API tokens → Create API token**:
   - Permission: **Object Read & Write**, for that bucket only.
   - Note the **Access Key ID**, the **Secret Access Key**, and the
     endpoint, `https://<account id>.r2.cloudflarestorage.com`.
3. On the server, run:
   ```bash
   docker run --rm -it -v /opt/easeit:/config/rclone rclone/rclone:1.75.2 config
   ```
   Then answer as follows:

   - `n` (new remote)
     - name `easeit-store`
     - type `s3`
     - provider `Cloudflare`
     - `env_auth` false
     - the access key and the secret
     - region `auto`
     - endpoint: the R2 endpoint
     - Edit advanced config: `y`, set `no_check_bucket = true`; accept the
       defaults for everything else
   - `n` again
     - name `easeit-crypt`
     - type `crypt`
     - remote `easeit-store:easeit-backups/easeit`
     - `filename_encryption` standard
     - `directory_name_encryption` true
     - password: `g` (generate)
     - salt password: `g` (generate)
     - **Copy both generated passwords into your password manager now.**
   - `q` to quit.

   Then:
   ```bash
   chmod 600 /opt/easeit/rclone.conf
   ```

Without the two crypt passwords, nobody can decrypt the backups, you
included. Keep them off the server.

### E7. First start

```bash
cd /opt/easeit/deploy
docker compose pull
docker compose up -d
docker compose logs migrate      # ends with: [ops] done
docker compose ps                # api, web-admin, web-booking healthy; worker running
```

Then check:
- `https://api.<domain>/api/v1/health/ready` in a browser answers 200,
  served over HTTPS with a padlock.
- If a site shows a certificate error, run `docker compose logs caddy`. The
  usual causes are a DNS record not pointing at `<EIP>` yet, or a record left
  proxied (orange) in Cloudflare.

### E8. Add the hotels

For each hotel (README section 4 has the details):
```bash
docker compose run --rm \
  -e PROPERTY_NAME="<Hotel name>" \
  -e PROPERTY_SLUG=<hotel-slug> \
  -e PROPERTY_TIMEZONE=Asia/Kolkata \
  -e ADMIN_EMAIL=<owner email> \
  -e ADMIN_FIRST_NAME=<First> -e ADMIN_LAST_NAME=<Last> \
  -e WEB_ADMIN_URL=https://admin.<domain> \
  migrate provision
```

It prints the hotel ID and a **single-use invitation link, valid for 72
hours**. Send each link only to that administrator. The hotel ID appears in
every booking code and **cannot be changed later**.

Then set the hotel `https://book.<domain>/` opens by default. Every other
hotel is at `/<slug>`:
```bash
nano .env                        # DEFAULT_PROPERTY_SLUG=<hotel-slug>
docker compose up -d web-booking
```

**Start with 2 or 3 hotels.** Watch CPU and memory for a few days (`docker
stats`, and the alarms), then add the rest.

### E9. Prove the backups work, before the first real booking

```bash
docker compose run --rm backup now        # dump, restore into scratch, verify
docker compose run --rm offsite now       # encrypt and upload to R2
docker compose run --rm offsite list      # the copy is there
docker compose run --rm backup pitr-check # replay WAL to now and check it
docker compose ps backup offsite          # both healthy
```

In the R2 bucket you should see only scrambled file names. That confirms the
copies are encrypted.

---

## Part F: Monitoring from outside (free)

AWS's alarms watch the machine, and EaseIt's own alerts come from the worker.
These two outside checks cover the worker, Docker and the whole server being
down.

1. **UptimeRobot** (free): HTTPS monitors every 5 minutes on:
   - `https://api.<domain>/api/v1/health/ready`
   - `https://book.<domain>/<hotel-slug>`
   - `https://admin.<domain>/login`

   Alert by email, plus the mobile app.
2. **healthchecks.io** (free): create a check with a **5 minute** period and
   **10 minute** grace. On the server:
   ```bash
   sudo touch /var/log/easeit-healthwatch.log && sudo chown ubuntu /var/log/easeit-healthwatch.log
   crontab -e
   ```
   Add one line:
   ```
   */5 * * * * cd /opt/easeit/deploy && HEALTHWATCH_PING_URL=https://hc-ping.com/<uuid> HEALTHWATCH_FAIL_URL=https://hc-ping.com/<uuid>/fail bash ./healthwatch.sh >> /var/log/easeit-healthwatch.log 2>&1
   ```
   The check pings only while every container is running and the backups
   are fresh, so a missed ping means something needs you.

---

## Part G: Go-live check

- [ ] Each administrator accepted their invitation and signed in. That proves
      email works.
- [ ] Room types, rooms, rates, GSTIN and invoice prefix set for each hotel
      (admin app → Settings).
- [ ] One test booking made on `book.<domain>`; the confirmation email
      arrived; the booking was cancelled afterwards.
- [ ] Razorpay webhook (if used) set to
      `https://api.<domain>/api/v1/webhooks/razorpay`.
- [ ] `docker compose ps`: everything healthy.
- [ ] `backup list` shows a verified backup; `offsite list` shows its copy.
- [ ] UptimeRobot is green, and healthchecks.io has received pings.
- [ ] Billing → Credits shows the balance going down as expected (about $1.50
      a day).
- [ ] Saved in the password manager: the `.pem` key, `.env` values, both
      rclone crypt passwords, the AWS root and admin MFA.

---

## Part H: Running it

| When               | Do                                                                    |
| ------------------ | --------------------------------------------------------------------- |
| Weekly             | Billing → Credits and Bills; `docker compose ps`; `docker stats`      |
| New version        | Back up first, then set `EASEIT_VERSION` in `.env`, `docker compose pull && docker compose up -d` (README section 5) |
| Your IP changed    | EC2 → Security Groups → `easeit-web` → edit the SSH rule → My IP       |
| Token expiring     | New `read:packages` token, then `docker login ghcr.io` again           |
| Week 6             | Decide: keep this server (about ₹5,000/month after credits, with GST), or move to the RDS + Fargate design |

**If you shut it down after the pilot**, nothing keeps billing once you:
1. Take a final `backup now` and `offsite now`.
2. Turn off termination protection, then **terminate** the instance.
3. **Release** the Elastic IP.
4. Delete the snapshots and the Lifecycle Manager policy.

The R2 copies stay with Cloudflare.
