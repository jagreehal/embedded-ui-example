/** Runs the embed service and, on another site, a pretend agency that embeds it. */
import { readFile } from 'node:fs/promises';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createHost } from './host/host.ts';
import { openLocalData } from './local-data.ts';
import { createApp } from './server/app.ts';
import { createVault } from './server/secrets.ts';

const embedPort = Number(process.env['EMBED_PORT'] ?? 4100);
const hostPort = Number(process.env['HOST_PORT'] ?? 4200);
const embedUrl = `http://localhost:${embedPort}`;
const hostUrl = `http://127.0.0.1:${hostPort}`;

const { db, secrets } = openLocalData(process.env['DATA_DIR'] ?? 'data', hostUrl);

const app = createApp({
  db,
  vault: createVault(secrets.encryptionKey),
  indexHtml: await readFile('dist/index.html', 'utf8'),
  publicUrl: embedUrl,
  log: (entry) => {
    process.stdout.write(`${JSON.stringify(entry)}\n`);
  },
});

app.use('/assets/*', serveStatic({ root: './dist' }));

app.use('/embed.js', serveStatic({ root: './dist' }));

serve({ fetch: app.fetch, port: embedPort, hostname: '127.0.0.1' });

serve({ fetch: createHost({ apiKey: secrets.websiteApiKey, embedUrl, hostUrl }).fetch, port: hostPort, hostname: '127.0.0.1' });

process.stdout.write(`Agency site: ${hostUrl}\nEmbed service: ${embedUrl}\nAPI docs: ${embedUrl}/docs\nAcme's admin key: ${secrets.adminApiKey}\n`);
