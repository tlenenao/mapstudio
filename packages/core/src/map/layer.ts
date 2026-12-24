// What a map says of a layer. Never one of its rows.
export type LayerFacts = {
  key: string;
  url: string | null;
  title: string;
  geometry: 'point' | 'line' | 'polygon' | null;
  fields: readonly { name: string; alias: string; kind: 'number' | 'text' | 'date' | 'other' }[];
  nameField: string | null;
  // Addresses of the layers that a map image draws, or that of its service. Null: not known.
  // Empty for a layer that draws no other: features, vector tiles.
  sublayers: readonly string[] | null;
  // Why it could not be read.
  problem: 'forbidden' | 'missing' | 'unreachable' | null;
};
