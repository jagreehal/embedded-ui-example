/** The demo on Vercel: one deployment, two sites. The pretend agency answers at AGENCY_URL, the embed service everywhere else. */
import { Hono } from 'hono';
import { z } from 'zod';
import { readConfig } from './config.ts';
import { createHost } from './host/host.ts';
import { createService } from './service.ts';

const config = readConfig(process.env);
const { AGENCY_URL, AGENCY_API_KEY } = z.object({ AGENCY_URL: z.url(), AGENCY_API_KEY: z.string().min(1) }).parse(process.env);

const service = createService(config);
const agency = createHost({ apiKey: AGENCY_API_KEY, embedUrl: config.PUBLIC_URL, hostUrl: AGENCY_URL });

const app = new Hono();

app.all('*', async (c) => (new URL(c.req.url).host === new URL(AGENCY_URL).host ? agency : service).fetch(c.req.raw));

export default app;
