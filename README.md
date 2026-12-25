# Plenary

An open-source website and back office for conferences: a 3D public site, call for papers, peer review, registration, check-in and certificates in one app. Deploy it to Vercel, connect a Postgres database, and run your event.

![The conference home page](docs/home.webp)
![The organizer dashboard](docs/dashboard.webp)

## What it does

**Public site**: home page with an interactive 3D scene, schedule with day and track filters, speakers, call for papers, tickets, committee, venue, news and contact. Dark mode, four colour themes, calendar downloads.

**Attendees**: accounts, registration, QR ticket, personal agenda with clash warnings, session feedback, and a certificate that anyone can verify.

**Authors**: paper submission with co-authors and PDF upload, edits until the deadline, reviews and decisions, final versions.

**Reviewers**: assigned papers, scoring form, private comments for the organizers. Review can be double-blind.

**Organizers**

- Overview with registration trends, paper status, income and activity
- Reviewer assignment by topic and workload, decisions, CSV export
- Payment confirmation, ticket limits, camera check-in
- Editing for every page, updates to groups of people, roles, search
- Export and import of all content, so next year starts from this year

## Try it

You need Node.js 20 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:5173 and sign in as an organizer, author or reviewer. With no database, Plenary runs in **demo mode**: the whole app works, with fictional data saved in your browser.

## Put your conference online

1. Fork this repository and import it in [Vercel](https://vercel.com/new). The build settings are in `vercel.json`. Without a database you get the demo.
2. In your Vercel project, open **Storage** and add a Postgres database such as Neon. This sets `DATABASE_URL`.
3. Add an environment variable `SETUP_TOKEN` with a long random value, for example from `openssl rand -hex 24`.
4. Redeploy and open your site. It asks for the setup token and creates the first organizer account.
5. Fill in **Settings** and **Website content** in the dashboard.

Tables are created automatically.

| Variable | Needed | Purpose |
| :-- | :-- | :-- |
| `DATABASE_URL` | For real use | Any Postgres connection string. `POSTGRES_URL` also works |
| `SETUP_TOKEN` | Once | Authorizes the first organizer account |
| `SITE_URL` | For email outside Vercel | Public address used in email links |
| `RESEND_API_KEY`, `EMAIL_FROM` | Optional | Sends notifications and password resets by email |

### On your own server

```bash
npm ci && npm run build
DATABASE_URL=postgres://… SETUP_TOKEN=… npm start   # port 3000, change with PORT
```

Put it behind a proxy that provides HTTPS and sets `X-Forwarded-Proto` and `X-Real-IP`, and set `TRUST_PROXY=1`.

## Make it yours

- **`conference.config.ts`** holds the default name, dates, topics, texts and theme. It also sets the title and description used in link previews.
- **`shared/seed.ts`** holds the sample content.
- **`src/index.css`** holds the colours. A theme is three variables.
- **`src/components/Scene.tsx`** is the 3D scene. After changing it, run `scripts/render-shapes.mjs` to refresh the still images.

## Good to know

- **Payments**: Plenary does not process cards. Add a payment link to a ticket (Stripe, PayPal and others) or use bank transfer, then confirm payments in the dashboard.
- **Files**: papers are PDFs up to 3 MB, stored in the database.
- **Scale**: the dashboard loads all records at once and writes run one at a time. That suits events with up to a few thousand people.
- **Email addresses** are not verified at sign-up.

## How it is built

React, TypeScript, Vite, Tailwind CSS and three.js.

```
conference.config.ts   your defaults
shared/                rules, validation and permissions (runs on the server and in the demo)
server/                Postgres, email and HTTP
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
