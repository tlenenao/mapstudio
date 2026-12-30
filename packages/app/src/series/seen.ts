// In memory only: what the person has looked at approves nothing, and nothing of it stays in the browser.
const opened = new Map<string, ReadonlySet<string>>();
const NONE: ReadonlySet<string> = new Set();

/** The infographics of a series that were opened from its board, since the page was loaded. */
export const readSeen = (series: string): ReadonlySet<string> => opened.get(series) ?? NONE;
export const markSeen = (series: string, id: string): void =>
  void opened.set(series, new Set([...readSeen(series), id]));
