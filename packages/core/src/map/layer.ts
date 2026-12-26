// What a map says of a layer. Never one of its rows.
export type LayerFacts = {
  key: string;
  // Of the layer, or of the service for what is not a feature layer: map image, tiles, WMS.
  // Null only for what has none, such as drawings kept in the web map.
  url: string | null;
  title: string;
  geometry: 'point' | 'line' | 'polygon' | null;
  fields: readonly { name: string; alias: string; kind: 'number' | 'text' | 'date' | 'other' }[];
  nameField: string | null;
  // Whether its rows can be filtered. Absent: whenever it has a geometry.
  isFiltered?: boolean;
  // Addresses of the layers that a map image draws: the leaves, never a group, whose number says nothing of what it
  // holds. Null if one of them is not known for sure: the whole service is then judged.
  // A group given as the layer itself has its leaves too, or null: never empty, which would say a feature layer.
  // Empty for a layer that draws no other: features, vector tiles. For an image, tiled or not, empty is not known.
  sublayers: readonly string[] | null;
  // As in the web map, its groups included, whatever its setting says. Absent: shown, opaque, at every scale.
  visible?: boolean;
  // The key of the group that holds it. Absent: none does.
  group?: string;
  // As `visible`, but of this layer alone.
  isOn?: boolean;
  // Added by its setting: the web map does not have it.
  added?: true;
  opacity?: number;
  // Of its groups alone. Absent: opaque.
  above?: number;
  // Denominators: 1:`min` is the closest. Null: no limit.
  scales?: { min: number | null; max: number | null };
  // Why it could not be read, or not drawn whole.
  problem: 'forbidden' | 'sign-in-needed' | 'redirected' | 'missing' | 'unreachable' | 'unsupported' | null;
};

/** Whether its setting shows a layer, or the web map without one: its groups may still hide it. */
export const isOn = ({ isOn, visible }: LayerFacts, setting: { visible: boolean | null } | null): boolean =>
  setting?.visible ?? isOn ?? visible ?? true;
/** Whether a layer is shown, with its groups. `settingOf`: null for a layer that is as in the web map. */
export function isShown(
  layer: LayerFacts,
  all: readonly LayerFacts[],
  settingOf: (layer: LayerFacts) => { visible: boolean | null } | null,
): boolean {
  const group = layer.group === undefined ? undefined : all.find(({ key }) => key === layer.group);
  return isOn(layer, settingOf(layer)) && (!group || isShown(group, all, settingOf));
}
