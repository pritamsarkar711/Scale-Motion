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
| Parallel jobs | 1 · 2 · 3 | Clamped by the memory profile: Eco allows 1, Balanced 2, Quality 3. |
| Free memory | action | Releases every cached ONNX session and its execution provider. |

Changing the acceleration mode releases cached sessions immediately, so the
old provider cannot keep a GPU allocation alive. Settings shows the active
provider as a badge; compact tool cards omit that badge and the tile-edge copy
so the working controls stay quiet.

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
- Worker-based resampling reports row progress, so the UI advances smoothly
  instead of jumping between passes.
- Below 20% battery while unplugged, cooperative pauses add a short cool-down
  and a batch drops to one worker. `Scheduler.yield()` hands the main thread
  back without a timer clamp, so the job still finishes without pinning the
  CPU/GPU at maximum.
- The vectorizer classifies each distinct RGB value once instead of converting
  every pixel to Lab, and yields on a 10 ms time slice while scanning rows,
  colour masks and contours. The UI stays interactive during a 4 MP trace while
  the resulting geometry stays byte-identical.
- It also merges perceptually identical paint layers before the document
  reaches Vector Studio.

The automated **Vector Generator** uses the same profile for a tighter
trace budget: 1 200 px (Eco), 1 600 px (Balanced) or 2 000 px (Quality), with
one, two or three validation passes. The concept palette is sampled from the
rendered raster, so low-contrast shapes are preserved without raising the trace
edge further.

## Batch processing

The **Media Upscaler** and **Media Background Remover** pages include batch
trays:

1. Drop up to 25 images (JPG, PNG, WebP).
2. Configure the shared model, output size and destination folder.
3. Run the queue. Progress is per image and for the whole queue.
4. Finished files save automatically when a folder is selected, or download
   individually / as a ZIP archive.

Each image uses the same target resolution, detail recovery, matte and colour
settings as the single-image tools. Failed items stay in the tray for a retry;
the rest of the queue continues. A batch cannot start while the single-image
run is active, which prevents two workers from competing for the same model
session and VRAM.

ONNX models are serialised inside a batch because one inference session cannot
safely run two model passes at once. The profile's parallel setting still
applies to the built-in resampling and classical cut-out paths, which are
independent CPU work.

## Background upscaling and destination folders

Media Upscaler runs its single and batch jobs in a module-level session
store rather than a page-local task hook. Leaving the page — for the Models
library, Settings or any other section — or switching between the image and
video tabs does not abort work. The running job keeps decoding, resampling
or running inference, and a compact progress pill links back to the tool from
every route. Source, result, queue and in-flight progress survive route
changes.

The selected output folder is remembered:

- **Browser:** `showDirectoryPicker({ mode: 'readwrite' })`, persisted as a
  directory handle in IndexedDB.
- **Desktop:** the Electron folder dialog, persisted as a path and written
  through a validated IPC handler.
- **Unsupported browser:** files use the normal browser download.

When a folder is chosen, each finished single image or batch item is written
there automatically with collision-safe names. The folder card also shows the
destination path and can be cleared to return to normal downloads.

## Vector trace defaults

The Image to Vector presets now prioritise a clean foreground and connected
paths:

- **Remove Background is on by default**, including the Balanced, Detailed and
  Photo presets. The tolerance control remains available, and switching it off
  keeps the original backdrop in the trace.
- The cut-out flood now keeps the full silhouette. Only the thin anti-aliased
  skin whose colour still matches the backdrop is trimmed, so handles, glasses,
  stems and other one- or two-pixel details are no longer erased. Enclosed
  backdrop holes (letter counters, handle openings) are cleared separately.
- Default trace: 6 colours, 2000 px working edge, min shape 16 px², curve
  interpolation on and **68% smoothing**.
- Presets scale those numbers; Logo and Line art use stronger smoothing, a
  larger minimum shape and **Bridge hairline gaps**.
- **Two corner-preserving Chaikin passes** remove the pixel staircase before
  simplification. A wide-span corner test keeps real letter and logo corners
  sharp. RDP tolerance is tighter than before, so curves receive clean samples
  instead of chunky corners.
- **Bridge hairline gaps** applies a one-pixel morphological closing to each
  colour mask before contour tracing. It bridges broken strokes in scans and
  line art; leave it off for photographic colour regions.
- **Palette seeding** uses weighted farthest-point selection over a 16³ Lab
  histogram instead of plain median cut. Dominant tones still win, but a small
  brand accent (for example black eyes in a mascot) gets its own slot rather
  than being averaged into a neighbouring dark colour.
- A separate blend filter removes near-neutral, light anti-aliasing rims from
  the palette. That eliminates the grey halo layer around line art while
  keeping tinted interior highlights.
- **Merge colour layers** folds identical and near-identical fills (CIELAB
  tolerance 3.5) into one editable path layer. The original contour geometry is
  retained; only the draw-call count drops.
- Higher smoothing increases the number of de-staircasing passes and the
  corner angle that survives. Lower it for sharp lettering, badges and
  technical marks.

## Studio drag isolation

The editor used to rebuild every layer path and update React state on each
pointer move. A drag now writes a `transform` attribute to the selected SVG
node only, commits one `VectorShape` edit when the pointer lifts, and records a
single undo snapshot. Thumbnails are memoised per layer, selection bounds are
computed only for the selected path, and keyboard shortcuts are registered once.
Autosave is skipped while dragging and runs in an idle callback afterwards, so
serialising a large document cannot interrupt the gesture.
