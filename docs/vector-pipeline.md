# Automated EPS / SVG / AI pipeline

Scalmo's vector generators now run a five-stage pipeline. The user describes the
artwork once; the pipeline chooses a concept profile, rasterises the concept,
traces it into editable colour layers with separated major elements, and
validates the result before the EPS, SVG or AI export is offered.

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
      ▼
③ concept raster ── SVG rendered into a bounded canvas (1 600 px long edge)
      │
      ▼
④ high-precision trace ── raster-sampled palette → contour trace → RDP/cubic fit
      │                     → palette lock → merge by paint → separate elements
      ▼
⑤ validation loop ── path/node budgets, palette match, CIELAB ΔE, coverage
      │                 pass → deliver · fail → adjust detail/minArea → retrace
      ▼
EPS · SVG · AI (PDF)
```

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

## 2. Concept raster

`rasterizeVector(doc, traceEdge)` renders the concept through a Blob URL and
draws it into a bounded canvas. The default long edge is **1 600 px**; the
Eco/Balanced/Quality memory profile lowers or raises it to 1 200 / 1 600 /
2 000 px. The SVG viewBox is preserved; only the intrinsic `width`/`height` are
swapped, so geometry is never distorted. Locking the raster edge keeps tracing
predictable on 3 000–5 000 px exports.

## 3. High-precision raster → vector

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

## 4. Real-time validation loop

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

## 5. Export contract

All three formats are written from the *validated* `VectorDoc`:

- **SVG** — XML with `viewBox`, editable paths, no embedded bitmap.
- **EPS** — `%!PS-Adobe-3.0 EPSF-3.0`, bounding box, PostScript paths.
- **AI** — Illustrator-compatible single-page PDF (`%PDF-1.4`).

Because the vector doc is the single source of geometry, all three files remain
visually identical.

## API

```ts
const result = await runVectorPipeline({
  prompt,
  width: 3000,
  height: 3000,
  colors: 12,
  detail: 1.4,
  style: 'auto',
  background: true,
  seed,
  traceEdge: 1600,
  maxPasses: 2,
  onProgress: (percent, stage, detail) => report(percent, stage, detail),
});

result.doc;         // validated VectorDoc → toEps / toSvg / toPdf
result.selection;   // model, confidence, reasons, alternatives
result.validation;  // path metrics, ΔE, palette match, issues
result.passes;      // trace passes used
```

## Deliberate limits

- Diffusion weights are not downloaded; see “Runtime honesty”.
- Very noisy photographic concepts stay hard to trace cleanly. The validator
  asks for a retry and, if it still fails, marks the asset `Review` rather than
  silently delivering a poor trace.
- Locking the palette improves colour accuracy but cannot recreate a colour that
  was lost in rasterisation. The concept stage therefore uses at most 24
  colours, matching the poster/emblem use case.
