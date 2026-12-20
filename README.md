# Embedded UI example

A service that gives travel agencies secure forms to put in their own websites: one for a traveller's passport details, one for the agency's accreditation. The domain is made up; the pattern suits any form that collects sensitive details on someone else's site. No JavaScript runs in the browser, on the agency's page or in the form. Hono, [awaitly](https://github.com/jagreehal/awaitly), and Postgres through Drizzle.

Try it at [acme-embedded-ui-example.vercel.app](https://acme-embedded-ui-example.vercel.app), with made-up details.

## Run it

```sh
pnpm install
pnpm dev
```

Open http://127.0.0.1:4200, a pretend agency's website (Acme). Its forms come from the embed service on http://localhost:4100, which a browser treats as another site.

There is no database to install: the demo runs Postgres inside its own process ([PGlite](https://pglite.dev)) and keeps it, with its secrets, in `data/`. Delete that folder to start again, and once if it was made by a version that used SQLite. After changing `src/server/tables.ts`, run `pnpm db:generate` and commit the migration.

## How it works

1. Acme's **server** asks for a link with its API key: `POST /v1/embed-links`, naming the site that will show the form and what the form may do (`{ view: 'traveller', travellerId }` or `{ view: 'accreditation' }`).
2. The service returns a one-time URL, good for 2 minutes.
3. Acme's page shows it in an iframe.
4. The service swaps the link for a 15-minute session and puts its token in a hidden field of the form.
5. The person sends the form. The service finds the session by its token, saves to the record that session was made for, and ends the session.
6. Acme's server asks `GET /v1/travellers/:travellerId` for what was saved.

```html
<iframe src="{{ the one-time URL }}" title="Passport details" sandbox="allow-forms"></iframe>
```

Give the iframe a height: without JavaScript it can't fit itself to the form. A link works once, so make a new one each time the page is shown. The demo's 44rem fits the forms with every message showing.

Two minutes before the session runs out, the form offers more time. Taking it, or sending a form that needs correcting, gives a full 15 minutes again, up to an hour in all. What was typed stays, except the passport number. If time does run out, the form is replaced by a message, and reloading Acme's page opens a new one. The page's clock is only a help, run by its stylesheet: the server refuses a late form whatever the page shows.

## Add an agency and its sites

A form can be shown on any site, once the site is registered:

```sh
pnpm agency globex https://www.globex.example https://forms.globex.co.uk
```

A new agency's admin key is printed, once. Run it again to replace the list of sites. Each subdomain and port counts as a site of its own; wildcards are refused, and so is plain HTTP except on this machine. The command works on the database at `DATABASE_URL`. Without one it uses the demo's, which can be open in one process only, so stop `pnpm dev` first.

It works the same on every site because it needs nothing from the browser that a site can affect: no cookies, no storage, no script. If the agency's page has a Content Security Policy, its `frame-src` must allow this service.

## API keys

Every key belongs to one agency and holds only the permissions it was given:

| Permission | Allows |
| --- | --- |
| `traveller.read` | `GET /v1/travellers/:travellerId` |
| `traveller.write` | making links to the passport details form |
| `accreditation.write` | making links to the accreditation form |
| `api-keys.write` | making and revoking this agency's keys |

`pnpm dev` prints an admin key for Acme. To make a read-only key from it:

```sh
curl -X POST http://localhost:4100/v1/api-keys \
  -H "Authorization: Bearer $ADMIN_KEY" -H 'Content-Type: application/json' \
  -d '{ "name": "Reporting", "permissions": ["traveller.read"] }'
```

The key is shown once. `DELETE /v1/api-keys/:id` revokes it and ends any session it started, but not other keys made from it.

The agency must still check who its visitor is before asking for a link. Acme here has no login, so it opens any traveller for anyone.

## The API

[`openapi.json`](openapi.json) describes the endpoints agencies call; the running service has it at `/v1/openapi.json`, with a [Scalar](https://scalar.com) page for browsing and trying it at http://localhost:4100/docs. It is generated from the routes, and a test fails when the two differ. After a change you mean, run `pnpm test -u` and review the diff. The addresses the iframe uses are private and can change at any time.

## Errors

Every failure of the API, from a bad field to a crash, has one shape: RFC 9457 Problem Details, sent as `application/problem+json`.

```json
{
  "title": "Forbidden",
  "status": 403,
  "detail": "The API key does not have the permission this needs.",
  "code": "MISSING_PERMISSION",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

Branch on `code`; `detail` is for people and may change. `VALIDATION_FAILED` adds `details.issues`, each with a `path` and a `message`. The `requestId` is also in the `X-Request-Id` header and the service's log. `src/server/problems.ts` lists every code.

## What keeps it safe

| Risk | Protection |
| --- | --- |
| Someone edits another traveller | The agency and traveller come from the session. A request that names one is refused |
| An API key leaks | It reaches one agency's data and only what it was allowed, can't make a stronger key, and can be revoked |
| A link is reused or leaked | It works once and expires. Only hashes of tokens are stored |
| Another site shows the form | `frame-ancestors` names the one site the link was made for |
| Injected scripts | The page may run no script at all, and its form can only be sent to the service |
| Someone gets hold of a form's token | It is in the page and the request body, never in a URL or a log. It can do one thing, save that one form, and stops working once that is done, after 15 minutes, or an hour after the form was opened if it was renewed. Until then it works for whoever holds it |
| Another site sends the form for someone | It would need the token. No cookie is sent for it to rely on |
| Third-party cookies are blocked | There are none. The cost: reloading the iframe alone needs a new link |
| The database leaks | Passport and manager details are encrypted (AES-256-GCM), each tied to its own record; keys and tokens are hashes. Travellers' names and the last 4 characters of their passport numbers are readable |
| Nobody knows who changed a passport | Every save, and every key made or revoked, is logged with the agency, the key and the record, never the details |
| Someone probes the API | Every 401 and 403 is logged with its request ID, never the credential |
| Passport details leak | Only the last 4 characters of a saved number are sent back. A number that has to be corrected is typed again |

## Where things are

- `src/server`: the service. `public-api.ts` has the routes agencies call, `app.ts` the two the iframe uses, `pages.ts` the forms, and `problems.ts` every error and its status.
- `src/host`: the pretend agency.

## Check it

`pnpm verify` runs the type check, lint, server tests and browser tests. Rules and their enforcement are tested through HTTP in `src/server/app.test.ts`; `e2e` covers what needs a real browser, in Chromium, Firefox and WebKit, on several domains, with JavaScript turned off. Install the browsers once with `pnpm exec playwright install`.

## Run it for real

`pnpm dev` is the demo. `pnpm start` runs the service alone, and won't start without these. Run `pnpm migrate` before each new version, to bring the tables up to date.

| Setting | Value |
| --- | --- |
| `PUBLIC_URL` | The `https` address browsers reach it at |
| `ENCRYPTION_KEY` | From a secret manager. Make one with `openssl rand -base64 32 \| tr '+/' '-_' \| tr -d '='`. Lose it and the encrypted details are lost |
| `DATABASE_URL` | A Postgres address |
| `HOST`, `PORT` | Optional: `127.0.0.1` and `8080` |

It speaks plain HTTP, so put a proxy in front that:

- adds HTTPS;
- limits how many requests an address may make: the service has no limit of its own;
- keeps the paths under `/embed/` out of its access log, since a link works until it is opened.

Send the log, one JSON object a line, somewhere it can't be altered. Run as many copies as you like; back up the database. There is no way yet to change the encryption key, and nothing tells the agency when passport details change.

## On Vercel

A push to `main` deploys the demo; other branches are not deployed, since they would share its database. The build runs `pnpm migrate`, then one deployment answers at two addresses, which browsers treat as separate sites: the service and the pretend agency. `src/index.ts` tells them apart.

It needs the settings above except `HOST` and `PORT`, plus `AGENCY_URL` and `AGENCY_API_KEY` for the pretend agency, whose site must be registered. To register another site from your machine:

```sh
vercel env run -e production -- pnpm agency globex https://www.globex.example
```

Vercel adds HTTPS. Its request logs include the one-time links, which are dead once opened, and it has no rate limit until you add one in its firewall.

## Licence

[MIT](LICENSE)
