// Loaded before the tests: makes fetch fail for anything but this machine. Vitest loads it as a setup
// file; the tests of scripts that fetch give it to the script they start, through NODE_OPTIONS.
// Not covered: node:http and other sockets, WebSocket, the own fetch of a Worker, and a redirection from a
// server of this machine to another one.
const local = new Set(['127.0.0.1', '[::1]', 'localhost']);
const realFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const { protocol, hostname, host } = new URL(input instanceof Request ? input.url : input);
  if (/^https?:$/.test(protocol) && !local.has(hostname)) {
    throw new Error(`Blocked: tests must stay offline, and this one fetches ${host}`);
  }
  return realFetch(input, init);
};
