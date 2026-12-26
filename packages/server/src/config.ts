import { createSecretKey, type KeyObject } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { bounded, type Indicator, indicatorSchema, securityHeaders } from '@mapstudio/core';
import { z } from 'zod';
import type { AssistantConfig } from './assistant/routes.ts';
import { type Deployment, deploymentSchema } from './deployment.ts';

export type Config = {
  databaseUrl: string;
  renderUrl: string;
  port: number;
  portalUrl: string;
  clientId: string;
  trustedUrls: string[];
  publicUrls: string[];
  timeZone: string;
  adminGroupId: string | null;
  dataGroupId: string | null;
  deployment: Deployment;
  /** Closes the tokens of the long jobs. An object that never shows its bytes. Null: no long job. */
  jobsKey: KeyObject | null;
  /** Of this service, as browsers see it: the Portal comes back there. Set with `jobsKey`. */
  publicUrl: string | null;
  appDir: string;
  /** Null: off. */
  assistant: AssistantConfig | null;
};

export class ConfigurationError extends Error {}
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
const addressesSchema = z
  .string()
  .default('')
  .transform((value) => (value === '' ? [] : value.split(',').map((address) => address.trim())))
  .refine((addresses) => addresses.every(isAddress), { error: `each address, between commas, ${ADDRESS}` });
/** Whether one holds the other. In any case: a server may not tell one from the other. */
const overlap = (a: string, b: string) => {
  const [one = '', other = ''] = [a, b].map((address) =>
    `${withoutEnd(new URL(address).href)}/`.toLowerCase(),
  );
  return one.startsWith(other) || other.startsWith(one);
};
const withoutEnd = (address: string) => address.replace(/\/+$/, '');

const jsonFile = <T extends z.ZodType>(schema: T) =>
  z.string().transform((file, context): z.output<T> => {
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
    const result = schema.safeParse(input);
    if (result.success) return result.data;
    const [issue] = result.error.issues;
    // The messages written here hold no value, unlike those of Zod.
    const why = issue?.code === 'custom' ? `: ${issue.message}` : '';
    return fail(`invalid at ${issue?.path.join('.') || 'the root'}${why}`);
  });

const groupSchema = z
  .string()
  .regex(/^[\w-]{1,64}$/, { error: 'must be the identifier of a group, not its name or its address' })
  .nullable()
  .default(null);

const list = z
  .string()
  .default('')
  .transform((value) => (value === '' ? [] : value.split(',').map((address) => address.trim())));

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
  TRUSTED_URLS: addressesSchema,
  PUBLIC_URLS: addressesSchema,
  TIME_ZONE: required.refine((value) => passes(() => new Intl.DateTimeFormat('en', { timeZone: value })), {
    error: 'must be an IANA time zone, such as Etc/UTC',
  }),
  ADMIN_GROUP_ID: groupSchema,
  DATA_GROUP_ID: groupSchema,
  DEPLOYMENT_FILE: jsonFile(deploymentSchema).optional(),
  JOBS_KEY: z
    .string()
    // One spelling only: a character lost or added is found here, not at the first job.
    .refine((value) => /^[A-Za-z0-9+/]{43}=$/.test(value), {
      error: 'must be 32 bytes in base64',
      abort: true,
    })
    // All zeros, for example: a key left to fill.
    .refine((value) => new Set(Buffer.from(value, 'base64')).size > 1, {
      error: 'must be 32 bytes at random, not the same one repeated',
      abort: true,
    })
    .transform((value) => createSecretKey(value, 'base64'))
    .optional(),
  PUBLIC_URL: z
    .string()
    // One spelling only: the Portal compares the address of return letter by letter.
    // The cookie of a job only travels over TLS, or on the machine itself.
    .refine(
      (value) =>
        isAddress(value) &&
        new URL(value).origin === value &&
        /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:|$))/.test(value),
      {
        error:
          'must be the https address of the application as a browser writes it, in lower case, without a folder, a final slash or :443, such as https://studio.example or https://studio.example:8443',
      },
    )
    .optional(),
  APP_DIR: required.refine((value) => existsSync(resolve(value, 'index.html')), {
    error: 'must be the folder of the built application',
  }),
  ASSISTANT: z.literal('on', { error: 'must be "on", or empty' }).optional(),
});

const PROVIDERS = ['simulated', 'mistral-free', 'ollama', 'production'] as const;
// Only read when the assistant is on. `createProvider` checks what each provider needs.
const assistantSchema = z.object({
  ASSISTANT_PROVIDER: z
    .enum(PROVIDERS, { error: `must be one of ${PROVIDERS.join(', ')}` })
    .default('simulated'),
  ASSISTANT_URL: z.string().nullable().default(null),
  ASSISTANT_MODEL: z.string().default(''),
  ASSISTANT_KEY: z.string().nullable().default(null),
  ASSISTANT_OPEN_PORTALS: list,
  ASSISTANT_AGREEMENT: z.literal('signed', { error: 'must be "signed", or empty' }).optional(),
  ASSISTANT_PER_DAY: z
    .string()
    .default('200')
    .refine((value) => /^[1-9]\d{0,4}$/.test(value), { error: 'must be from 1 to 99999' })
    .transform(Number),
});
function loadAssistant(env: NodeJS.ProcessEnv): AssistantConfig {
  const values = read(assistantSchema, env);
  return {
    provider: values.ASSISTANT_PROVIDER,
    url: values.ASSISTANT_URL,
    key: values.ASSISTANT_KEY,
    model: values.ASSISTANT_MODEL,
    openPortals: values.ASSISTANT_OPEN_PORTALS,
    agreement: values.ASSISTANT_AGREEMENT === 'signed',
    perDay: values.ASSISTANT_PER_DAY,
  };
}

function read<T extends z.ZodType>(schema: T, env: NodeJS.ProcessEnv): z.output<T> {
  // Compose gives an empty text for a variable that is not set.
  const result = schema.safeParse(Object.fromEntries(Object.entries(env).filter(([, value]) => value)));
  if (result.success) return result.data;
  const lines = result.error.issues.map(({ path, message }) => `${String(path[0])}: ${message}`);
  throw new ConfigurationError(`Configuration refused\n${lines.join('\n')}`);
}

/** Alone, for the migrations: they need nothing else. */
export const loadDatabaseUrl = (env: NodeJS.ProcessEnv): string =>
  read(envSchema.pick({ DATABASE_URL: true }), env).DATABASE_URL;

const indicatorsSchema = z.object({
  INDICATORS_FILE: jsonFile(bounded(z.array(indicatorSchema))).default([]),
});
/** Apart: only read to fill an empty catalogue. */
export const loadIndicators = (env: NodeJS.ProcessEnv): Indicator[] =>
  read(indicatorsSchema, env).INDICATORS_FILE;

// The browser sends the token of the person there, and the security policy only lets it reach these origins.
function isUnder(address: string, trusted: string): boolean {
  const [one, two] = [new URL(address), new URL(trusted)];
  return one.origin === two.origin && `${one.pathname}/`.startsWith(`${withoutEnd(two.pathname)}/`);
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const values = read(envSchema, env);
  for (const [name, addresses] of [
    ['PORTAL_URL', [values.PORTAL_URL]],
    ['TRUSTED_URLS', values.TRUSTED_URLS],
  ] as const)
    if (addresses.some((one) => values.PUBLIC_URLS.some((other) => overlap(one, other))))
      throw new ConfigurationError(
        `Configuration refused\nPUBLIC_URLS: an address is under ${name} too, which receives the token`,
      );
  const printUrl = values.DEPLOYMENT_FILE?.maps.printUrl;
  if (printUrl && !values.TRUSTED_URLS.some((trusted) => isUnder(printUrl, trusted)))
    throw new ConfigurationError(
      'Configuration refused\nDEPLOYMENT_FILE: invalid at maps.printUrl: not under one of TRUSTED_URLS',
    );
  if (!values.JOBS_KEY !== !values.PUBLIC_URL)
    throw new ConfigurationError(
      `Configuration refused\n${values.JOBS_KEY ? 'PUBLIC_URL' : 'JOBS_KEY'}: missing, the long jobs need both JOBS_KEY and PUBLIC_URL, or neither`,
    );
  return {
    databaseUrl: values.DATABASE_URL,
    renderUrl: values.RENDER_URL,
    port: values.PORT,
    portalUrl: values.PORTAL_URL,
    clientId: values.OAUTH_CLIENT_ID,
    trustedUrls: values.TRUSTED_URLS,
    publicUrls: values.PUBLIC_URLS,
    timeZone: values.TIME_ZONE,
    adminGroupId: values.ADMIN_GROUP_ID,
    dataGroupId: values.DATA_GROUP_ID,
    deployment: values.DEPLOYMENT_FILE ?? deploymentSchema.parse({}),
    jobsKey: values.JOBS_KEY ?? null,
    publicUrl: values.PUBLIC_URL ?? null,
    appDir: resolve(values.APP_DIR),
    assistant: values.ASSISTANT ? loadAssistant(env) : null,
  };
}
