# Self-hosting Plenary

## What you need

- A Linux server (x86 or ARM) with [Docker](https://docs.docker.com/engine/install/) and its Compose plugin
- A domain, or a subdomain, whose DNS points to the server
- Ports 80 and 443 open

## Install

**From a release**, without the source code. Download `plenary-docker.tar.gz` from the repository's Releases page, then:

```bash
tar xzf plenary-docker.tar.gz && cd plenary
./docker/setup.sh conference.example.org
docker compose up -d
```

**From source**, if you want to change the code or there is no release yet:

```bash
git clone <repository address> plenary && cd plenary
./docker/setup.sh conference.example.org
docker compose up -d --build
```

The setup script writes `.env` with random secrets and prints a setup token. Open your domain, enter the token and create the administrator account. HTTPS certificates are created and renewed for you.

To try it on your own computer, leave the domain empty and open http://localhost.

## Settings

Edit `.env`, then run `docker compose up -d`.

| Setting | Purpose |
| :-- | :-- |
| `SITE_ADDRESS`, `SITE_URL` | The domain, and the full address used in links |
| `SETUP_TOKEN` | Needed once, to create the first administrator |
| `POSTGRES_PASSWORD` | Set on the first start. Changing it later does not change the database |
| `SECRET_KEY` | Encrypts the keys of email, payment and other providers. Keep it with your backups |
| `HTTP_PORT`, `HTTPS_PORT` | Other ports for the web server |
| `PLENARY_IMAGE` | Another image or a fixed version |

### Email, payments and other services

Set these up under **Dashboard → Integrations**: email through Gmail, Brevo, Resend, your own mail server and others, payments through Razorpay, Stripe, PhonePe, PayPal and others, SMS and WhatsApp, sign-in with Google and others, alerts, spam protection and visitor statistics. [Integrations and plugins](plugins.md) explains them, and how to add your own.

Set up email first, for every conference. Without it, people cannot reset their own passwords.

A payment is confirmed when the attendee returns to the site. To also catch people who close the page, add the webhook address that the provider's settings show. Your payment account must allow the currencies you sell in. Try a payment in the provider's test mode before you open registration.

If you prefer files, these lines in `.env` also work, for every conference: `EMAIL_FROM` with `SMTP_URL` or `RESEND_API_KEY`, `RAZORPAY_KEY_ID` with `RAZORPAY_KEY_SECRET`, and `STRIPE_SECRET_KEY`.

## Several conferences

The first conference is at `/`. Site administrators add more under **Dashboard → Conferences**, each at `/e/its-address`. A new one can start empty or as a copy of an earlier edition. People keep one account and can have a different role in each conference.

The home page can show the first conference or a list of all public ones.

## Updates

Read the [changelog](../CHANGELOG.md) and make a backup first.

```bash
docker compose exec backup sh /backup.sh
docker compose pull app && docker compose up -d       # from a release
git pull && docker compose up -d --build              # from source
```

The database is updated when the new version starts.

## Backups

The database holds everything, including uploaded papers. A backup is saved in `./backups` every day and kept for two weeks. **Copy the backups and `.env` to another machine**, because they do not help if this server is lost.

```bash
docker compose exec backup sh /backup.sh              # back up now
./docker/restore.sh backups/plenary-….dump            # replace the database with a backup
```

To move to a new server, install there with the same `.env`, copy the latest backup and restore it.

## Behind your own web server

If nginx, Traefik or another web server already uses ports 80 and 443, add this line to `.env`:

```
COMPOSE_FILE=docker-compose.yml:docker/behind-proxy.yml
```

The app then listens on `127.0.0.1:3000`, or the port in `APP_PORT`. Your web server must set `X-Real-IP` itself, because login limits depend on it. For nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 5m;
}
```

## When something goes wrong

| Problem | What to do |
| :-- | :-- |
| The site does not open | `docker compose ps`, then `docker compose logs web app` |
| No HTTPS certificate | Check that the DNS points here and that ports 80 and 443 are open |
| Locked out of the administrator account | `docker compose exec app node server.cjs admin you@example.org` prints a link to choose a new password |
| Signing in with Google or another provider fails | The redirect address at the provider must be exactly `SITE_URL` followed by `/signin/callback`, and people must open the site at that same address |
| Emails do not arrive | **Dashboard → Integrations** shows the last problem and has a test button |
| Monitoring | `/api/health` answers 200 when the app and database work |

## Privacy

Plenary sends no usage data anywhere. It contacts only the services you set up under Integrations. The privacy page in each conference is yours to write.
