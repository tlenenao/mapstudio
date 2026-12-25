import { bounded, deploymentFields, mapSettingsSchema } from '@mapstudio/core';
import { z } from 'zod';

const { printUrl, basemap, labelFonts, freeColors } = mapSettingsSchema.shape;
const { zonings, licences, defaultLicence, projection, charter } = deploymentFields;

export const deploymentSchema = bounded(
  z
    .strictObject({
      zonings: zonings.default([]),
      licences: licences.default([]),
      defaultLicence: defaultLicence.default(null),
      projection: projection.default(null),
      charter: charter.default(null),
      // `prefault`: so that each part has its own default.
      maps: z
        .strictObject({
          printUrl: printUrl.default(null),
          basemap: basemap.default(null),
          labelFonts: labelFonts.default([]),
          freeColors: freeColors.default(false),
        })
        .prefault({}),
    })
    .superRefine(({ zonings, licences, defaultLicence }, context) => {
      const refuse = (message: string, ...path: (string | number)[]) =>
        context.addIssue({ code: 'custom', message, path });
      for (const [name, list] of Object.entries({ zonings, licences }))
        for (const [i, { id }] of list.entries())
          if (list.findIndex((other) => other.id === id) < i) refuse('given twice', name, i, 'id');
      if (defaultLicence !== null && !licences.some(({ id }) => id === defaultLicence))
        refuse('no such licence', 'defaultLicence');

      const above = (id: string) => zonings.find((zoning) => zoning.id === id);
      for (const [i, { id, parent }] of zonings.entries()) {
        if (!parent) continue;
        if (!above(parent.zoning)) refuse('no such zoning', 'zonings', i, 'parent', 'zoning');
        // No longer than the list: a cycle further up is that of other zonings.
        let next: string | undefined = parent.zoning;
        for (let step = 1; next && next !== id && step < zonings.length; step++)
          next = above(next)?.parent?.zoning;
        if (next === id) refuse('a cycle', 'zonings', i, 'parent', 'zoning');
      }
    }),
);
export type Deployment = z.infer<typeof deploymentSchema>;
