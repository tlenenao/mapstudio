import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';

export type ChatAnswer = {
  status?: number;
  headers?: Record<string, string>;
  // Sent one by one, so that a cut stays a cut.
  pieces?: readonly (string | Uint8Array)[];
  // The connection falls instead of ending.
  breaks?: boolean;
};
export type ChatRequest = { method: string; path: string; headers: IncomingHttpHeaders; body: string };

export const event = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
export const piece = (content: unknown, finish_reason: string | null = null) =>
  event({
    id: 'c1',
    object: 'chat.completion.chunk',
    choices: [{ index: 0, delta: { content }, finish_reason }],
  });
export const DONE = 'data: [DONE]\n\n';

/** A provider on this machine: it gives these answers in order, then the last one again. */
export async function chatServer(...answers: ChatAnswer[]) {
  const requests: ChatRequest[] = [];
  const server = createServer(async (request, response) => {
    const { method = '', url: path = '', headers } = request;
    const answer = answers[Math.min(requests.length, answers.length - 1)] ?? {};
    const received: ChatRequest = { method, path, headers, body: '' };
    requests.push(received);
    for await (const part of request) received.body += part;
    response.writeHead(answer.status ?? 200, { 'content-type': 'text/event-stream', ...answer.headers });
    response.flushHeaders();
    for (const part of answer.pieces ?? []) {
      response.write(part);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    if (answer.breaks) response.destroy();
    else response.end();
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    [Symbol.asyncDispose]: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
