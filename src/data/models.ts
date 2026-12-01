/**
 * Model catalogue.
 *
 * Rules applied when this list was compiled:
 *  - only models whose licence permits commercial output are listed as
 *    "commercial"; anything ambiguous is flagged "check" and hidden behind an
 *    explicit warning in the manager;
 *  - non-commercial weights (for example BRIA RMBG 2.0) are deliberately not
 *    offered, even though rembg publishes them;
 *  - every download is a direct HTTPS asset that the app verifies on install.
 *
 * Runtime notes
 *  - `classical` runs in-app on Float32 buffers (no download, always available)
 *  - `onnx` runs through onnxruntime-web (WASM / WebGPU)
 *  - `ncnn` runs through an optional Vulkan engine pack (GPU, Windows/macOS/Linux)
 */

export type ModelCategory = 'image-upscale' | 'video-upscale' | 'image-bg' | 'video-bg';
export type ModelRuntime = 'classical' | 'onnx' | 'ncnn';
export type ModelTier = 'free' | 'pro';
export type CommercialStatus = 'permissive' | 'check';

export interface RemoteFile {
  url: string;
  fileName: string;
  sizeMB?: number;
}

export interface ModelSpec {
  id: string;
  name: string;
  family: string;
  vendor: string;
  category: ModelCategory;
  runtime: ModelRuntime;
  tier: ModelTier;
  license: string;
  commercial: CommercialStatus;
  scale: number;
  sizeMB: number;
  quality: number;
  speed: number;
  notes: string;
  /** For ncnn models: which engine pack provides the runner. */
  engineId?: 'realesrgan-ncnn' | 'realcugan-ncnn';
  /** For ncnn models shipped inside the engine pack. */
  bundled?: boolean;
  /** Weight basename the ncnn engine resolves (defaults to the model id). */
  engineModel?: string;
  /** Remote weight files (onnx) or .param/.bin pairs (ncnn). */
  files?: RemoteFile[];
  /** ONNX segmentation input size. */
  inputSize?: number;
  /** Which output tensor index to read (segmentation models). */
  outputIndex?: number;
  /** Preferred preprocessing mean/scale when the model expects 0-255. */
  range?: '0-1' | '0-255';
  /** Tag used by the UI for filtering. */
  tags: string[];
  homepage?: string;
  /** Highest output the tool will produce with this model, for guidance. */
  maxOutput?: string;
}

const REMBG = 'https://github.com/danielgatis/rembg/releases/download/v0.0.0';
/** GitHub release assets carry no CORS headers, so browser installs use this
 * byte-for-byte mirror for the U²-Net / IS-Net family. */
const REMBG_WEB = 'https://huggingface.co/tomjackson2023/rembg/resolve/main';
const REMBG_WEB_FILES = new Set([
  'isnet-general-use.onnx',
  'isnet-anime.onnx',
  'silueta.onnx',
  'u2net.onnx',
  'u2netp.onnx',
  'u2net_human_seg.onnx',
  'u2net_cloth_seg.onnx',
]);
const UPSCAYL = 'https://github.com/upscayl/custom-models/raw/main/models';
const REALESRGAN_ZIP =
  'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip';
const REALCUGAN_ZIP =
  'https://github.com/nihui/realcugan-ncnn-vulkan/releases/download/20220728/realcugan-ncnn-vulkan-20220728-windows.zip';

export const ENGINE_PACKS = [
  {
    id: 'realesrgan-ncnn',
    name: 'Real-ESRGAN Vulkan engine',
    vendor: 'xinntao',
    version: '20220424',
    sizeMB: 45.5,
    license: 'BSD-3-Clause',
    url: REALESRGAN_ZIP,
    homepage: 'https://github.com/xinntao/Real-ESRGAN',
    notes: 'GPU runner for the Real-ESRGAN family on Windows, Linux and macOS.',
    platforms: ['win32', 'linux', 'darwin'],
    variants: {
      win32: REALESRGAN_ZIP,
      linux:
        'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-ubuntu.zip',
      darwin:
        'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-macos.zip',
    },
  },
  {
    id: 'realcugan-ncnn',
    name: 'Real-CUGAN Vulkan engine',
    vendor: 'nihui',
    version: '20220728',
    sizeMB: 46,
    license: 'MIT',
    url: REALCUGAN_ZIP,
    homepage: 'https://github.com/nihui/realcugan-ncnn-vulkan',
    notes: 'Anime-focused super-resolution with conservative denoise levels.',
    platforms: ['win32', 'linux', 'darwin'],
    variants: {
      win32: REALCUGAN_ZIP,
      linux:
        'https://github.com/nihui/realcugan-ncnn-vulkan/releases/download/20220728/realcugan-ncnn-vulkan-20220728-ubuntu.zip',
      darwin:
        'https://github.com/nihui/realcugan-ncnn-vulkan/releases/download/20220728/realcugan-ncnn-vulkan-20220728-macos.zip',
    },
  },
] as const;

/* ------------------------------------------------------------------ image */

const IMAGE_CLASSICAL: ModelSpec[] = [
  {
    id: 'sm-lanczos3',
    name: 'Lanczos 3 Studio',
    family: 'Scalmo',
    vendor: 'scalemotion',
    category: 'image-upscale',
    runtime: 'classical',
    tier: 'free',
    license: 'Proprietary (built in)',
    commercial: 'permissive',
    scale: 2,
    sizeMB: 0,
    quality: 4,
    speed: 5,
    notes: 'Windowed-sinc resampling with ringing control. Neutral, sharp, artefact-free.',
    tags: ['built-in', 'photography', 'fast'],
    maxOutput: '16K',
  },
  {
    id: 'sm-mitchell',
    name: 'Mitchell Detail',
    family: 'Scalmo',
    vendor: 'scalemotion',
    category: 'image-upscale',
    runtime: 'classical',
    tier: 'free',
    license: 'Proprietary (built in)',
    commercial: 'permissive',
    scale: 2,
    sizeMB: 0,
    quality: 4,
    speed: 5,
    notes: 'B-spline/Catmull-Rom blend. Softer edges, excellent for gradients and skin.',
    tags: ['built-in', 'portrait', 'fast'],
    maxOutput: '16K',
  },
  {
    id: 'sm-catmull',
    name: 'Catmull-Rom Crisp',
    family: 'Scalmo',
    vendor: 'scalemotion',
    category: 'image-upscale',
    runtime: 'classical',
    tier: 'free',
    license: 'Proprietary (built in)',
    commercial: 'permissive',
    scale: 2,
    sizeMB: 0,
    quality: 4,
    speed: 5,
    notes: 'Interpolating cubic with light edge micro-contrast. Punchy product shots.',
    tags: ['built-in', 'product', 'fast'],
    maxOutput: '16K',
  },
  {
    id: 'sm-anime-edge',
    name: 'Anime Edge Guard',
    family: 'Scalmo',
    vendor: 'scalemotion',
    category: 'image-upscale',
    runtime: 'classical',
    tier: 'free',
    license: 'Proprietary (built in)',
    commercial: 'permissive',
    scale: 2,
    sizeMB: 0,
    quality: 4,
    speed: 4,
    notes: 'Edge-directed resampling that keeps line art solid and flat colour clean.',
    tags: ['built-in', 'illustration', 'vector art'],
    maxOutput: '16K',
  },
];

const SWIN2SR: ModelSpec[] = [
  {
    id: 'swin2sr-lightweight-x2',
    name: 'Swin2SR Lightweight x2',
    family: 'Swin2SR',
    vendor: 'huggingface',
    category: 'image-upscale',
    runtime: 'onnx',
    tier: 'free',
    license: 'Apache-2.0',
    commercial: 'permissive',
    scale: 2,
    sizeMB: 96,
    quality: 4,
    speed: 4,
    notes: 'Transformer super-resolution tuned for a small memory footprint.',
    tags: ['transformer', 'balanced'],
    files: [
      {
        url: 'https://huggingface.co/Xenova/swin2SR-lightweight-x2-64/resolve/main/onnx/model_quantized.onnx',
        fileName: 'swin2sr-lightweight-x2.onnx',
      },
    ],
    homepage: 'https://huggingface.co/Xenova/swin2SR-lightweight-x2-64',
    maxOutput: '8K',
  },
  {
    id: 'swin2sr-classical-x2',
    name: 'Swin2SR Classical x2',
    family: 'Swin2SR',
    vendor: 'huggingface',
    category: 'image-upscale',
    runtime: 'onnx',
    tier: 'free',
    license: 'Apache-2.0',
    commercial: 'permissive',
    scale: 2,
    sizeMB: 132,
    quality: 5,
    speed: 3,
    notes: 'Excellent on clean photography, scans and renders. Very low artefact rate.',
    tags: ['transformer', 'photography', 'reference'],
    files: [
      {
        url: 'https://huggingface.co/Xenova/swin2SR-classical-sr-x2-64/resolve/main/onnx/model_quantized.onnx',
        fileName: 'swin2sr-classical-x2.onnx',
      },
    ],
    homepage: 'https://huggingface.co/Xenova/swin2SR-classical-sr-x2-64',
    maxOutput: '8K',
  },
  {
    id: 'swin2sr-classical-x4',
    name: 'Swin2SR Classical x4',
    family: 'Swin2SR',
    vendor: 'huggingface',
    category: 'image-upscale',
    runtime: 'onnx',
    tier: 'free',
    license: 'Apache-2.0',
    commercial: 'permissive',
    scale: 4,
    sizeMB: 152,
    quality: 5,
    speed: 2,
    notes: 'Four-times transformer upscale with faithful texture reconstruction.',
    tags: ['transformer', 'photography'],
    files: [
      {
        url: 'https://huggingface.co/Xenova/swin2SR-classical-sr-x4-64/resolve/main/onnx/model_quantized.onnx',
        fileName: 'swin2sr-classical-x4.onnx',
      },
    ],
    homepage: 'https://huggingface.co/Xenova/swin2SR-classical-sr-x4-64',
    maxOutput: '8K',
  },
  {
    id: 'swin2sr-realworld-x4',
    name: 'Swin2SR Real-World x4',
    family: 'Swin2SR',
    vendor: 'huggingface',
    category: 'image-upscale',
    runtime: 'onnx',
    tier: 'free',
    license: 'Apache-2.0',
    commercial: 'permissive',
    scale: 4,
    sizeMB: 152,
    quality: 5,
    speed: 2,
    notes: 'Restores compressed, soft or upscaled source images with BSRGAN training.',
    tags: ['transformer', 'restoration'],
    files: [
      {
        url: 'https://huggingface.co/Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr/resolve/main/onnx/model_quantized.onnx',
        fileName: 'swin2sr-realworld-x4.onnx',
      },
    ],
    homepage: 'https://huggingface.co/Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr',
    maxOutput: '8K',
  },
];

function ncnnModel(
  id: string,
  name: string,
  options: Partial<ModelSpec> & { files?: RemoteFile[] },
): ModelSpec {
  return {
    id,
    name,
    family: 'Real-ESRGAN',
    vendor: 'github',
    category: 'image-upscale',
    runtime: 'ncnn',
    tier: 'free',
    license: 'BSD-3-Clause',
    commercial: 'permissive',
    scale: 4,
    sizeMB: 34,
    quality: 5,
    speed: 4,
    engineId: 'realesrgan-ncnn',
    notes: '',
    tags: ['gpu', 'esrgan'],
    maxOutput: '8K',
    ...options,
  };
}

const NCNN_IMAGE: ModelSpec[] = [
  ncnnModel('realesrgan-x4plus', 'Real-ESRGAN x4plus', {
    bundled: true,
    scale: 4,
    sizeMB: 64,
    tier: 'pro',
    quality: 5,
    speed: 3,
    notes: 'The reference general-purpose model. Strong detail recovery on photographs.',
    tags: ['gpu', 'photography', 'pro'],
  }),
  ncnnModel('realesrgan-x4plus-anime', 'Real-ESRGAN x4plus Anime', {
    bundled: true,
    scale: 4,
    sizeMB: 18,
    quality: 5,
    speed: 5,
    notes: 'Six-block anime model. Clean lines, no texture hallucination on flat colour.',
    tags: ['gpu', 'illustration', 'anime'],
  }),
  ncnnModel('realesr-general-x4v3', 'RealESR General x4 v3', {
    family: 'RealESR',
    scale: 4,
    sizeMB: 5,
    quality: 4,
    speed: 5,
    notes: 'Compact general model. Very fast, sensible default for batches.',
    tags: ['gpu', 'fast'],
    files: [
      { url: `${UPSCAYL}/RealESRGAN_General_x4_v3.param`, fileName: 'realesr-general-x4v3.param', sizeMB: 0.1 },
      { url: `${UPSCAYL}/RealESRGAN_General_x4_v3.bin`, fileName: 'realesr-general-x4v3.bin', sizeMB: 2.4 },
    ],
  }),
  ncnnModel('realesr-general-wdn-x4v3', 'RealESR General WDN x4 v3', {
    family: 'RealESR',
    scale: 4,
    sizeMB: 5,
    quality: 4,
    speed: 5,
    notes: 'Denoise-weighted variant. Good for grainy or low-light sources.',
    tags: ['gpu', 'denoise'],
    files: [
      { url: `${UPSCAYL}/RealESRGAN_General_WDN_x4_v3.param`, fileName: 'realesr-general-wdn-x4v3.param', sizeMB: 0.1 },
      { url: `${UPSCAYL}/RealESRGAN_General_WDN_x4_v3.bin`, fileName: 'realesr-general-wdn-x4v3.bin', sizeMB: 2.4 },
    ],
  }),
  ncnnModel('4xNomos8kSC', '4x Nomos 8K', {
    family: 'Nomos',
    license: 'CC-BY-4.0',
    scale: 4,
    sizeMB: 34,
    quality: 5,
    speed: 3,
    tier: 'pro',
    notes: 'Checkerboard-suppressing ESRGAN trained on a mixed corpus. Rich texture.',
    tags: ['gpu', 'photography', 'texture', 'pro'],
    files: [
      { url: `${UPSCAYL}/4xNomos8kSC.param`, fileName: '4xNomos8kSC.param' },
      { url: `${UPSCAYL}/4xNomos8kSC.bin`, fileName: '4xNomos8kSC.bin', sizeMB: 33.4 },
    ],
  }),
  ncnnModel('4xLSDIRplusC', '4x LSDIR plus', {
    family: 'LSDIR',
    license: 'CC-BY-4.0',
    scale: 4,
    sizeMB: 34,
    quality: 5,
    speed: 3,
    notes: 'Natural detail with restrained sharpening. Excellent for stock photography.',
    tags: ['gpu', 'photography'],
    files: [
      { url: `${UPSCAYL}/4xLSDIRplusC.param`, fileName: '4xLSDIRplusC.param' },
      { url: `${UPSCAYL}/4xLSDIRplusC.bin`, fileName: '4xLSDIRplusC.bin', sizeMB: 33.4 },
    ],
  }),
  ncnnModel('4xLSDIRCompactC3', '4x LSDIR Compact', {
    family: 'LSDIR',
    license: 'CC-BY-4.0',
    scale: 4,
    sizeMB: 1.3,
    quality: 4,
    speed: 5,
    notes: 'Tiny model with surprising quality. Ideal for video frame batches.',
    tags: ['gpu', 'fast', 'video'],
    files: [
      { url: `${UPSCAYL}/4xLSDIRCompactC3.param`, fileName: '4xLSDIRCompactC3.param' },
      { url: `${UPSCAYL}/4xLSDIRCompactC3.bin`, fileName: '4xLSDIRCompactC3.bin', sizeMB: 1.2 },
    ],
  }),
  ncnnModel('4xHFA2k', '4x HFA 2K', {
    family: 'HFA',
    license: 'CC-BY-4.0',
    scale: 4,
    sizeMB: 34,
    quality: 5,
    speed: 3,
    notes: 'Sharp reconstruction model tuned for illustration and renders.',
    tags: ['gpu', 'illustration'],
    files: [
      { url: `${UPSCAYL}/4xHFA2k.param`, fileName: '4xHFA2k.param' },
      { url: `${UPSCAYL}/4xHFA2k.bin`, fileName: '4xHFA2k.bin', sizeMB: 33.4 },
    ],
  }),
  ncnnModel('uniscale_restore', 'UniScale Restore', {
    family: 'UniScale',
    license: 'CC-BY-4.0',
    scale: 4,
    sizeMB: 34,
    quality: 5,
    speed: 3,
    notes: 'Restoration-first model. Removes compression damage before it sharpens.',
    tags: ['gpu', 'restoration'],
    files: [
      { url: `${UPSCAYL}/uniscale_restore.param`, fileName: 'uniscale_restore.param' },
      { url: `${UPSCAYL}/uniscale_restore.bin`, fileName: 'uniscale_restore.bin', sizeMB: 33.4 },
    ],
  }),
  ncnnModel('4x_NMKD-Siax_200k', '4x NMKD Siax', {
    family: 'NMKD',
    license: 'Check model card',
    commercial: 'check',
    scale: 4,
    sizeMB: 67,
    quality: 5,
    speed: 3,
    notes: 'Community favourite for clean photos. Confirm the model card licence before commercial use.',
    tags: ['gpu', 'community'],
    files: [
      { url: `${UPSCAYL}/4x_NMKD-Siax_200k.param`, fileName: '4x_NMKD-Siax_200k.param' },
      { url: `${UPSCAYL}/4x_NMKD-Siax_200k.bin`, fileName: '4x_NMKD-Siax_200k.bin', sizeMB: 66.8 },
    ],
  }),
  ncnnModel('4x_NMKD-Superscale-SP_178000_G', '4x NMKD Superscale SP', {
    family: 'NMKD',
    license: 'Check model card',
    commercial: 'check',
    scale: 4,
    sizeMB: 67,
    quality: 5,
    speed: 3,
    notes: 'Popular for fine texture. Confirm the model card licence before commercial use.',
    tags: ['gpu', 'community'],
    files: [
      {
        url: `${UPSCAYL}/4x_NMKD-Superscale-SP_178000_G.param`,
        fileName: '4x_NMKD-Superscale-SP_178000_G.param',
      },
      {
        url: `${UPSCAYL}/4x_NMKD-Superscale-SP_178000_G.bin`,
        fileName: '4x_NMKD-Superscale-SP_178000_G.bin',
        sizeMB: 66.8,
      },
    ],
  }),
  {
    ...ncnnModel('realesr-animevideov3-x2', 'RealESR Anime Video x2', {
      family: 'RealESR',
      engineId: 'realesrgan-ncnn',
      scale: 2,
      sizeMB: 1.3,
      quality: 4,
      speed: 5,
      notes: 'Frame-friendly model for animation and illustration sequences.',
      tags: ['gpu', 'video', 'anime'],
      files: [
        { url: `${UPSCAYL}/realesr-animevideov3-x2.param`, fileName: 'realesr-animevideov3-x2.param' },
        { url: `${UPSCAYL}/realesr-animevideov3-x2.bin`, fileName: 'realesr-animevideov3-x2.bin', sizeMB: 1.2 },
      ],
    }),
    category: 'video-upscale',
  },
  {
    ...ncnnModel('realesr-animevideov3-x4', 'RealESR Anime Video x4', {
      family: 'RealESR',
      engineId: 'realesrgan-ncnn',
      scale: 4,
      sizeMB: 1.3,
      quality: 4,
      speed: 5,
      notes: 'Four-times anime video model with temporal stability.',
      tags: ['gpu', 'video', 'anime'],
      files: [
        { url: `${UPSCAYL}/realesr-animevideov3-x4.param`, fileName: 'realesr-animevideov3-x4.param' },
        { url: `${UPSCAYL}/realesr-animevideov3-x4.bin`, fileName: 'realesr-animevideov3-x4.bin', sizeMB: 1.2 },
      ],
    }),
    category: 'video-upscale',
  },
];

const CUGAN: ModelSpec[] = [
  {
    id: 'realcugan-pro',
    name: 'Real-CUGAN Pro',
    family: 'Real-CUGAN',
    vendor: 'github',
    category: 'image-upscale',
    runtime: 'ncnn',
    tier: 'free',
    license: 'MIT',
    commercial: 'permissive',
    scale: 2,
    sizeMB: 46,
    quality: 5,
    speed: 4,
    engineId: 'realcugan-ncnn',
    bundled: true,
    notes: 'Anime specialist with selectable denoise. Keeps line weight intact.',
    tags: ['gpu', 'anime'],
    maxOutput: '8K',
  },
  {
    id: 'realcugan-se',
    name: 'Real-CUGAN SE',
    family: 'Real-CUGAN',
    vendor: 'github',
    category: 'image-upscale',
    runtime: 'ncnn',
    tier: 'free',
    license: 'MIT',
    commercial: 'permissive',
    scale: 2,
    sizeMB: 46,
    quality: 4,
    speed: 5,
    engineId: 'realcugan-ncnn',
    bundled: true,
    notes: 'Faster CUGAN variant for large illustration batches.',
    tags: ['gpu', 'anime'],
    maxOutput: '8K',
  },
];

/* ------------------------------------------------------------- background */

function bgModel(
  id: string,
  name: string,
  file: string,
  sizeMB: number,
  options: Partial<ModelSpec> & Pick<ModelSpec, 'inputSize' | 'license' | 'quality' | 'notes'>,
): ModelSpec {
  return {
    id,
    name,
    family: 'rembg',
    vendor: 'github',
    category: 'image-bg',
    runtime: 'onnx',
    tier: 'free',
    commercial: 'permissive',
    scale: 1,
    sizeMB,
    speed: 3,
    tags: ['matting', 'alpha'],
    files: [{ url: REMBG_WEB_FILES.has(file) ? `${REMBG_WEB}/${file}` : `${REMBG}/${file}`, fileName: `${id}.onnx`, sizeMB }],
    homepage: 'https://github.com/danielgatis/rembg',
    ...options,
  };
}

const IMAGE_BG_CLASSICAL: ModelSpec[] = [
  {
    id: 'sm-instant-cutout',
    name: 'Instant Cut-out',
    family: 'Scalmo',
    vendor: 'scalemotion',
    category: 'image-bg',
    runtime: 'classical',
    tier: 'free',
    license: 'Proprietary (built in)',
    commercial: 'permissive',
    scale: 1,
    sizeMB: 0,
    quality: 3,
    speed: 5,
    notes: 'Runs instantly on-device: border-aware flood fill plus guided edge refinement. Best on studio, product and plain backgrounds.',
    tags: ['built-in', 'instant', 'no download'],
  },
];

const BG_MODELS: ModelSpec[] = [
  bgModel('isnet-general-use', 'ISNet General Use', 'isnet-general-use.onnx', 178.6, {
    inputSize: 1024,
    license: 'Apache-2.0',
    quality: 5,
    notes: 'Highly precise general matting. Strong on hair, fur, foliage and glass edges.',
    tier: 'free',
    tags: ['general', 'hair', 'precise'],
  }),
  bgModel('u2net', 'U2Net', 'u2net.onnx', 176, {
    inputSize: 320,
    license: 'Apache-2.0',
    quality: 4,
    notes: 'The reliable baseline. Fast, predictable, good on clear subjects.',
    tags: ['general', 'fast'],
  }),
  bgModel('u2netp', 'U2Net Lite', 'u2netp.onnx', 4.6, {
    inputSize: 320,
    license: 'Apache-2.0',
    quality: 3,
    speed: 5,
    notes: '4 MB model for previews and low-memory machines.',
    tags: ['general', 'tiny'],
  }),
  bgModel('silueta', 'Silueta', 'silueta.onnx', 44.2, {
    inputSize: 320,
    license: 'Apache-2.0',
    quality: 4,
    speed: 5,
    notes: 'Small, fast and clean on single subjects. Excellent value.',
    tags: ['general', 'balanced'],
  }),
  bgModel('u2net-human-seg', 'U2Net Human Segmentation', 'u2net_human_seg.onnx', 176, {
    inputSize: 320,
    license: 'Apache-2.0',
    quality: 4,
    notes: 'Tuned for people. Pairs with portrait refinement.',
    tags: ['people', 'portrait'],
  }),
  bgModel('u2net-portrait-matting', 'U2Net Portrait Matting', 'u2net-portrait-matting.onnx', 176, {
    inputSize: 512,
    license: 'Apache-2.0',
    quality: 4,
    notes: 'Soft alpha for hair and shoulders in portraits.',
    tags: ['people', 'portrait', 'matting'],
  }),
  bgModel('isnet-anime', 'ISNet Anime', 'isnet-anime.onnx', 176.1, {
    inputSize: 1024,
    license: 'Apache-2.0',
    quality: 5,
    notes: 'Precise cut-out for illustration, manga and 2D characters.',
    tags: ['anime', 'illustration'],
  }),
  bgModel('u2net-cloth-seg', 'U2Net Cloth Segmentation', 'u2net_cloth_seg.onnx', 176.2, {
    inputSize: 768,
    license: 'Apache-2.0',
    quality: 4,
    notes: 'Upper body, lower body and full-body garment masks.',
    tags: ['fashion', 'garment'],
  }),
  bgModel('birefnet-lite', 'BiRefNet General (lite)', 'BiRefNet-general-bb_swin_v1_tiny-epoch_232.onnx', 224, {
    inputSize: 1024,
    license: 'MIT',
    quality: 5,
    notes: 'Bilateral reference network. Best-in-class edges at a workable size.',
    tier: 'pro',
    tags: ['general', 'birefnet', 'pro'],
  }),
  bgModel('birefnet-general', 'BiRefNet General HR', 'BiRefNet-general-epoch_244.onnx', 972.7, {
    inputSize: 1024,
    license: 'MIT',
    quality: 5,
    speed: 2,
    notes: 'The full BiRefNet. Highest fidelity mattes for commercial deliverables.',
    tier: 'pro',
    tags: ['general', 'birefnet', 'pro', 'max quality'],
  }),
  bgModel('birefnet-portrait', 'BiRefNet Portrait HR', 'BiRefNet-portrait-epoch_150.onnx', 972.7, {
    inputSize: 1024,
    license: 'MIT',
    quality: 5,
    speed: 2,
    notes: 'Portrait-tuned BiRefNet. Individual hair strands survive.',
    tier: 'pro',
    tags: ['people', 'birefnet', 'pro'],
  }),
  bgModel('birefnet-hr', 'BiRefNet HR Matting', 'BiRefNet_HR-matting-epoch_135.onnx', 1098.9, {
    inputSize: 2048,
    license: 'MIT',
    quality: 5,
    speed: 1,
    notes: 'High-resolution matting pass. Use for print and large canvas.',
    tier: 'pro',
    tags: ['matting', 'birefnet', 'pro', 'hr'],
  }),
  bgModel('birefnet-hr-general', 'BiRefNet HR General', 'BiRefNet_HR-general-epoch_130.onnx', 1048, {
    inputSize: 1024,
    license: 'MIT',
    quality: 5,
    speed: 1,
    notes: 'Full-resolution general matte. The cleanest edge detail in the list.',
    tier: 'pro',
    tags: ['general', 'birefnet', 'pro', 'max quality'],
  }),
  bgModel('birefnet-dynamic', 'BiRefNet Dynamic', 'BiRefNet_dynamic-1024x1024.onnx', 927.4, {
    inputSize: 1024,
    license: 'MIT',
    quality: 5,
    speed: 2,
    notes: 'Dynamic-resolution matting that adapts to the subject and scene.',
    tier: 'pro',
    tags: ['general', 'birefnet', 'pro', 'dynamic'],
  }),
  bgModel('birefnet-massive', 'BiRefNet Massive', 'BiRefNet-massive-TR_DIS5K_TR_TEs-epoch_420.onnx', 927.6, {
    inputSize: 1024,
    license: 'MIT',
    quality: 5,
    speed: 1,
    notes: 'Largest general matte, trained on the broadest mixed corpus.',
    tier: 'pro',
    tags: ['general', 'birefnet', 'pro'],
  }),
];

/* ------------------------------------------------------------------ video */

function videoNcnn(
  id: string,
  name: string,
  engineModel: string,
  sizeMB: number,
  options: {
    family: string;
    tier?: ModelTier;
    quality: number;
    speed: number;
    license?: string;
    commercial?: CommercialStatus;
    bundled?: boolean;
    urlBase?: string;
    binMB?: number;
  },
): ModelSpec {
  const base = options.urlBase ?? engineModel;
  return {
    id,
    name,
    family: options.family,
    vendor: 'github',
    category: 'video-upscale',
    runtime: 'ncnn',
    tier: options.tier ?? 'free',
    license: options.license ?? 'BSD-3-Clause',
    commercial: options.commercial ?? 'permissive',
    scale: 4,
    sizeMB,
    quality: options.quality,
    speed: options.speed,
    engineId: 'realesrgan-ncnn',
    engineModel,
    bundled: options.bundled,
    notes: '',
    tags: ['video', 'gpu'],
    files: options.bundled
      ? undefined
      : [
          { url: `${UPSCAYL}/${base}.param`, fileName: `${engineModel}.param`, sizeMB: 0.1 },
          { url: `${UPSCAYL}/${base}.bin`, fileName: `${engineModel}.bin`, sizeMB: options.binMB ?? Math.max(0.1, sizeMB - 0.1) },
        ],
  };
}

function videoOnnx(
  id: string,
  name: string,
  url: string,
  sizeMB: number,
  options: { tier: ModelTier; quality: number; speed: number; scale: number; homepage: string },
): ModelSpec {
  return {
    id,
    name,
    family: 'Swin2SR',
    vendor: 'huggingface',
    category: 'video-upscale',
    runtime: 'onnx',
    tier: options.tier,
    license: 'Apache-2.0',
    commercial: 'permissive',
    scale: options.scale,
    sizeMB,
    quality: options.quality,
    speed: options.speed,
    inputSize: 256,
    notes: '',
    tags: ['video', 'transformer'],
    files: [{ url, fileName: `${id}.onnx`, sizeMB }],
    homepage: options.homepage,
  };
}

const VIDEO_UPSCALE: ModelSpec[] = [
  {
    id: 'sm-video-lanczos',
    name: 'Scalmo Lanczos',
    family: 'Scalmo',
    vendor: 'scalemotion',
    category: 'video-upscale',
    runtime: 'classical',
    tier: 'free',
    license: 'Proprietary (built in)',
    commercial: 'permissive',
    scale: 2,
    sizeMB: 0,
    quality: 4,
    speed: 4,
    notes: '',
    tags: ['built-in', 'video', 'fast'],
  },
  videoNcnn('realesrgan-x4-video', 'Real-ESRGAN x4 Plus', 'realesrgan-x4plus', 64, {
    family: 'Real-ESRGAN',
    tier: 'pro',
    quality: 5,
    speed: 3,
    bundled: true,
  }),
  videoNcnn('realesr-anime-video', 'Real-ESRGAN Anime x4', 'realesrgan-x4plus-anime', 18, {
    family: 'Real-ESRGAN',
    quality: 5,
    speed: 4,
    bundled: true,
  }),
  videoNcnn('realesr-general-video', 'RealESR General x4', 'realesr-general-x4v3', 5, {
    family: 'RealESR',
    quality: 4,
    speed: 5,
    urlBase: 'RealESRGAN_General_x4_v3',
    binMB: 2.4,
  }),
  videoNcnn('realesr-general-wdn-video', 'RealESR General WDN x4', 'realesr-general-wdn-x4v3', 5, {
    family: 'RealESR',
    quality: 4,
    speed: 5,
    urlBase: 'RealESRGAN_General_WDN_x4_v3',
    binMB: 2.4,
  }),
  videoNcnn('nmkd-siax-video', 'NMKD Siax x4', '4x_NMKD-Siax_200k', 67, {
    family: 'NMKD',
    tier: 'pro',
    quality: 5,
    speed: 3,
    license: 'Check model card',
    commercial: 'check',
    binMB: 66.8,
  }),
  videoNcnn('nmkd-superscale-video', 'NMKD Superscale x4', '4x_NMKD-Superscale-SP_178000_G', 67, {
    family: 'NMKD',
    tier: 'pro',
    quality: 5,
    speed: 3,
    license: 'Check model card',
    commercial: 'check',
    binMB: 66.8,
  }),
  videoNcnn('nomos8k-video', 'Nomos 8K x4', '4xNomos8kSC', 34, {
    family: 'Nomos',
    tier: 'pro',
    quality: 5,
    speed: 3,
    license: 'CC-BY-4.0',
    binMB: 33.4,
  }),
  videoNcnn('lsdir-plus-video', 'LSDIR Plus x4', '4xLSDIRplusC', 34, {
    family: 'LSDIR',
    tier: 'pro',
    quality: 5,
    speed: 3,
    license: 'CC-BY-4.0',
    binMB: 33.4,
  }),
  videoNcnn('lsdir-compact-video', 'LSDIR Compact x4', '4xLSDIRCompactC3', 1.3, {
    family: 'LSDIR',
    quality: 4,
    speed: 5,
    license: 'CC-BY-4.0',
    binMB: 1.2,
  }),
  videoNcnn('hfa2k-video', 'HFA 2K x4', '4xHFA2k', 34, {
    family: 'HFA',
    quality: 5,
    speed: 3,
    license: 'CC-BY-4.0',
    binMB: 33.4,
  }),
  videoNcnn('uniscale-video', 'UniScale Restore x4', 'uniscale_restore', 34, {
    family: 'UniScale',
    tier: 'pro',
    quality: 5,
    speed: 3,
    license: 'CC-BY-4.0',
    binMB: 33.4,
  }),
  videoOnnx(
    'video-swin2sr-light-x2',
    'Swin2SR Light x2',
    'https://huggingface.co/Xenova/swin2SR-lightweight-x2-64/resolve/main/onnx/model_quantized.onnx',
    96,
    { tier: 'free', quality: 4, speed: 4, scale: 2, homepage: 'https://huggingface.co/Xenova/swin2SR-lightweight-x2-64' },
  ),
  videoOnnx(
    'video-swin2sr-classical-x2',
    'Swin2SR Classical x2',
    'https://huggingface.co/Xenova/swin2SR-classical-sr-x2-64/resolve/main/onnx/model_quantized.onnx',
    132,
    { tier: 'free', quality: 5, speed: 3, scale: 2, homepage: 'https://huggingface.co/Xenova/swin2SR-classical-sr-x2-64' },
  ),
  videoOnnx(
    'video-swin2sr-classical-x4',
    'Swin2SR Classical x4',
    'https://huggingface.co/Xenova/swin2SR-classical-sr-x4-64/resolve/main/onnx/model_quantized.onnx',
    152,
    { tier: 'pro', quality: 5, speed: 2, scale: 4, homepage: 'https://huggingface.co/Xenova/swin2SR-classical-sr-x4-64' },
  ),
  videoOnnx(
    'video-swin2sr-compressed-x4',
    'Swin2SR Compressed x4',
    'https://huggingface.co/Xenova/swin2SR-compressed-sr-x4-48/resolve/main/onnx/model_quantized.onnx',
    152,
    {
      tier: 'pro',
      quality: 5,
      speed: 2,
      scale: 4,
      homepage: 'https://huggingface.co/Xenova/swin2SR-compressed-sr-x4-48',
    },
  ),
  videoOnnx(
    'video-swin2sr-realworld-x4',
    'Swin2SR Real-World x4',
    'https://huggingface.co/Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr/resolve/main/onnx/model_quantized.onnx',
    152,
    {
      tier: 'pro',
      quality: 5,
      speed: 2,
      scale: 4,
      homepage: 'https://huggingface.co/Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr',
    },
  ),
];

const VIDEO_BG: ModelSpec[] = [
  {
    id: 'video-isnet',
    name: 'ISNet Video Matte',
    family: 'ISNet',
    vendor: 'github',
    category: 'video-bg',
    runtime: 'onnx',
    tier: 'free',
    license: 'Apache-2.0',
    commercial: 'permissive',
    scale: 1,
    sizeMB: 178.6,
    quality: 4,
    speed: 3,
    inputSize: 1024,
    notes: 'Per-frame ISNet with temporal smoothing. Strong, stable edges on people and products.',
    tags: ['video', 'general'],
    files: [{ url: `${REMBG}/isnet-general-use.onnx`, fileName: 'video-isnet.onnx', sizeMB: 178.6 }],
  },
  {
    id: 'video-u2net-portrait',
    name: 'Portrait Video Matte',
    family: 'U2Net',
    vendor: 'github',
    category: 'video-bg',
    runtime: 'onnx',
    tier: 'free',
    license: 'Apache-2.0',
    commercial: 'permissive',
    scale: 1,
    sizeMB: 176,
    quality: 4,
    speed: 4,
    inputSize: 512,
    notes: 'Portrait matting tuned for talking-head footage. Fast at 512 px.',
    tags: ['video', 'people'],
    files: [{ url: `${REMBG}/u2net-portrait-matting.onnx`, fileName: 'video-u2net-portrait.onnx', sizeMB: 176 }],
  },
  {
    id: 'video-birefnet-lite',
    name: 'BiRefNet Video Matte',
    family: 'BiRefNet',
    vendor: 'github',
    category: 'video-bg',
    runtime: 'onnx',
    tier: 'pro',
    license: 'MIT',
    commercial: 'permissive',
    scale: 1,
    sizeMB: 224,
    quality: 5,
    speed: 2,
    inputSize: 1024,
    notes: 'Highest fidelity video mattes, with edge decontamination and stabilisation.',
    tags: ['video', 'birefnet', 'pro'],
    files: [
      { url: `${REMBG}/BiRefNet-general-bb_swin_v1_tiny-epoch_232.onnx`, fileName: 'video-birefnet-lite.onnx', sizeMB: 224 },
    ],
  },
];

const PRO_MODEL_IDS = new Set([
  'realesrgan-x4plus',
  'realesrgan-x4-video',
  'birefnet-hr',
  'video-birefnet-lite',
]);

/** One Pro keeper per category; every other model is available on the free plan. */
export const MODELS: ModelSpec[] = [
  ...IMAGE_CLASSICAL,
  ...SWIN2SR,
  ...NCNN_IMAGE,
  ...CUGAN,
  ...IMAGE_BG_CLASSICAL,
  ...BG_MODELS,
  ...VIDEO_UPSCALE,
  ...VIDEO_BG,
].map((model) => ({ ...model, tier: PRO_MODEL_IDS.has(model.id) ? 'pro' : 'free' }));

export const MODEL_BY_ID: Record<string, ModelSpec> = Object.fromEntries(MODELS.map((m) => [m.id, m]));

export const CATEGORY_LABEL: Record<ModelCategory, string> = {
  'image-upscale': 'Image upscale',
  'video-upscale': 'Video upscale',
  'image-bg': 'BG remover',
  'video-bg': 'Video BG remover',
};

export function modelsFor(category: ModelCategory): ModelSpec[] {
  return MODELS.filter((m) => m.category === category);
}

export function defaultModelFor(category: ModelCategory): ModelSpec {
  const list = modelsFor(category);
  return list.find((m) => m.runtime === 'classical') ?? list[0];
}

export const RUNTIME_LABEL: Record<ModelRuntime, string> = {
  classical: 'Built in',
  onnx: 'ONNX',
  ncnn: 'Vulkan GPU',
};
