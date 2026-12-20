/** Runs the embed service for real, behind a proxy that adds HTTPS. `main.ts` is the demo. */
import { serve } from '@hono/node-server';
import { readConfig } from './config.ts';
import { createService } from './service.ts';

const config = readConfig(process.env);
const server = serve({ fetch: createService(config).fetch, port: config.PORT, hostname: config.HOST });

// Finishes the requests it has, then exits.
process.once('SIGTERM', () => {
  server.close();
});
