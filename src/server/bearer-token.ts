import type { Context } from 'hono';

export const bearerToken = (c: Context): string => c.req.header('authorization')?.replace(/^Bearer /, '') ?? '';
