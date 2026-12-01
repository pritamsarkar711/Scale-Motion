# Performance, thermals and batch processing

Scalmo keeps all image work on the device. That makes heat, VRAM and memory
management product features rather than backend concerns. The runtime is
governed by one shared profile used by image upscaling, video upscaling,
background removal, vector tracing and every batch queue.

## Hardware acceleration controls

`Settings → Performance` (also shown as a compact card beside the relevant
tools) exposes:

| Control | Values | Effect |
| --- | --- | --- |
| Hardware acceleration | Auto · GPU · CPU | `GPU` prefers WebGPU for ONNX models; `CPU` forces the WASM provider and rejects desktop GPU-engine packs. |
| Memory profile | Eco · Balanced · Quality | Sets the ONNX tile edge, WASM thread count, trace working edge and maximum parallel batch jobs. |
| Batch jobs in parallel | 1 · 2 · 3 | Clamped by the memory profile: Eco allows 1, Balanced 2, Quality 3. |
| Free memory | action | Releases every cached ONNX session and its execution provider. |

Changing the acceleration mode releases cached sessions immediately, so the
old provider cannot keep a GPU allocation alive. The active provider is shown
as a badge (`WebGPU active`, `WebGPU ready` or `CPU fallback`).

### Profiles

| Profile | Tile edge | Trace edge | Threads | Parallel jobs | Cooling pause |
| --- | ---: | ---: | ---: | ---: | ---: |
| Eco | 128 px | 1600 px | 1 | 1 | 32 ms |
| Balanced | 192 px | 2200 px | 2 | 2 | 8 ms |
| Quality | 256 px | 3600 px | 4 | 3 | 0 ms |

The tracing edge caps only the raster used to discover contours. Vector output
width is independent, so an 8K SVG still exports at 8K when tracing works from
a smaller source. The UI shows `capped` on the trace-resolution control when a
profile is limiting it.

## Memory management

- Batch workers keep `File` and `Blob` handles only. At most the configured
  number of workers (one by default) hold a decoded image, and every
  `ImageBitmap` is closed in `finally`.
- Intermediate canvases are returned to the browser by resetting their backing
  store to 1×1 as soon as the next stage owns the pixels.
- The decoder, upscaler, matte pipeline and vector tracer never hold more than
  the current frame plus the encoded outputs.
- Cached ONNX sessions are reused inside a batch, then released at the end of an
  Eco run. `Free memory` releases all sessions at any time.
- The batch pool is bounded; it does not fan out `Promise.all` across an entire
  queue.
- The vectorizer yields between colour layers and again inside the contour
  loop. It also merges perceptually identical paint layers before the document
  reaches Vector Studio.

## Batch processing

The **Image Upscaler** and **BG Remover** pages each include a batch tray:

1. Drop up to 25 images (JPG, PNG, WebP).
2. Configure the shared model and settings above.
3. Run the queue. Progress is per image and for the whole queue.
4. Save one file, or save every finished file as a ZIP archive.

Each image uses the same target resolution, detail recovery, matte and colour
settings as the single-image tools. Failed items stay in the tray for a retry;
the rest of the queue continues. A batch cannot start while the single-image
run is active, which prevents two workers from competing for the same model
session and VRAM.

ONNX models are serialised inside a batch because one inference session cannot
safely run two model passes at once. The profile's parallel setting still
applies to the built-in resampling and classical cut-out paths, which are
independent CPU work.

## Vector trace defaults

The Image to Vector presets now prioritise a clean foreground and connected
paths:

- **Remove Background is on by default**, including the Balanced, Detailed and
  Photo presets. The tolerance control remains available.
- Default trace: 6 colours, 2000 px working edge, min shape 16 px², curve
  interpolation on and **68% smoothing**.
- Presets scale those numbers; Logo and Line art use stronger smoothing and a
  larger minimum shape.
- **Merge colour layers** folds identical and near-identical fills (CIELAB
  tolerance 3.5) into one editable path layer. The original contour geometry is
  retained; only the draw-call count drops.
- Higher smoothing increases RDP tolerance and softens cubic fitting. Lower it
  for sharp lettering, badges and technical marks.
