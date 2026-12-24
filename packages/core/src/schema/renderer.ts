import { bounded } from './common.ts';
import { fieldSchema } from './indicator.ts';
import { z } from './zod.ts';

// `drawingInfo.renderer` of the ArcGIS REST API, as its documentation and the Web Map Specification describe it.
// Closed: an unknown property is refused, never ignored. No Arcade, no expression, no picture, no CIM symbol.
// Neither `uniqueValueGroups`: it wins over `uniqueValueInfos`, so a legend read from the list could be wrong.

const channel = z.int().min(0).max(255);
// Red, green, blue, alpha.
const rgbaSchema = z.tuple([channel, channel, channel, channel]);
const colorSchema = rgbaSchema.nullable();
// The documentation gives no limits for the numbers and texts below: these are ours.
const points = z.number().min(0).max(500);
const offset = z.number().min(-500).max(500);
const label = z.string().max(200);
const description = z.string().max(1000);
const scale = z.number().positive();
const MAX_ENTRIES = 50;

const lineStyleSchema = z.enum([
  'esriSLSDash',
  'esriSLSDashDot',
  'esriSLSDashDotDot',
  'esriSLSDot',
  'esriSLSLongDash',
  'esriSLSLongDashDot',
  'esriSLSNull',
  'esriSLSShortDash',
  'esriSLSShortDashDot',
  'esriSLSShortDashDotDot',
  'esriSLSShortDot',
  'esriSLSSolid',
]);
const lineSchema = z.strictObject({
  type: z.literal('esriSLS'),
  style: lineStyleSchema,
  color: colorSchema,
  width: points,
});
const fillSchema = z.strictObject({
  type: z.literal('esriSFS'),
  style: z.enum([
    'esriSFSBackwardDiagonal',
    'esriSFSCross',
    'esriSFSDiagonalCross',
    'esriSFSForwardDiagonal',
    'esriSFSHorizontal',
    'esriSFSNull',
    'esriSFSSolid',
    'esriSFSVertical',
  ]),
  color: colorSchema,
  outline: lineSchema.optional(),
});
const markerSchema = z.strictObject({
  type: z.literal('esriSMS'),
  style: z.enum([
    'esriSMSCircle',
    'esriSMSCross',
    'esriSMSDiamond',
    'esriSMSSquare',
    'esriSMSTriangle',
    'esriSMSX',
  ]),
  color: colorSchema,
  size: points,
  angle: z.number().min(-360).max(360).optional(),
  xoffset: offset.optional(),
  yoffset: offset.optional(),
  // Its type and its style may be left out here, and only here.
  outline: lineSchema.partial({ type: true, style: true }).optional(),
});
const anySymbolSchema = z.discriminatedUnion('type', [markerSchema, lineSchema, fillSchema]);
export type MapSymbol = z.infer<typeof anySymbolSchema>;
export const symbolSchema: z.ZodType<MapSymbol> = anySymbolSchema;

const legendOptions = z
  .strictObject({
    title: label,
    minLabel: label,
    maxLabel: label,
    dotLabel: label,
    unit: label,
    order: z.enum(['ascendingValues', 'descendingValues']),
    showLegend: z.boolean(),
  })
  .partial()
  .optional();

const classificationMethod = z
  .enum([
    'esriClassifyDefinedInterval',
    'esriClassifyEqualInterval',
    'esriClassifyGeometricalInterval',
    'esriClassifyManual',
    'esriClassifyNaturalBreaks',
    'esriClassifyQuantile',
    'esriClassifyStandardDeviation',
  ])
  .optional();

// What an authoring tool notes for itself: it draws nothing. The themes are those that a print keeps.
const authoringInfo = z
  .strictObject({
    type: z.enum(['classedColor', 'classedSize', 'dotDensity']),
    classificationMethod,
    standardDeviationInterval: z.literal([0.25, 0.33, 0.5, 1]),
    fadeRatio: z.number().min(0).max(1),
    minSliderValue: z.number(),
    maxSliderValue: z.number(),
    visualVariables: z
      .array(
        z
          .strictObject({
            type: z.enum(['colorInfo', 'sizeInfo', 'transparencyInfo']),
            field: fieldSchema.optional(),
            theme: z.enum(['high-to-low', 'centered-on']).optional(),
            minSliderValue: z.number().optional(),
            maxSliderValue: z.number().optional(),
          })
          .refine(({ type, theme }) => theme !== 'centered-on' || type === 'colorInfo', {
            error: 'for colours only',
            path: ['theme'],
          }),
      )
      .max(3),
  })
  .partial()
  .optional();

const stops = <T extends z.ZodRawShape>(shape: T) =>
  z
    .array(z.strictObject({ value: z.number(), label: label.optional(), ...shape }))
    .min(2)
    .max(MAX_ENTRIES)
    .refine((all) => ascending(all.map((stop) => (stop as { value: number }).value)), {
      error: 'stops go from the lowest to the highest',
    });
// Two stops may share a place: a sharp change of colour.
const ascending = (values: readonly number[]) =>
  values.every((value, i) => i === 0 || value >= (values[i - 1] as number));

const variable = {
  field: fieldSchema,
  normalizationField: fieldSchema.optional(),
  legendOptions,
};
const sizeInfoSchema = z
  .strictObject({
    type: z.literal('sizeInfo'),
    ...variable,
    minDataValue: z.number().optional(),
    maxDataValue: z.number().optional(),
    // A number only: sizes that follow the scale of the view need an expression.
    minSize: points.optional(),
    maxSize: points.optional(),
    stops: stops({ size: points }).optional(),
    // Any other unit draws the real size of things.
    valueUnit: z.literal('unknown').optional(),
  })
  .refine(
    ({ stops, minDataValue, maxDataValue, minSize, maxSize }) =>
      stops ||
      (minDataValue !== undefined &&
        maxDataValue !== undefined &&
        minDataValue <= maxDataValue &&
        minSize !== undefined &&
        maxSize !== undefined),
    { error: 'sizes need stops, or both values and both sizes' },
  );
const visualVariableSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('colorInfo'), ...variable, stops: stops({ color: rgbaSchema }) }),
  sizeInfoSchema,
  z.strictObject({
    type: z.literal('transparencyInfo'),
    ...variable,
    // Percent: 100 cannot be seen.
    stops: stops({ transparency: z.number().min(0).max(100) }),
  }),
]);
export type VisualVariable = z.infer<typeof visualVariableSchema>;

const visualVariables = z
  .array(visualVariableSchema)
  .max(3)
  .refine((all) => new Set(all.map(({ type }) => type)).size === all.length, {
    error: 'the same variable twice',
  })
  .optional();
const byDefault = {
  defaultSymbol: symbolSchema.nullable().optional(),
  defaultLabel: label.nullable().optional(),
  // Of areas, under proportional symbols.
  backgroundFillSymbol: fillSchema.optional(),
};

const closedSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('simple'),
    symbol: symbolSchema,
    label: label.optional(),
    description: description.optional(),
    visualVariables,
    authoringInfo,
  }),
  z.strictObject({
    type: z.literal('uniqueValue'),
    field1: fieldSchema,
    field2: fieldSchema.nullable().optional(),
    field3: fieldSchema.nullable().optional(),
    fieldDelimiter: z.string().max(10).optional(),
    uniqueValueInfos: z
      .array(
        z.strictObject({
          // A text, even for a field of numbers.
          value: z.string().max(500),
          label: label.optional(),
          description: description.optional(),
          symbol: symbolSchema,
        }),
      )
      .max(MAX_ENTRIES)
      .refine((infos) => new Set(infos.map(({ value }) => value)).size === infos.length, {
        error: 'the same value twice',
      }),
    drawInClassOrder: z.boolean().optional(),
    ...byDefault,
    legendOptions,
    visualVariables,
    authoringInfo,
  }),
  z
    .strictObject({
      type: z.literal('classBreaks'),
      field: fieldSchema,
      classificationMethod,
      normalizationType: z
        .enum(['esriNormalizeByField', 'esriNormalizeByLog', 'esriNormalizeByPercentOfTotal'])
        .optional(),
      normalizationField: fieldSchema.optional(),
      normalizationTotal: z.number().positive().optional(),
      // Of the first class. Absent: 0.
      minValue: z.number().optional(),
      classBreakInfos: z
        .array(
          z
            .strictObject({
              // Absent: the end of the class before.
              classMinValue: z.number().optional(),
              classMaxValue: z.number(),
              label: label.optional(),
              description: description.optional(),
              symbol: symbolSchema,
            })
            .refine(({ classMinValue, classMaxValue }) => (classMinValue ?? classMaxValue) <= classMaxValue, {
              error: 'from the lowest to the highest',
            }),
        )
        .min(1)
        .max(MAX_ENTRIES)
        .refine(
          (infos) =>
            infos.every((info, i) => i === 0 || info.classMaxValue > (infos[i - 1]?.classMaxValue as number)),
          { error: 'classes go from the lowest to the highest' },
        ),
      ...byDefault,
      legendOptions,
      visualVariables,
      authoringInfo,
    })
    .refine(
      ({ normalizationType: type, normalizationField: field, normalizationTotal: total }) =>
        (type === 'esriNormalizeByField') === (field !== undefined) &&
        (type === 'esriNormalizeByPercentOfTotal') === (total !== undefined),
      { error: 'a normalisation goes with its field or its total', path: ['normalizationType'] },
    ),
  z
    .strictObject({
      type: z.literal('heatmap'),
      field: fieldSchema.nullable().optional(),
      radius: points,
      minDensity: z.number().min(0),
      maxDensity: z.number().positive(),
      // Of the way of computing before `radius`, still written for old clients.
      blurRadius: points.optional(),
      minPixelIntensity: z.number().optional(),
      maxPixelIntensity: z.number().optional(),
      referenceScale: scale.nullable().optional(),
      colorStops: z
        .array(z.strictObject({ ratio: z.number().min(0).max(1), color: rgbaSchema }))
        .min(2)
        .max(MAX_ENTRIES)
        .refine((all) => ascending(all.map(({ ratio }) => ratio)), {
          error: 'stops go from the lowest to the highest',
        }),
      legendOptions,
      authoringInfo,
    })
    .refine(({ minDensity, maxDensity }) => minDensity < maxDensity, {
      error: 'from the lowest to the highest',
      path: ['maxDensity'],
    }),
  z.strictObject({
    type: z.literal('dotDensity'),
    attributes: z
      .array(z.strictObject({ field: fieldSchema, color: rgbaSchema, label: label.optional() }))
      .min(1)
      .max(10),
    backgroundColor: colorSchema.optional(),
    outline: lineSchema.nullable().optional(),
    dotValue: z.number().positive(),
    dotSize: points.optional(),
    dotBlendingEnabled: z.boolean().optional(),
    referenceScale: scale.nullable().optional(),
    // The same seed puts the dots at the same places.
    seed: z.int().optional(),
    legendOptions,
    authoringInfo,
  }),
]);
export type Renderer = z.infer<typeof closedSchema>;
export const rendererSchema: z.ZodType<Renderer> = bounded(closedSchema);
