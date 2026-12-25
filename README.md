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
- UPI QR code with the amount filled in and bank transfer, or Razorpay, Stripe, PhonePe, Cashfree, PayPal, Mollie and Paystack
- Tax invoices with numbers, your own tax lines (CGST and SGST, VAT, or none) and buyer tax IDs
- Reports by currency, ticket and country, refund records and CSV files

**Your own services**

- Email through Gmail, Brevo, Resend, Amazon SES, your own mail server and others, with a second provider as a backup
- SMS and WhatsApp for people who ask for them, through Meta, Twilio, Gupshup, MSG91, Vonage or Plivo
- Sign-in with Google, Microsoft, ORCID, GitHub or your institution, next to email and password
- Alerts in Slack, Discord, Google Chat or Telegram, and webhooks for your own systems
- [Plugins](docs/plugins.md) for any other service, as a single file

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
| Administrator | Everything in one conference, including roles and settings |
| Site administrator | Every conference on the server |

The server checks permissions on every request.

## Try it

You need Node.js 20 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:5173 and sign in with any of the seven demo roles. With no database, Plenary runs in **demo mode**: the whole app works, with fictional data saved in your browser.

## Run it on your own server

You need a Linux server with Docker and a domain that points to it.

```bash
git clone <this repository> plenary && cd plenary
./docker/setup.sh conference.example.org   # writes .env and prints your setup token
docker compose up -d --build
```

Open your domain and enter the setup token. HTTPS, the database and daily backups are included. Releases also come with a ready-made image, so you do not have to build it.

**[Self-hosting guide](docs/self-hosting.md)**: releases, email, payments, updates, backups, your own web server, and what to do when you are locked out.

### Several conferences on one server

An institution can run all its conferences on one installation. Each has its own address, website, team, papers, tickets, invoices and colours. People keep one account and can have a different role in each. Start next year's edition as a copy of this year's.

## Or use Vercel

Import the repository in [Vercel](https://vercel.com/new), add a Postgres database under **Storage**, set `SETUP_TOKEN` to a long random value and redeploy. The email and payment settings work there too. Without a database the site runs as a demo.

## The project website

`landing/` is the marketing page for Plenary. It is a separate, static site, and the live demo is part of it at `/demo`. To host it on Vercel:

1. Import this repository as a new project.
2. Set **Root Directory** to `landing`. Keep the option to include files outside that directory turned on.
3. Deploy. It needs no database and no other settings.

The repository address is in `landing/src/site.ts`. After visible changes to the product, run `npm run build:landing && node scripts/landing-shots.mjs` to take new pictures.

## Make it yours

- **The dashboard** has the name, dates, texts, tickets, taxes and theme of each conference. You do not need to edit code.
- **`conference.config.ts`** and **`shared/seed.ts`** hold the sample conference used by the demo.
- **`src/index.css`** holds the colours. A theme is three variables.
- **`src/components/Scene.tsx`** is the 3D scene. After changing it, run `scripts/render-shapes.mjs` to refresh the still images.

## Good to know

- **Tax**: Plenary calculates the tax lines you enter. It does not decide which taxes apply, file returns or register e-invoices. Ask your accountant.
- **Refunds**: make them at your bank or payment provider, then record them in the dashboard.
- **Language**: the interface is in English.
- **Files**: papers are PDFs up to 3 MB, stored in the database.
- **Scale**: the dashboard loads all records at once and writes run one at a time. That suits conferences with up to a few thousand people.
- **Email addresses** are not verified at sign-up.

## How it is built

React, TypeScript, Vite, Tailwind CSS and three.js.

```
conference.config.ts   the sample conference
shared/                rules, validation and permissions (runs on the server and in the demo)
server/                Postgres, email, payments and HTTP
docker/                setup, web server and backups
api/                   the Vercel function
src/                   the website and dashboard
landing/               the website about Plenary itself, with the demo
tests/                 API and browser tests
```

`shared/app.ts` contains every API route. The server runs it on Postgres, and demo mode runs the same code in the browser.

| Command | What it does |
| :-- | :-- |
| `npm run dev` | Development server with the API |
| `npm test` | API tests on an in-memory store and embedded Postgres |
| `npm run test:e2e` | Browser tests on the production build |
| `npm run dev:landing`, `npm run build:landing` | The project website |
| `npm run lint`, `npm run build` | Checks and production build |

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md), the [code of conduct](CODE_OF_CONDUCT.md), and [SECURITY.md](SECURITY.md) for vulnerabilities.

## License

[MIT](LICENSE). The files `public/conference-template.docx` and `public/conference-latex-template.zip` are third-party IEEE templates under their own terms. Replace them if your proceedings use another format.
