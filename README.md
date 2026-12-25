# Plenary

An open-source conference management system: a 3D public site, call for papers, peer review, registration and payments, check-in and certificates in one app. Run it on your own server with Docker, for a national or international conference in India or any other country.

![The conference home page](docs/home.webp)
![The organizer dashboard](docs/dashboard.webp)

## What it does

**Public site**: home page with an interactive 3D scene, schedule with day and track filters, speakers, call for papers, accepted papers, tickets, committee, venue, places to stay, news, contact and your own pages. Dark mode, four colour themes, calendar downloads.

**Everyone with an account**: registration, QR ticket, personal agenda, questions to speakers with voting, session feedback, invoice, invitation letter for visas, certificates that anyone can verify, and a download of their own data.

**Papers**: submission with co-authors and PDF upload, double-blind review, scoring, decisions, final versions and a public list.

**Money**

- Tickets in different currencies, for example INR for Indian delegates and USD for foreign ones
- Early-bird dates, ticket limits and discount codes
- UPI QR code with the amount filled in, bank transfer, Razorpay and Stripe
- Tax invoices with numbers, your own tax lines (CGST and SGST, VAT, or none) and buyer tax IDs
- Reports by currency, ticket and country, refund records and CSV files

**On the day**: badge printing, check-in by camera or name, live counts.

### Roles

| Role | Can |
| :-- | :-- |
| Member | Register, submit papers, plan an agenda |
| Reviewer | Review assigned papers |
| Volunteer | Check people in |
| Editor | Edit the website and answer messages |
| Finance | Handle registrations, tickets, payments, invoices, discounts and badges |
| Programme chair | Assign reviewers and decide on papers |
| Administrator | Everything, including roles, settings, backups of content and the activity log |

The server checks permissions on every request.

## Try it

You need Node.js 20 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:5173 and sign in with any of the seven demo roles. With no database, Plenary runs in **demo mode**: the whole app works, with fictional data saved in your browser.

## Run it on your own server

You need a Linux server with [Docker](https://docs.docker.com/engine/install/) and a domain whose DNS points to it. Ports 80 and 443 must be open.

```bash
git clone <this repository> plenary && cd plenary
./docker/setup.sh conference.example.org   # writes .env and prints your setup token
docker compose up -d --build
```

Open your domain and enter the setup token to create the administrator account. HTTPS certificates are created and renewed for you. To try it on your own computer, leave the domain empty and open http://localhost.

Four containers run: the web server (Caddy), the app, Postgres, and a daily backup.

| Task | Command |
| :-- | :-- |
| Update | `git pull && docker compose up -d --build` |
| See the logs | `docker compose logs -f app` |
| Back up now | `docker compose exec backup sh /backup.sh` |
| Restore | `./docker/restore.sh backups/plenary-….dump` |

Backups are kept in `./backups` for two weeks. Copy them to another machine as well, because they do not help if this server is lost.

### Email and payments

Edit `.env`, then run `docker compose up -d`.

| Setting | Purpose |
| :-- | :-- |
| `SMTP_URL`, `EMAIL_FROM` | Email through any mail server. `RESEND_API_KEY` is an alternative to `SMTP_URL` |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay: UPI, cards, net banking |
| `STRIPE_SECRET_KEY` | Stripe: cards in many currencies |

Payments are confirmed when the attendee returns to the site. To also catch people who close the page, add a webhook at the provider: `https://your-domain/api/webhooks/razorpay` for `payment_link.paid`, or `https://your-domain/api/webhooks/stripe` for `checkout.session.completed`. Your payment account must allow the currencies you sell in. Try a payment in the provider's test mode before you open registration.

### More than one conference

One installation runs one conference. For another, clone into a new folder and give it its own `.env`. Two installations on one server need different `COMPOSE_PROJECT_NAME`, `HTTP_PORT` and `HTTPS_PORT` values and a shared proxy in front. To start next year's edition, export the content under **Settings → Backup** and import it into the new site.

## Or use Vercel

Import the repository in [Vercel](https://vercel.com/new), add a Postgres database under **Storage**, set `SETUP_TOKEN` to a long random value and redeploy. The email and payment settings above work there too. Without a database the site runs as a demo.

## Make it yours

- **`conference.config.ts`** holds the default name, dates, topics, texts and theme. It also sets the title and description used in link previews.
- **`shared/seed.ts`** holds the sample content.
- **`src/index.css`** holds the colours. A theme is three variables.
- **`src/components/Scene.tsx`** is the 3D scene. After changing it, run `scripts/render-shapes.mjs` to refresh the still images.

## Good to know

- **Tax**: Plenary calculates the tax lines you enter. It does not decide which taxes apply, file returns or register e-invoices. Ask your accountant.
- **Refunds**: make them at your bank or payment provider, then record them in the dashboard.
- **Language**: the interface is in English.
- **Files**: papers are PDFs up to 3 MB, stored in the database.
- **Scale**: the dashboard loads all records at once and writes run one at a time. That suits events with up to a few thousand people.
- **Email addresses** are not verified at sign-up.

## How it is built

React, TypeScript, Vite, Tailwind CSS and three.js.

```
conference.config.ts   your defaults
shared/                rules, validation and permissions (runs on the server and in the demo)
server/                Postgres, email, payments and HTTP
docker/                setup, web server and backups
api/                   the Vercel function
src/                   the website and dashboard
tests/                 API and browser tests
```

`shared/app.ts` contains every API route. The server runs it on Postgres, and demo mode runs the same code in the browser.

| Command | What it does |
| :-- | :-- |
| `npm run dev` | Development server with the API |
| `npm test` | API tests on an in-memory store and embedded Postgres |
| `npm run test:e2e` | Browser tests on the production build |
| `npm run lint`, `npm run build` | Checks and production build |

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) for vulnerabilities.

## License

[MIT](LICENSE). The files `public/conference-template.docx` and `public/conference-latex-template.zip` are third-party IEEE templates under their own terms. Replace them if your proceedings use another format.
