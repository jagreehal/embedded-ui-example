/** The pages inside the iframe. Plain HTML forms: they run no script, and the session's token travels in the form. */
import { html } from 'hono/html';
import type { Issue } from './problems.ts';
import type { Scope } from './schemas.ts';
import type { Lifetime } from './sessions.ts';
import type { TravellerSummary } from './travellers.ts';

type View = Scope['view'];

type Field = {
  readonly name: string;
  readonly label: string;
  readonly type?: 'text' | 'date' | 'email';
  readonly autoComplete?: string;
  /** Never put back in the page, so a correction means typing it again. */
  readonly secret?: true;
};

type Form = { readonly submitLabel: string; readonly fields: ReadonlyArray<Field> };

const FORMS: Record<View, Form> = {
  traveller: {
    submitLabel: 'Save passport details',
    fields: [
      { name: 'fullName', label: 'Full name', autoComplete: 'name' },
      { name: 'passportNumber', label: 'Passport number', secret: true },
      { name: 'expiryDate', label: 'Expiry date', type: 'date' },
    ],
  },
  accreditation: {
    submitLabel: 'Submit for review',
    fields: [
      { name: 'agencyName', label: 'Agency name', autoComplete: 'organization' },
      { name: 'licenceNumber', label: 'Licence number' },
      { name: 'managerName', label: 'Manager name' },
      { name: 'managerEmail', label: 'Manager email', type: 'email' },
    ],
  },
};

type Html = ReturnType<typeof html>;

const page = (body: Html, { title = 'Your details', head = html`` }: { readonly title?: string; readonly head?: Html } = {}): Html => html`<!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>${title}</title>
      <link rel="stylesheet" href="/embed.css" />
      ${head}
    </head>
    <body>
      ${body}
    </body>
  </html>`;

const renderField = ({ name, label, type = 'text', autoComplete = 'off', secret }: Field, value: string, error: string | undefined): Html => html`
  <div class="field">
    <label for="${name}">${label}</label>
    <input
      id="${name}"
      name="${name}"
      type="${type}"
      autocomplete="${autoComplete}"
      maxlength="200"
      ${secret === true ? html`spellcheck="false" autocapitalize="characters"` : ''}
      value="${secret === true ? '' : value}"
      aria-invalid="${error === undefined ? 'false' : 'true'}"
      aria-describedby="${name}-error"
    />
    <p id="${name}-error" class="error">${error ?? ''}</p>
  </div>
`;

type FormPage = {
  readonly view: View;
  readonly token: string;
  readonly lifetime: Lifetime;
  /** Allows the one inline style, which times the warning. */
  readonly nonce: string;
  readonly onFile?: TravellerSummary | undefined;
  /** What was sent, when the form comes back. */
  readonly sent?: Readonly<Record<string, string>>;
  readonly issues?: ReadonlyArray<Issue>;
  readonly renewed?: boolean;
};

const renderIssues = (fields: ReadonlyArray<Field>, issues: ReadonlyArray<Issue>): Html => html`
  <div role="alert">
    <p>Nothing was saved. Check these and send the form again:</p>
    <ul>
      ${fields.map(({ name, label }) => {
        const issue = issues.find(({ path }) => path === name);

        return issue === undefined ? '' : html`<li><a href="#${name}">${label}: ${issue.message}</a></li>`;
      })}
    </ul>
  </div>
`;

const retype = (fields: ReadonlyArray<Field>): string =>
  fields.flatMap(({ label, secret }) => (secret === true ? [` You will need to type the ${label.toLowerCase()} again.`] : [])).join('');

const minutes = (count: number): string => (count === 1 ? '1 minute' : `${count} minutes`);

/**
 * The stylesheet shows the warning and then the ended message by the clock, without a script.
 * That is for the person only: the server refuses a late form whatever the page shows.
 */
export const formPage = ({ view, token, lifetime, nonce, onFile, sent = {}, issues = [], renewed = false }: FormPage): Html => {
  const { submitLabel, fields } = FORMS[view];
  const secondsLeft = Math.max(0, Math.floor((lifetime.expiresAt - Date.now()) / 1000));

  // The server is the only validator, so its messages are the ones shown.
  return page(
    html`
      <main class="open">
        ${renewed ? html`<p role="status">You have more time.${retype(fields)}</p>` : ''}
        ${issues.length === 0 ? '' : renderIssues(fields, issues)}
        <p>You have ${minutes(Math.ceil(secondsLeft / 60))} to finish. A message appears 2 minutes before the end.</p>
        ${onFile === undefined ? '' : html`<p>On file: ${onFile.fullName}, passport ending ${onFile.passportNumberEnding}.</p>`}
        <form method="post" action="/embed" novalidate>
          <input type="hidden" name="token" value="${token}" autocomplete="off" />
          ${fields.map((field) => renderField(field, sent[field.name] ?? '', issues.find(({ path }) => path === field.name)?.message))}
          <button type="submit">${submitLabel}</button>
          <div class="ending" role="status">
            <p>Less than 2 minutes left. ${lifetime.renewable ? `Send the form now, or ask for more time.${retype(fields)}` : 'Send the form now: the time can’t be extended again.'}</p>
            ${lifetime.renewable ? html`<button type="submit" formaction="/embed/renew" class="secondary">Give me more time</button>` : ''}
          </div>
        </form>
      </main>
      <p class="ended" role="alert">Your time ran out and nothing was saved. Reload the page you came from to start again.</p>
    `,
    {
      title: issues.length === 0 ? 'Your details' : 'Error: Your details',
      head: html`<style nonce="${nonce}">:root { --time-left: ${secondsLeft}s; }</style>`,
    },
  );
};

const DONE: Record<View, string> = {
  traveller: 'Your passport details are saved.',
  accreditation: 'Your agency details are being reviewed.',
};

export const donePage = (view: View): Html => page(html`<p role="status">${DONE[view]}</p>`);

/** For a second click, or Back and then send: the first save stands, and this form's answers were not used. */
export const alreadySavedPage = (): Html => page(html`<p role="status">Your details were already saved. To change them, reload the page you came from.</p>`);

const FAILURES = {
  LINK_EXPIRED: 'This link has expired. Please reopen the form from the site you came from.',
  SESSION_EXPIRED: 'Your time ran out and nothing was saved. Reload the page you came from to start again.',
  PAYLOAD_TOO_LARGE: 'That was too much text, and nothing was saved. Reload the page you came from to start again.',
  INTERNAL_ERROR: 'Something went wrong and nothing was saved. Reload the page you came from to try again.',
};

export const failurePage = (reason: keyof typeof FAILURES): Html => page(html`<p role="alert">${FAILURES[reason]}</p>`);
