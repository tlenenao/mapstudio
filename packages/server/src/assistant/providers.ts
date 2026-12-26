import { BlockList, isIPv6 } from 'node:net';
import { ConfigurationError } from '../config.ts';
import { createChat } from './chat.ts';
import type { Provider } from './gateway.ts';

export type AssistantSettings = {
  provider: Provider['name'];
  /** Null for the free offer: it has its own. */
  url: string | null;
  key: string | null;
  /** Empty for the free offer: the default one. */
  model: string;
  openPortals: readonly string[];
  agreement: boolean;
};

export const FREE_URL = 'https://api.mistral.ai/v1';
export const FREE_MODEL = 'mistral-small-2603';
// One request each second for the whole account: another program that uses it takes its share.
export const FREE_GAP_MS = 1100;

// The message never repeats a value: an address may hold a password.
function refuse(message: string): never {
  throw new ConfigurationError(`Configuration refused\n${message}`);
}
/** The same text for the same place: scheme, host, port and folder. Null: not a plain address. */
function placeOf(address: string): string | null {
  const url = URL.parse(address);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) return null;
  return /[?#]/.test(address) ? null : url.origin + url.pathname.replace(/\/+$/, '');
}
const isOnHere = (address: string) => {
  const { hostname } = new URL(address);
  // A name without a dot is a container beside this one. An IPv6 address has no dot either.
  return hostname === '127.0.0.1' || /^[a-z0-9_-]+$/.test(hostname);
};
// Those of the machine itself, as the one that gives the secrets of a server in a cloud. Never a model. A server of the
// organisation, at a private address, may be one.
const LINK_LOCAL = new BlockList();
LINK_LOCAL.addSubnet('169.254.0.0', 16);
LINK_LOCAL.addSubnet('fe80::', 10, 'ipv6');
const isLinkLocal = (address: string) => {
  // `URL` writes an IPv4 address in one way only, and an IPv6 one in brackets.
  const host = new URL(address).hostname.replace(/^\[|\]$/g, '');
  return LINK_LOCAL.check(host, isIPv6(host) ? 'ipv6' : 'ipv4');
};
// Any other sign is an error of `fetch` whose message holds the header.
export const isKey = (key: string | null): key is string => key !== null && /^[\x21-\x7e]+$/.test(key);

/**
 * Throws ConfigurationError at the start of the service. The names of a catalogue go to the provider: to the free
 * offer, only those of a Portal that is declared open. `simulated` is not made here.
 */
export function createProvider(
  { provider: name, url, key, model, openPortals, agreement }: AssistantSettings,
  { fetch, now, portalUrl }: { fetch: typeof globalThis.fetch; now: () => Date; portalUrl: string },
): Provider {
  const place = url === null ? null : placeOf(url);
  const chat = (url: string, key: string | null, gap = 0) =>
    createChat({ name, url, key, model: model || FREE_MODEL, fetch, gap, now });
  switch (name) {
    case 'mistral-free': {
      const portal = placeOf(portalUrl);
      if (portal === null || !openPortals.some((open) => placeOf(open) === portal))
        refuse('ASSISTANT_OPEN_PORTALS: must hold the address of the Portal, for the free offer');
      if (url !== null && place !== FREE_URL)
        refuse('the free offer has its own address: remove the other one');
      if (!isKey(key)) refuse('the free offer needs a key, in one word');
      return chat(FREE_URL, key, FREE_GAP_MS);
    }
    case 'production':
      if (!agreement) refuse('ASSISTANT_AGREEMENT: must be "signed", for a provider in production');
      if (!place?.startsWith('https:'))
        refuse(
          'the address of the provider must start with https://, without credentials, query or fragment',
        );
      if (isLinkLocal(place)) refuse('the address of the provider must not be link-local');
      if (!model) refuse('the provider needs the name of a model');
      if (!isKey(key)) refuse('the provider needs a key, in one word');
      return chat(place, key);
    case 'ollama':
      if (!place || !isOnHere(place))
        refuse('the address of a local model must be on localhost, 127.0.0.1 or a host name without a dot');
      if (!model) refuse('the provider needs the name of a model');
      // The local program sends the request to its own servers.
      if (/[:-]cloud$/i.test(model)) refuse('a model of the cloud is not a local one');
      // No key: one that was left in the configuration is for another provider.
      return chat(place, null);
    case 'simulated':
      return refuse('the simulated provider has no address');
  }
}
