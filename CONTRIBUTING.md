# Contributing

1. Fork the repository and create a branch.
2. Run `npm install` and `npm run dev`. Demo mode needs no setup. To work against a database, copy `.env.example` to `.env` and set `DATABASE_URL=pglite:./.data` and a `SETUP_TOKEN`.
3. Before you open a pull request, run `npm run lint`, `npm test` and `npm run build`.

For changes to a main flow, also run the browser tests:

```bash
npm run build
npx playwright-core install chromium
npm run test:e2e
```

Set `E2E_DATABASE_URL` to an empty Postgres database to include live mode.

## Guidelines

- Put rules and permission checks in `shared/app.ts`, with a test in `tests/app.test.ts`. The interface must never be the only check.
- Use `.js` in relative imports inside `shared/`, `server/` and `api/`. Node needs it on Vercel.
- Read and write data through `c.s`, which only reaches the current conference. `c.all` reaches the whole server and is for accounts and site administration.
- Links that leave the router (`location`, `<a href>`) need `base` from `src/lib/base.ts`.
- Keep sample people and organizations fictional.
- Check changes at phone width, in dark mode and with the keyboard.

## Releases

Maintainers update `version` in `package.json` and `CHANGELOG.md`, merge to `main`, then push a tag such as `v1.2.0`. The release workflow tests it, publishes the Docker image to the GitHub container registry and creates the release.
