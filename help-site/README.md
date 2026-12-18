# help.hellomaal.com: the HelloMaal Help Centre

A static help centre (HEL-214). No login, no database, no help desk tool and no
dependencies. Plain HTML built from the Markdown files in `articles/`, served
free by Cloudflare Pages.

## Edit an article

Each file in `articles/` is one page. The top block sets the title, the one-line
summary shown on the home page, the collection it sits under (`start`, `score`,
`billing`, `data`, `account`), its order in that collection and extra search
words. The body supports `##` headings, paragraphs, `-` and `1.` lists,
`**bold**`, `[links](/other-article/)` and `> ` callouts.

Placeholders: `{{SITE}}` (public website), `{{CONTACT}}` (contact form),
`{{LOGIN}}` (log in page), `{{APP}}` (signed-in app). Every page gets the
mandatory disclaimer, and every article ends with "Still stuck? Contact us".

## Build and preview

```sh
node help-site/build.js              # writes help-site/dist/
cd help-site/dist && python3 -m http.server 8787
node --test test/help-site.test.js   # disclaimer, contact link, links, prices, CSP
```

## Cloudflare Pages settings (one-off, done in the dashboard)

| Setting | Value |
|---|---|
| Project | Connect to Git: `PM-Mahmoud/maal`, production branch `main` |
| Framework preset | None |
| Root directory | `help-site` |
| Build command | `node build.js` |
| Build output directory | `dist` |
| Build watch paths (include) | `help-site/*`, `public/fonts/*`, `public/images/favicon-32.png`, `public/images/apple-touch-icon.png` |
| Custom domain | `help.hellomaal.com` |

Environment variables (optional, Production): `HELP_APP_URL` and
`HELP_LOGIN_URL` once the app moves to app.hellomaal.com; `HELP_SITE_URL` and
`HELP_CONTACT_URL` default to `https://www.hellomaal.com` and its `/contact`.

Security headers come from `assets/_headers` (strict CSP, HSTS, no framing);
`*.pages.dev` preview builds are sent with `noindex`.
