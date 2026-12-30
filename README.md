# Express + EJS + Postgres Starter

Minimal Node.js web app: Express server, EJS templates, PostgreSQL connection,
migration runner, Render deployment config.

## Requirements

- Node.js 20+
- PostgreSQL database

## Environment Variables

- `DATABASE_URL` — PostgreSQL connection string (required)
- `PORT` — Server port (default: 3000)

## Endpoints

- `GET /` — Landing page (renders `views/layout.ejs`)
- `GET /health` — Health check

## Layout

```
views/
  layout.ejs           top-level template (entry point)
  partials/            sections included from layout via <%- include('partials/<name>') %>
public/
  css/                 stylesheets, served at /css/<file>
lib/
  landing-context.js   builds the render context (slug, theme tokens, stylesheet links)
server.js              Express app
migrate.js             migration runner (run via `npm run migrate`)
```

## Local Development

```bash
npm install
DATABASE_URL="postgresql://..." npm run dev
```

## Local Docker (Docker Desktop on a Mac)

The quickest way to see the whole site running, with its own database, is
Docker Desktop. It needs no keys and never touches production.

1. Install and open Docker Desktop.
2. In this folder, run `docker compose up --build`. The first build takes a
   few minutes; later starts take seconds.
3. Open http://localhost:3000 and log in as the sample member
   `alex.morgan@example.com` with the password `HelloMaal-demo-1`.
4. Emails the app sends (sign-up codes, password resets) appear at
   http://localhost:8025 instead of reaching a real inbox.

The container runs the same `npm run migrate` and client build as Render,
then seeds the sample member Alex Morgan. Stop with `Ctrl+C`, or
`docker compose down`. To start again from an empty database, run
`docker compose down -v`. Postgres is also reachable from the Mac on port
5433 (user, password and database all `hellomaal`).

Optional extras such as Stripe test keys go in a local `.env` file; copy
`.env.example` to start. Bank feeds and HelloMaal AI stay off unless you add
development keys.

## Deployment

Render today, moving to DigitalOcean (`.do/app.yaml`,
`docs/migration-digitalocean.md`). `npm run migrate` runs migrations on deploy.
`npm run build` does nothing on purpose: DigitalOcean calls it on every build,
where there is no database, and the client bundle is committed.
