// Fastify answers with `statusCode`.
export const failure = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });
