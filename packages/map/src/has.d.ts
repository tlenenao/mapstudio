// What the SDK has, but does not declare. To check again at each of its updates.
declare module '@arcgis/core/core/has.js' {
  const has: { add(name: string, value: boolean, now: boolean, force: boolean): void };
  export default has;
}
declare module '@arcgis/core/request/config.js' {
  /** Called around every `fetch` of its requests, those of its Workers included. */
  export const requestConfig: {
    beforeFetch?: (url: string, options: RequestInit) => void;
    afterFetch?: (response: Response) => void;
  };
}
declare module '@arcgis/core/request/preferredHosts.js' {
  /** The address, with the host that its server named in an answer. */
  export function getPreferredUrl(url: string): string;
}
declare module '@arcgis/core/rest/print.js' {
  // The two halves of its `execute`, which cannot stop a job that it follows.
  /** What the service says of itself, read once. */
  export function getPrintCache(url: string, options?: { signal?: AbortSignal }): Promise<object>;
  export function getMode(url: string): Promise<'sync' | 'async'>;
  /** The parameters of the task, with the map as the service reads it. */
  export function getGpPrintParams(
    parameters: import('@arcgis/core/rest/support/PrintParameters.js').default,
    cache: object,
  ): Promise<Record<string, unknown>>;
}
