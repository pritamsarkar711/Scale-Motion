# Scale Motion

A professional desktop studio for Windows: upscale images and video, cut out
backgrounds, render HTML to JPG/PNG/MP4/EPS, generate motion clips and produce
editable vector artwork. Everything runs locally — models are downloaded on
demand, inference happens on the device, and exports never leave the machine.

Built with Electron, React 19, TypeScript and Vite.

## Tools

| Group | Tools |
| --- | --- |
| Enhance | Image Upscaler · Video Upscaler · Image Background Remover · Video Background Remover |
| Render | HTML → JPG · HTML → PNG · HTML → MP4 · HTML → EPS |
| Generate | Motion Video Generator · Image to Motion · Background Image Generator |
| Vector | EPS File Generator · SVG File Generator · AI File Generator |
| Studio | Metadata Generator · Model library · Settings · Subscription |

Output ceilings: images to 16K, video to 8K, vector files are resolution
independent. HTML tools detect the document aspect ratio automatically.

## Requirements

- **Windows 10/11** (x64) for the installer. macOS and Linux packages are
  configured as well.
- Node 22 and npm for development.
- Optional: an API key from Google AI Studio, NVIDIA NIM or OpenRouter for the
  Metadata Generator. Without a key the offline metadata writer still produces
  50 keywords.

## Development

```bash
npm install
npm run dev          # Vite renderer + Electron window
npm run dev:web      # renderer only, in a browser
npm run typecheck
npm run test         # design, token, registry and engine QA
npm run build        # production renderer bundle
```

## Packaging

```bash
npm run dist:win     # NSIS installer + portable EXE in release/
npm run pack         # unpacked app for a quick smoke test
```

Releases are published by GitHub Actions: push a tag such as `v1.0.1` and the
workflow in `.github/workflows/release.yml` builds the Windows installer,
generates the electron-updater manifest and attaches both to the GitHub
Release. The app then updates itself from that release channel.

### Code signing

Unsigned installers show "Unknown Publisher" and may trigger SmartScreen. The
publisher name is embedded in the executable resources (`publisherName` in
`electron-builder.yml`), which is as far as that goes without a certificate.
Removing the warning entirely requires an OV or EV code-signing certificate;
add it to the workflow as `WIN_CSC_LINK` (base64 `.pfx`) and `WIN_CSC_KEY_PASSWORD`
and electron-builder will sign automatically. Reputation still accrues over
time with Microsoft.

## Model library

The in-app model library lists only models that are cleared for commercial use,
with the licence shown before install. Weights are streamed from their original
publishers and verified by size and SHA-256 where published:

- **rembg** matting models (Apache-2.0 / MIT) — U²-Net, ISNet, Silueta, BiRefNet
- **Real-ESRGAN** and **Real-CUGAN** ncnn engine packs (BSD-3 / MIT) for GPU
  upscaling of images and video
- **Upscayl custom models** — Nomos, LSDIR, HFA2k, NMKD, uniscale (licences
  flagged individually)

Models are stored under the OS user-data folder and can be removed at any time.
Bundled runtimes keep working offline; ONNX models run on WebGPU through
onnxruntime-web with a WASM fallback.

## Licensing

Scale Motion is proprietary software. See [LICENSE](./LICENSE). The licence
prohibits redistribution, reverse engineering and circumvention of plan checks.
Generated output belongs to the user; third-party model weights remain under
their own licences.

To enable cloud accounts and server-side plans, follow
[`supabase/README.md`](./supabase/README.md).

## Project layout

```
electron/          main process, preload bridge, engine runner
src/engine/        image, resample, ONNX, matting, HTML, vector, video, motion
src/components/    design system, icon set, tool toolkit
src/pages/         onboarding, auth, dashboard, 15 tool pages, settings
src/data/models.ts model catalogue and engine packs
scripts/qa/        design, token, registry and engine checks
supabase/          schema for cloud accounts
resources/         application icon
```
