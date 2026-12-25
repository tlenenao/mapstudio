// Fastify answers with `statusCode`.
export const failure = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });
/** The file made: see `MAX_FILE_BYTES`. */
export const tooLarge = () => failure(413, 'The file is larger than the service takes');
