import { STATUS_CODES } from 'node:http';
import type { Context } from 'hono';
import type { z } from 'zod';

/** Every way a request can fail: its status, and the sentence a person reads. Clients branch on the code. */
const PROBLEMS = {
  MALFORMED_JSON: { status: 400, detail: 'The body is not valid JSON.' },
  VALIDATION_FAILED: { status: 400, detail: 'The request is not valid. See details.issues.' },
  UNKNOWN_API_KEY: { status: 401, detail: 'Send a valid API key as a Bearer token.' },
  SESSION_EXPIRED: { status: 401, detail: 'The session has ended. Open a new link.' },
  ORIGIN_NOT_ALLOWED: { status: 403, detail: "The origin is not one of this agency's registered sites. Send it as the browser has it, like https://www.acme.example, with no path." },
  MISSING_PERMISSION: { status: 403, detail: 'The API key does not have the permission this needs.' },
  PERMISSION_NOT_HELD: { status: 403, detail: 'An API key can only pass on permissions it holds.' },
  NOT_FOUND: { status: 404, detail: 'There is nothing at this address.' },
  TRAVELLER_NOT_FOUND: { status: 404, detail: 'No such traveller.' },
  API_KEY_NOT_FOUND: { status: 404, detail: 'No such API key.' },
  PAYLOAD_TOO_LARGE: { status: 413, detail: 'The body is over 16 KB.' },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, detail: 'Send the body as application/json.' },
  INTERNAL_ERROR: { status: 500, detail: 'Something went wrong. Quote the requestId to support.' },
} as const;

type Problems = typeof PROBLEMS;

export type ProblemCode = keyof Problems;

/** Where a request failed validation. Names the field, never the value: it may be a passport number. */
export type Issue = { readonly path: string; readonly message: string };

export const describeIssues = ({ issues }: z.ZodError): ReadonlyArray<Issue> => issues.map(({ path, message }) => ({ path: path.join('.'), message }));

const headers = { 'Content-Type': 'application/problem+json' };

// oxlint-disable-next-line typescript/explicit-module-boundary-types -- the API's routes check their answers against this type
export const sendProblem = <Code extends ProblemCode>(c: Context, code: Code) => {
  const { detail } = PROBLEMS[code];
  const status: Problems[Code]['status'] = PROBLEMS[code].status;

  return c.json({ title: STATUS_CODES[status] ?? 'Error', status, detail, code, requestId: c.get('requestId') }, status, headers);
};

// oxlint-disable-next-line typescript/explicit-module-boundary-types -- the API's routes check their answers against this type
export const sendValidationProblem = (c: Context, error: z.ZodError) => {
  const { status, detail } = PROBLEMS.VALIDATION_FAILED;

  return c.json(
    { title: 'Bad Request', status, detail, code: 'VALIDATION_FAILED' as const, requestId: c.get('requestId'), details: { issues: describeIssues(error) } },
    status,
    headers,
  );
};

/** The error's class and where it was thrown. Not its message, since a database error quotes the row. */
type LoggedError = { readonly name: string; readonly stack: ReadonlyArray<string> };

export type LogEntry = {
  readonly event: 'security.denied' | 'request.failed';
  readonly code: ProblemCode;
  readonly requestId: string;
  readonly method: string;
  readonly path: string;
  readonly error?: LoggedError;
};

/** Who changed what, by reference: never the details themselves. */
export type AuditEntry = {
  readonly event: 'audit';
  readonly action: 'traveller.saved' | 'accreditation.submitted' | 'api-key.created' | 'api-key.revoked';
  readonly requestId: string;
  readonly agencyId: string;
  /** The key that did it, or that opened the form. */
  readonly apiKeyId: string;
  readonly target: string;
};

const REFUSALS = new Set<number>([401, 403]);

export type Log = (entry: LogEntry | AuditEntry) => void;

export const describeRequest = (c: Context): Pick<LogEntry, 'requestId' | 'method' | 'path'> => ({
  requestId: c.get('requestId'),
  method: c.req.method,
  // A link's token is a secret until it is used.
  path: c.req.path.startsWith('/embed/') ? '/embed/:token' : c.req.path,
});

export const describeError = ({ name, stack = '' }: Error): LoggedError => ({
  name,
  stack: stack.split('\n').filter((line) => line.startsWith('    at ')),
});

/** Every expected failure goes through this, so every refusal leaves a record. */
// oxlint-disable-next-line typescript/explicit-module-boundary-types -- the API's routes check their answers against this type
export const createFail =
  (log: Log) =>
  <Code extends ProblemCode>(c: Context, { type }: { readonly type: Code }) => {
    const response = sendProblem(c, type);

    if (REFUSALS.has(response.status)) {
      log({ event: 'security.denied', code: type, ...describeRequest(c) });
    }

    return response;
  };
