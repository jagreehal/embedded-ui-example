/** What a real deployment sets. Read once at the start, so a missing or weak value stops it there. */
import { z } from 'zod';

const configSchema = z.object({
  PUBLIC_URL: z.string().refine((url) => URL.canParse(url) && url.startsWith('https://') && new URL(url).origin === url, 'Use the https address browsers reach this service at, with no path'),
  ENCRYPTION_KEY: z.string().regex(/^[\w-]{43}$/, 'Use 32 random bytes as base64url'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'Use a Postgres address' }),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
});

export const readConfig = (env: NodeJS.ProcessEnv): z.infer<typeof configSchema> => {
  const config = configSchema.safeParse(env);

  if (!config.success) {
    // Names and advice only: a value may be the encryption key.
    throw new Error(config.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join('\n'));
  }

  return config.data;
};
