# Automated EPS / SVG / AI pipeline

Scalmo's vector generators run a five-stage pipeline. The user describes the
artwork once; the pipeline chooses a concept profile, composes several candidate
artworks natively, keeps the strongest, optionally repeats it under an exact
symmetry, and validates the result before the EPS, SVG or AI export is offered.

```
prompt + settings
      │
      ▼
① prompt analysis ── style words, subject, palette, composition
      │
      ▼
② concept visualisation ── open-source model registry + local style adapter
      │                       (SDXL Graphic, FLUX Typography, OpenJourney,
      │                        Anything, Realistic Vision, Playground 3D)
      │                     · N layout variants composed, scored, best one shown
      ▼
③ arrangement ── optional mirror pair or n-fold rosette
      │
      ▼
④ concept raster ── the arranged SVG rendered into a bounded canvas (640 px)
      │
      ▼
⑤ validation loop ── path/node budgets, palette match, CIELAB ΔE, coverage
      │                 pass → deliver · fail → report the breach
      ▼
EPS · SVG · AI (PDF)
```

The high-precision trace in section 6 belongs to the Image To Vector tool; the
generator's artwork is already vector, so re-tracing it would only blur it.

## 1. Prompt analysis and model selection

`selectConceptModel(prompt, style)` in `src/engine/vectorPipeline.ts` scores
every entry in `CONCEPT_MODELS`:

- **+3 per prompt tag** — each checkpoint declares the words it specialises in
  (`coffee`, `vintage`, `isometric`, `typography`, `anime`, …).
- **+1.5 × style affinity** — the detected composition (`emblem`, `poster`,
  `pattern`, `terrain`, …) is matched against the checkpoint's affinity table.
- **Base 1** keeps a neutral brief on the first registry entry.

The detected composition is the user's explicit style when they choose one;
otherwise `styleFor()` reads the prompt and falls back to the checkpoint's
default style. The generator keeps this choice visual: one icon tile per
checkpoint (Auto, Graphic, Type, Vintage, Anime, Studio, 3D). The full
checkpoint name and notes live in the tile's tooltip and accessible name. After
a run, a compact **Quality** card shows the chosen model, confidence, passes,
paths, nodes, ΔE and coverage instead of a long text report.

### Runtime honesty

The registry describes real open-source checkpoints and their licences, but
Scalmo does not bundle diffusion weights. The current adapter is
`runtime: 'local-profile'`: it translates the checkpoint's strengths into the
deterministic local vector composer (layout, colour budget, detail). This keeps
the feature offline, instant and reproducible. A real inference adapter can be
added behind the same `ConceptModel` interface without touching stages 3–5.

## 2. Brand colours

By default the palette comes from the prompt: colour words, then a mood preset.
The Design card also offers the 11 built-in palettes and a **Custom HEX** list, so
a seller matching a client's brand can type `#1d2a24, #f4efe3, #d9773f`.

`authorPalette()` turns whatever was typed into the shape the composer works with
— `[ink, paper, ...accents]`:

- values are parsed (hex, `rgb()`, colour names), de-duplicated and ordered by
  measured luminance, so a brand list in any order gives the same artwork;
- a list with no light end gets a paper mixed toward cream, and both ends are then
  deepened/lightened until ink and paper separate by at least 4.5:1 — a brand of
  three darks still produces readable artwork;
- with no middle colours, the most chromatic value supplied becomes the accent, so
  the brand colour itself is painted rather than a shade of the ink.

The result is used twice, deliberately. The candidate is **composed** with it, so
the scene builders pick their accents, plates and species colours from the brand
ramps; then `pinPalette()` re-paints every finished shape onto those ramps, so no
shape keeps a colour from outside the list. Composing alone is not enough (a
prompt that says "savanna at dusk" brings its own oranges), and pinning alone is
not enough (a document built from the prompt's hues collapses onto whichever
single brand family is nearest). The document records the decision as `palette`
and `palette-pinned` metadata, which the SVG writer carries into `<metadata>`.

## 3. Arrangement

**Arrange** repeats the finished artwork under an exact symmetry: a mirror pair or
a 3/4/6/8-fold rosette. `arrangeSymmetry(doc, mode)` runs in the pipeline after
the winning concept has been pruned to its editable layers, and the reference
raster is taken from the same arranged document, so validation compares the
artwork a seller actually receives. Arrangement runs after variation because a
rosette of six identical petals is one artwork, not six.

Repeating after the pruning matters: a rotated mark has a different bounding box
from its upright partner, so pruning the copies could delete a speck from one
petal and leave it in the next.

- the full-bleed plate (the sky, the badge ground) is painted once rather than
  once per copy;
- the unit is scaled until its own **diagonal** fits its slot, which keeps every
  rotated copy on the artboard, and its stroke weights scale with it;
- a busy drawing is thinned to the largest `240 / copies` marks, because eight
  copies of a 200-layer pattern is a wall of overlap;
- copies are real paths, not `<use>` instances or clip tricks, so SVG, EPS and AI
  export identically and each petal stays a layer that can be moved.

`metadata.symmetry` and `metadata['symmetry-copies']` record the choice. Repeating
a seamless-pattern brief is allowed but stops the tile from joining edge to edge —
that is the user's decision, not something the pipeline silently overrides.

## 4. Variation

**Variation** is what makes the candidate loop worth running. Each composer picks
its layout from the seed *and* the variant: a badge takes a ring, a stamp, a
shield or an arch; a landscape moves its sun to the other side and lifts or drops
its horizon; a repeat changes its grid pitch, which primitive sits in which cell,
and which brand colour plays which role. `variateComposition` then applies the two
moves that belong to a finished drawing rather than a layout: the scene reads the
other way (odd variants), and the subject sits further into its third, larger or
smaller, with its contact shadow travelling with it so it stays on the ground.

- the variant is a rung, not a dice roll: `generatePromptVector({ seed, variant })`
  is a pure function, so a prompt + seed + variant triple rebuilds exactly one
  artwork, and variant 0 is the layout the composer itself chose;
- repeats and icon grids keep their motif sizes. Mirroring a tile that already
  wraps stays seamless, but sliding one motif out of a grid breaks the set;
- the pipeline asks for one rung per candidate and re-rolls a candidate whose
  geometry and paints turn out identical to one already scored, so an extra pass
  always buys something to choose from;
- the document records the moves as `art-direction` metadata, which the SVG writer
  carries into `<dc:description>` and the EPS writer into its layer comments.

### Choosing between them

The run keeps every candidate. `result.alternates` holds them best first, each with
the layout rung it was drawn at, its own score and the ranking it was chosen from,
and `prepareConcept(concept, symmetry)` does the geometry work for all of them —
specks pruned, crowded documents collapsed onto their colour layers, the finished
unit arranged — so the picker shows the artwork a seller would ship rather than the
raw composition.

`finishConcept` is the one tail that turns a candidate into a document: concept
metadata, prepared geometry, reference raster, colour list, validation. The winning
layout goes through it inside the run, and choosing a different thumbnail calls the
same function with the same brief, so an alternate is never validated by proxy and
never ships a step the winner skipped.

- how many layouts to explore is the seller's choice, inside what the power mode
  allows: Eco gives three, Balanced up to four, Quality up to six;
- the export records which layout shipped as `candidate-rank` metadata, so a file
  says which rung of the ladder it is;
- alternates live in the tab, not in storage. The artwork that ships is written to
  history, and restoring an entry does not resurrect a strip from another run.

## 5. Concept reference raster

The generator works on vector paths end to end, so the only raster is the
**comparison reference**: `rasterizeVector(concept, 640)` renders the winning
concept through a Blob URL into a bounded canvas, and validation compares it
with a raster of the final document to measure colour drift. The SVG viewBox is
preserved; only the intrinsic `width`/`height` are swapped, so geometry is never
distorted.

The Eco/Balanced/Quality memory profile changes how many composition candidates
the pipeline explores (`maxPasses`), not this raster: 640 px is already above
the 512 px the comparison samples at, so a larger reference costs render time
without changing what is measured. The `traceEdge` profile knob belongs to the
raster → vector trace described in section 6, which runs in the Image To Vector
tool rather than in this pipeline.

## 6. High-precision raster → vector

The trace uses `vectorizeCanvas()` with:

- a palette **sampled from the rendered concept** (`paletteFromCanvas`), so
  tones produced by semi-transparent shapes survive instead of collapsing into
  the backdrop;
- Lab-space quantisation, 4-pass k-means refinement and majority smoothing;
- exact pixel-boundary contours with even-odd holes;
- RDP simplification followed by two corner-preserving Chaikin passes and a
  centripetal cubic fit (control arms follow local chord lengths, so uneven
  samples do not overshoot or form loops);
- a small minimum area to retain fine line work;
- exact-colour caching and time-sliced yields, so a 4 MP trace no longer blocks
  the interface while it classifies pixels or walks contours.

`mergeShapesByPaint()` first combines all paths of the same paint into one
editable colour layer. `separateDocElements()` then splits disconnected objects
that share a colour — a cup and a ring in the same brown become separate
layers instead of one merged blob. Each element keeps the holes it owns, tiny
islands collect in a `details` layer, and the added-layer budget is capped at
12 so a detailed trace never turns into hundreds of layers. Stroke-only artwork
has no fill to cut out, so every contour becomes an independent element.

The same separation is available on demand in **Vector Studio**. Select a layer
and press the ungroup icon: the selected compound path is split into its
independent elements up to a 32-layer cap, with the remainder in a `details`
layer. This is pure geometry, so imported SVG/EPS/AI artwork can be separated
as well.

Output width stays at the requested generator size (for example 3 000 px), but
the traced geometry is stored as resolution-independent paths.

## 7. Real-time validation loop

`validateVectorExport(doc, concept, targets)` checks both geometry and colour.

| Check | Metric | Default budget |
| --- | --- | --- |
| Complexity | visible layers | `max(16, colours × 7)` |
| Complexity | contours | `max(64, colours × 260)` |
| Complexity | total nodes | `max(2 400, colours × 900)` |
| Complexity | nodes in one contour | 1 400 |
| Cleanliness | near-empty paths | 12 % of shapes |
| Colour | mean CIELAB ΔE against concept | ≤ 4.5 |
| Colour | palette match (ΔE ≤ 6) | ≥ 90 % |
| Coverage | visible output coverage | ≥ 95 % |

The concept and vector are both rendered at 512 px and compared in CIELAB on a
256 × 256 grid. The concept reference is rasterised once and reused across
retries. Both sides are composited over white before the colour comparison, so
a deliberately transparent background is judged by what the viewer sees. Pixels
below alpha 32 are treated as transparent paper, matching the tracer's own
floor; anti-aliased edges therefore do not count as a colour failure.

If validation fails:

- **too complex** → lower trace detail, raise minimum contour area;
- **colour/coverage shortfall** → raise detail, lower minimum area;
- re-trace from the same concept raster (up to 3 passes; Balanced uses 2, Eco 1).

The UI reports `Validated`, `Adjusted` (passed after a retry) or `Review` with
the first failing metric. A `Review` result disables the normal Download action;
the user can open the artwork in Vector Studio to repair it, or deliberately use
**Export anyway**. The final document carries validation metadata into the
SVG/EPS/PDF writers.

## 8. Export contract

All three formats are written from the *validated* `VectorDoc`:

- **SVG** — XML with `viewBox`, editable paths, no embedded bitmap.
- **EPS** — `%!PS-Adobe-3.0 EPSF-3.0`, bounding box, PostScript paths.
- **AI** — Illustrator-compatible single-page PDF (`%PDF-1.4`).

Because the vector doc is the single source of geometry, all three files remain
visually identical.

## API

```ts
import { runVectorPipeline } from './src/engine/vectorPipeline';

const result = await runVectorPipeline({
  prompt,
  width: 3000,
  height: 3000,
  colors: 12,
  detail: 1.4,
  style: 'auto',
  background: true,
  seed,
  palette: ['#1d2a24', '#f4efe3', '#5e8f73'],
  symmetry: 'radial-6',
  // the pipeline walks the ladder itself: candidate i is drawn with variant i
  maxPasses: 2,
  onProgress: (percent, stage, detail) => report(percent, stage, detail),
});

result.doc;         // validated VectorDoc → toEps / toSvg / toPdf
result.selection;   // model, confidence, reasons, alternatives
result.validation;  // path metrics, ΔE, palette match, issues
result.passes;      // layout variants explored
result.alternates;  // the other layouts, best first, ready to finish and ship
```

## Deliberate limits

- Diffusion weights are not downloaded; see “Runtime honesty”.
- Very noisy photographic concepts stay hard to trace cleanly. The validator
  asks for a retry and, if it still fails, marks the asset `Review` rather than
  silently delivering a poor trace.
- Locking the palette improves colour accuracy but cannot recreate a colour that
  was lost in rasterisation. The concept stage therefore uses at most 24
  colours, matching the poster/emblem use case.
