import { isPlainAddress } from './address.ts';
import { itemIdSchema } from './map.ts';
import { z } from './zod.ts';

// Of the deployment. Apart from `map.ts`, which every screen loads.
export const mapSettingsSchema = z.strictObject({
  // Null: the print service of the organisation. Neither credentials nor a query, as for the layers.
  printUrl: z.string().refine(isPlainAddress, { error: 'not a plain https address' }).nullable(),
  basemap: itemIdSchema.nullable(),
  // On the print server AND served to the SDK. Empty: no labels.
  labelFonts: z.array(z.string().min(1).max(60)).max(10),
  freeColors: z.boolean(),
});
export type MapSettings = z.infer<typeof mapSettingsSchema>;
