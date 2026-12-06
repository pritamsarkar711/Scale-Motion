// Bundle entry for the Image-to-Vector element harness: the shipped trace settings
// and the exact layer chain the page runs, with no DOM required.
import { docInkShare, traceLooksFaithful } from '../../src/engine/fidelity';
import { rasterArtSignals, svgToVectorDoc, vtracerConfig, vtracerSuits } from '../../src/engine/traceVtracer';
import { separateTraceElements } from '../../src/engine/traceElements';
import { toSvg } from '../../src/engine/vector';
import { foldSpeckleLayers, nameColourLayers, pathBounds, separateDocElements } from '../../src/engine/vectorGeometry';

export {
  docInkShare,
  foldSpeckleLayers,
  nameColourLayers,
  pathBounds,
  rasterArtSignals,
  separateDocElements,
  separateTraceElements,
  svgToVectorDoc,
  toSvg,
  traceLooksFaithful,
  vtracerConfig,
  vtracerSuits,
};
