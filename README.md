# Scalmo for Windows

[Scalmo](https://scalmo.vercel.app) for Windows: upscale images and
video, cut out backgrounds, render HTML to JPG/PNG/MP4/EPS/SVG, generate motion
clips and produce editable vector artwork. Everything runs locally: models are
downloaded on demand, inference happens on the device, and exports never leave
the machine.

The repository is `Scale-Motion`; the product and the licence desk are both
**Scalmo**.

Built with Electron, React 19, TypeScript and Vite.

## Tools

| Group | Tools |
| --- | --- |
| Enhance | Media Upscaler (image · video) · Media Background Remover (image · video) |
| Render | HTML Renderer (JPG · PNG · MP4 · EPS · SVG · batch) |
| Generate | Motion Generator · Photo to Video · Backgrounds |
| Vector | Vector Generator (SVG · EPS · AI) · Image to Vector · Vector Studio |
| Studio | Metadata Generator · Model library · Settings · Subscription |

Output ceilings: images to 16K, video to 8K, vector files are resolution
independent. The HTML Renderer detects the document aspect ratio automatically.

One HTML Renderer page covers the JPG, PNG, MP4, EPS and SVG outputs plus the
Pro Batch Render queue, and they share a single source document and one daily
allowance.

The Vector Generator runs one automated concept → raster → trace → validation
pipeline and writes the same artwork as SVG, EPS and AI. It selects an
open-source concept profile, traces clean paths and checks complexity and colour
accuracy before export. See
[docs/vector-pipeline.md](docs/vector-pipeline.md).

Image upscaling, video upscaling, background removal and tracing share hardware
acceleration, memory profiles and bounded batch queues. Media Upscaler and
Media Background Remover can process up to 25 images per batch and save a ZIP. See
[docs/performance-and-batch.md](docs/performance-and-batch.md).

The Metadata Generator writes one authored record per image and checks it against
the six submission rules stock portals ask for before it is exported. See
[docs/microstock-metadata.md](docs/microstock-metadata.md).

An icon prompt can ask for a family: 12, 24, 50 or 100 monoline marks from one
subject pool, drawn on one lattice with one stroke weight and kept inside the
same export budgets as a single artwork. See
[docs/icon-families.md](docs/icon-families.md).

## Requirements

- **Windows 10/11** (x64) for the installer. macOS and Linux packages are
  configured as well.
- Node 22 and npm for development.
- Optional: an API key from Google AI Studio, OpenAI, Anthropic, NVIDIA NIM,
  OpenRouter, Mistral, GLM or DeepSeek for the Metadata Generator. Free
  accounts bring their own key; paid plans use the server managed Full Model
  catalogue.
- The interface uses two colours only (ink on paper), IBM Plex Sans/Mono and a
  single Lucide-based icon set.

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

- **rembg** matting models (Apache-2.0 / MIT): U²-Net, ISNet, Silueta, BiRefNet
- **Real-ESRGAN** and **Real-CUGAN** ncnn engine packs (BSD-3 / MIT) for GPU
  upscaling of images and video
- **Upscayl custom models**: Nomos, LSDIR, HFA2k, NMKD, uniscale (licences
  flagged individually)

Models are stored under the OS user-data folder and can be removed at any time.
Bundled runtimes keep working offline; ONNX models run on WebGPU through
onnxruntime-web with a WASM fallback.

## Plans, accounts and the licence desk

Scalmo is sold as **Scalmo**: one key, one Windows PC, one account. The website at <https://scalmo.vercel.app> is the storefront and account desk only: `/` for plans and features, `/auth` for sign-in, and `/account` for the download room, licence and password controls. The studio itself runs only in the Windows desktop app. Keys are paid by bKash
or Nagad and issued from the in-app admin desk.

| Plan | Price | Studio |
| --- | --- | --- |
| Free | ৳0 | local Enhance tools, Image to Vector, HTML and generators at 5 runs per day, 2K images and 2K video, own metadata key |
| Starter | ৳99 / month | every tool, no daily caps, 4K video, 8K images, Full Model |
| Pro | ৳249 / month | everything in Starter, 8K video, 16K images, every premium model |

Lifetime (`LF`) is an admin-granted entitlement only. It is deliberately absent
from the storefront, plan cards and customer pricing because model inference
has a real per-use cost.

- **Sign in / Register / Forgot password** are Supabase Auth on the shared
  Scalmo project. Reset links return to `/#/auth?mode=reset` and exchange the
  PKCE code for a new password. Until the project has SMTP, the Auth screen
  shows the WhatsApp fallback. Plans come from `scalmo_check_entitlement()`,
  never from the client.
- **Activation** claims a `SCALMO-XXXX-XXXX-XXXX` key for the signed in account.
- **Two-factor** step-up is supported: an authenticator can be attached under
  Plan, and a code is required when the desk asks for one.
- **Admin desk** (`Plan → Admin desk`, owner account only) mints and cancels
  keys, lists accounts, holds accounts, clears lost authenticators
  and shows the moderation log.
- **Offline licences** (`SM1.…`, Ed25519) still work when
  `VITE_LICENSE_PUBLIC_KEY` is set.

The backend contract, the plan codes and the current auth settings are documented
in [`supabase/README.md`](./supabase/README.md).

### Environment

The Scalmo desk is compiled in, so no `.env` is needed. Copy `.env.example` only
to point a build at another project. Empty values fall back to the built-in desk; the QA harness sets `VITE_SUPABASE_OFFLINE=1`.

| Variable | Purpose |
| --- | --- |
| `VITE_SUPABASE_URL` | `https://dgqnpppmktapvubqdaau.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | publishable key (safe to ship; never the service key) |
| `VITE_RESET_URL` | where password-reset links land |
| `VITE_LICENSE_PUBLIC_KEY` | public half of the offline Ed25519 key |

The renderer never holds a service key, and every plan change is decided inside a
`SECURITY DEFINER` database function.

Scalmo is proprietary software. See [LICENSE](./LICENSE). Generated output
belongs to the user; third-party model weights remain under their own licences.

## Project layout

```
electron/          main process, preload bridge, engine runner
src/engine/        image, resample, ONNX, matting, HTML, vector, video, motion
src/components/    design system, icon set, tool toolkit
src/pages/         onboarding, auth, dashboard, 17 tool pages, settings
src/data/models.ts model catalogue and engine packs
docs/              vector pipeline, performance profiles, microstock rules, icon families
scripts/qa/        design, token, registry and engine checks
supabase/          the Scalmo licence desk contract and auth notes
resources/         application icon
```
