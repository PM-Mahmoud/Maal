---
name: verify
description: Prove a HelloMaal change works by running the app and using the changed part, not only by running tests. Use before saying a change is done, before opening a PR, or when asked to verify, check or demo a change.
---

# Verify a change in the running app

Tests passing is the floor (`bash scripts/check.sh`). This skill is the next
step: run HelloMaal as a member would, use the part you changed, and keep the
evidence. Use test data only; never a hosted database or live keys.

## 1. Start the app

Pick the lightest option that reaches your change.

**No database (screens and client-side behaviour).** Serves the React app and
public pages against mock data:

```bash
node scripts/preview-static.js   # http://localhost:4173, PORT=… to change
```

**Full stack (routes, SQL, sessions, uploads, email).** Needs Docker:

```bash
docker compose up --build        # http://localhost:3000
```

The sample member and the caught-email inbox are listed at the top of
`docker-compose.yml`. `docker compose down -v` resets the data. Without a
local `.env`, every integration (Stripe, models, storage) is off; say so in the
report if your change needs one.

If the client changed, rebuild first so the server serves your code:
`cd client && npm run build`.

## 2. Use the changed part

- Walk the changed flow end to end, starting from where a member would start.
- Screens: check 1440px and 375px wide, in light and dark mode.
- Try one thing that should fail (wrong type, missing field, another member's
  id, a request while signed out) and confirm the refusal is the right one: a
  400, 403 or 404, never a 500 and never someone else's data.
- For money maths, compare one figure on screen against a hand calculation.

`/gstack-qa` or the browser tools can drive the pages; this skill only says how
to get HelloMaal running and what to look for.

## 3. Report with evidence

Say what you ran and what you saw: the command and its output, the request and
response, or a screenshot per width. Name anything you could not exercise and
why. Report a slow or flaky step instead of retrying it quietly.

Stop what you started: `docker compose down`, or end the preview process.
