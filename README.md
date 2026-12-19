# Embedded UI example

A service that gives travel agencies secure forms to put in their own websites: one for a traveller's passport details, one for the agency's accreditation. The domain is made up; the pattern suits any form that collects sensitive details on someone else's site. Hono, React, Vite, [awaitly](https://github.com/jagreehal/awaitly), and SQLite through Drizzle.

## Run it

```sh
pnpm install
pnpm dev
```

Open http://127.0.0.1:4200, a pretend agency's website (Acme). Its forms come from the embed service on http://localhost:4100, which a browser treats as another site.

The database and its secrets are kept in `data/`. Delete that folder to start again. After changing `src/server/tables.ts`, run `pnpm db:generate` and commit the migration; it is applied at the next start.

## How it works

1. Acme's **server** asks for a link with its API key: `POST /v1/embed-links`, naming the site that will show the form and what the form may do (`{ view: 'traveller', travellerId }` or `{ view: 'accreditation' }`).
2. The service returns a one-time URL, good for 2 minutes.
3. Acme's page loads it in an iframe with `embed.js`.
4. The service swaps the link for a 15-minute session and puts its token in the page. The form sends that token with each API call.
5. The form tells Acme's page `traveller.saved`, `accreditation.submitted` or `session.expired`. These are hints: Acme's server asks `GET /v1/travellers/:travellerId` for what was saved.
6. On `session.expired`, Acme's page asks its own server for a new link and mounts the form again. What was typed is lost. A session is never extended, so the agency's server can check its visitor again each time.

```html
<div id="embed"></div>
<script src="http://localhost:4100/embed.js"></script>
<script>
  EmbeddedUI.mount(document.querySelector('#embed'), { url, title: 'Passport details', onEvent: console.log });
</script>
```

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

[`openapi.json`](openapi.json) describes the endpoints agencies call; the running service has it at `/v1/openapi.json`, with a [Scalar](https://scalar.com) page for browsing and trying it at http://localhost:4100/docs. It is generated from the routes, and a test fails when the two differ. After a change you mean, run `pnpm test -u` and review the diff. The endpoints the forms call are private and can change at any time.

## Errors

Every failure, from a bad field to a crash, has one shape: RFC 9457 Problem Details, sent as `application/problem+json`.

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
| Injected scripts | The page may only run and call its own origin |
| Third-party cookies are blocked | There are none. The cost: reloading the iframe needs a new link, which the agency's page asks its own server for |
| The database leaks | Passport and manager details are encrypted (AES-256-GCM); keys and tokens are hashes. Travellers' names and the last 4 characters of their passport numbers are readable |
| Someone probes the API | Every 401 and 403 is logged with its request ID, never the credential |
| Passport details leak | Only the last 4 characters are ever sent back, and errors never repeat what was typed |

## Where things are

- `src/server`: the service. `public-api.ts` has the routes agencies call, `app.ts` the ones the forms call, and `problems.ts` every error and its status.
- `src/ui`: the forms. `public/embed.js` is the script agencies add.
- `src/host`: the pretend agency.

## Check it

`pnpm verify` runs the type check, lint, server tests and browser tests. Rules and their enforcement are tested through HTTP in `src/server/app.test.ts`; `e2e` covers what needs a real browser.

## Before real use

This is an example. The encryption key sits in `data/` beside the database, which protects nothing if both are taken: use a secret manager. It has no rate limiting, audit log, webhooks, document upload or accreditation provider. A change of passport details should also alert the agency.

## Licence

[MIT](LICENSE)
