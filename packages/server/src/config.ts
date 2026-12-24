import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { bounded, type Indicator, indicatorSchema, securityHeaders } from '@mapstudio/core';
import { z } from 'zod';

export type Config = {
  databaseUrl: string;
  renderUrl: string;
  port: number;
  portalUrl: string;
  clientId: string;
  trustedUrls: string[];
  timeZone: string;
  indicators: Indicator[];
  appDir: string;
};

// The messages below never repeat a value: an address may hold a password.
const passes = (check: () => unknown) => {
  try {
    check();
    return true;
  } catch {
    return false;
  }
};
const required = z.string({ error: 'missing' });

const databaseUrlSchema = required.refine(
  (value) => /^postgres(ql)?:\/\//.test(value) && URL.canParse(value),
  { error: 'must be a postgres:// address' },
);
const ADDRESS =
  'must start with http:// or https:// in lower case, then a host name or an IPv4 address (no IPv6), without credentials, query or fragment';
// What the security policy accepts: found at the start, not at the first page.
const isAddress = (value: string) =>
  !/[?#]/.test(value) && URL.canParse(value) && passes(() => securityHeaders([value]));
const withoutEnd = (address: string) => address.replace(/\/+$/, '');

const indicatorsSchema = z.string().transform((file, context): Indicator[] => {
  const fail = (message: string) => {
    context.addIssue({ code: 'custom', message });
    return z.NEVER;
  };
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    // The message of either error holds the path or the content.
    return fail(error instanceof SyntaxError ? 'is not JSON' : 'cannot be read');
  }
  const result = bounded(z.array(indicatorSchema)).safeParse(input);
  return result.success
    ? result.data
    : fail(`invalid at ${result.error.issues[0]?.path.join('.') || 'the root'}`);
});

const envSchema = z.object({
  DATABASE_URL: databaseUrlSchema,
  RENDER_URL: required.refine((value) => /^https?:\/\//.test(value) && URL.canParse(value), {
    error: 'must be an http address',
  }),
  PORT: z
    .string()
    .default('21000')
    .refine((value) => /^\d{1,5}$/.test(value) && Number(value) >= 1 && Number(value) <= 65_535, {
      error: 'must be from 1 to 65535',
    })
    .transform(Number),
  PORTAL_URL: required.refine(isAddress, { error: ADDRESS }).transform(withoutEnd),
  OAUTH_CLIENT_ID: required,
  TRUSTED_URLS: z
    .string()
    .default('')
    .transform((value) => (value === '' ? [] : value.split(',').map((address) => address.trim())))
    .refine((addresses) => addresses.every(isAddress), { error: `each address, between commas, ${ADDRESS}` }),
  TIME_ZONE: required.refine((value) => passes(() => new Intl.DateTimeFormat('en', { timeZone: value })), {
    error: 'must be an IANA time zone, such as Etc/UTC',
  }),
  INDICATORS_FILE: indicatorsSchema.optional(),
  APP_DIR: required.refine((value) => existsSync(resolve(value, 'index.html')), {
    error: 'must be the folder of the built application',
  }),
});

function read<T extends z.ZodType>(schema: T, env: NodeJS.ProcessEnv): z.output<T> {
  // Compose gives an empty text for a variable that is not set.
  const result = schema.safeParse(Object.fromEntries(Object.entries(env).filter(([, value]) => value)));
  if (result.success) return result.data;
  const lines = result.error.issues.map(({ path, message }) => `${String(path[0])}: ${message}`);
  throw new Error(`Configuration refused\n${lines.join('\n')}`);
}

/** Alone, for the migrations: they need nothing else. */
export const loadDatabaseUrl = (env: NodeJS.ProcessEnv): string =>
  read(envSchema.pick({ DATABASE_URL: true }), env).DATABASE_URL;

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const values = read(envSchema, env);
  return {
    databaseUrl: values.DATABASE_URL,
    renderUrl: values.RENDER_URL,
    port: values.PORT,
    portalUrl: values.PORTAL_URL,
    clientId: values.OAUTH_CLIENT_ID,
    trustedUrls: values.TRUSTED_URLS,
    timeZone: values.TIME_ZONE,
    indicators: values.INDICATORS_FILE ?? [],
    appDir: resolve(values.APP_DIR),
  };
}
