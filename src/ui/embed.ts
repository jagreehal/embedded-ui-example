import { hc } from 'hono/client';
import type { App } from '../server/app.ts';

type EmbedEvent = { readonly type: 'traveller.saved' | 'accreditation.submitted' | 'session.expired' } | { readonly type: 'resize'; readonly height: number };

const readMeta = (name: string): string => document.querySelector<HTMLMetaElement>(`meta[name="embed-${name}"]`)?.content ?? '';

export const view = readMeta('view');

const hostOrigin = readMeta('origin');

// The token lives in this page only: no cookie for a browser to block, and a reload needs a new link.
export const api = hc<App>('/', { headers: { authorization: `Bearer ${readMeta('token')}` } }).v1.embed;

/** Tells the agency's page what happened, and never what was typed. */
export const notifyHost = (event: EmbedEvent): void => {
  window.parent.postMessage(event, hostOrigin);
};
