// What every map takes from the SDK, so that the CI weighs it before the code of the maps exists. That code
// replaces these lines.
import '@arcgis/core/layers/FeatureLayer.js';
import '@arcgis/core/views/MapView.js';
import '@arcgis/core/WebMap.js';

export { MapError, type MapErrorCode } from './errors.ts';
export { type MapSetup, startMaps } from './session.ts';
