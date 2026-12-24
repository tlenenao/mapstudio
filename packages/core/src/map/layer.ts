// What a map says of a layer. Never one of its rows.
export type LayerFacts = {
  key: string;
  url: string | null;
  title: string;
  geometry: 'point' | 'line' | 'polygon' | null;
  fields: readonly { name: string; alias: string; kind: 'number' | 'text' | 'date' | 'other' }[];
  nameField: string | null;
  // Why it could not be read.
  problem: 'forbidden' | 'missing' | 'unreachable' | null;
};
