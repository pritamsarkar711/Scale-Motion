/**
 * The layer chain Image to Vector runs on a finished trace.
 *
 * A tracer emits one compound path per colour, so a sheet of logos arrives as a
 * handful of page-wide layers and the third icon cannot be clicked. This is the
 * step that turns those layers into elements a buyer can edit — and the step that
 * decides how much of the artwork is quietly folded into a details layer while
 * doing it. It is kept out of the page so `scripts/qa/trace-elements.mjs` can run
 * the real chain over raster whose every element is known in advance, instead of
 * a copy of the options that drifts from what ships.
 */
import type { VectorDoc } from './vector';
import { foldSpeckleLayers, nameColourLayers, separateDocElements } from './vectorGeometry';

/** The splitting the trace gets, given the palette size the user asked for. */
export function separateTraceElements(doc: VectorDoc, colours: number): VectorDoc {
  const folded = foldSpeckleLayers(
    separateDocElements(doc, {
      minAreaRatio: 0.00035,
      maxPerLayer: 96,
      maxExtra: Math.min(720, Math.max(80, colours * 40)),
      foldSmall: true,
    }),
  );
  // Labels settle after the fold so the dock and Illustrator agree on which
  // colour a layer belongs to and which piece of it it is.
  return { ...folded, shapes: nameColourLayers(folded.shapes) };
}
