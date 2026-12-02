/**
 * Vision worker. Everything (weights, tensors, tokens) stays on this device.
 * The runtime is imported here, not in the app shell, so the editor only pays
 * for it when someone actually runs an on-device model.
 */
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import ortMjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';

type Progress = { phase: 'loading' | 'generating' | 'reading'; percent: number; detail?: string };

let current: {
  repo: string;
  kind: 'caption' | 'vlm';
  device: 'webgpu' | 'wasm';
  endpoint?: string;
  processor: any;
  model: any;
  tokenizer?: any;
  captioner?: any;
} | null = null;

let Transformers: typeof import('@huggingface/transformers') | null = null;

let runtimeEndpoint: string | undefined;

async function runtime(endpoint?: string) {
  if (!Transformers) {
    Transformers = await import('@huggingface/transformers');
  }
  if (Transformers) {
    const env = Transformers.env;
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    if (endpoint !== runtimeEndpoint) {
      runtimeEndpoint = endpoint;
      if (endpoint) {
        env.remoteHost = endpoint.endsWith('/') ? endpoint : `${endpoint}/`;
        env.remotePathTemplate = '{model}/';
      } else {
        env.remoteHost = 'https://huggingface.co/';
        env.remotePathTemplate = '{model}/resolve/{revision}/';
      }
    }
    // Without cross-origin isolation the browser gives us a single WASM
    // thread; asking for more only produces warnings and failed spawns.
    if (env.backends?.onnx?.wasm) {
      const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
      env.backends.onnx.wasm.numThreads = isolated
        ? Math.min(4, Math.max(1, Math.floor((navigator.hardwareConcurrency || 4) / 2)))
        : 1;
      env.backends.onnx.wasm.wasmPaths = { wasm: ortWasmUrl, mjs: ortMjsUrl };
    }
  }
  return Transformers;
}

function report(id: number, progress: Progress) {
  self.postMessage({ id, type: 'progress', ...progress });
}

async function load(id: number, repo: string, kind: 'caption' | 'vlm', device: 'webgpu' | 'wasm', endpoint?: string) {
  if (current && current.repo === repo && current.device === device && current.endpoint === endpoint) return current;
  const tf = await runtime(endpoint);
  const totals = new Map<string, { loaded: number; total: number }>();
  const progress_callback = (event: { status?: string; file?: string; loaded?: number; total?: number; progress?: number }) => {
    if (event.status !== 'progress' || !event.file) return;
    totals.set(event.file, { loaded: event.loaded ?? 0, total: event.total ?? 0 });
    let loaded = 0;
    let total = 0;
    for (const entry of totals.values()) {
      loaded += entry.loaded;
      total += entry.total;
    }
    const percent = total > 0 ? 4 + (loaded / total) * 74 : 8;
    report(id, {
      phase: 'loading',
      percent: Math.min(78, percent),
      detail: total > 0 ? `Downloading once · ${Math.round((loaded / total) * 100)}%` : 'Preparing weights',
    });
  };
  const dtype = /smolvlm|idefics/i.test(repo)
    ? {
        embed_tokens: 'q8',
        decoder_model_merged: device === 'webgpu' ? 'q4f16' : 'q4',
        vision_encoder: device === 'webgpu' ? 'fp16' : 'q4',
      } as const
    : /lfm2/i.test(repo)
      ? {
          // LFM ships an fp16 embedding table, not a q4 one.
          embed_tokens: 'fp16',
          decoder_model_merged: device === 'webgpu' ? 'q4f16' : 'q4',
          vision_encoder: device === 'webgpu' ? 'fp16' : 'q4',
        } as const
      : device === 'webgpu'
        ? 'q4f16'
        : 'q4';
  if (kind === 'caption') {
    const captioner = await tf.pipeline('image-to-text', repo, {
      device,
      dtype,
      progress_callback,
    });
    current = { repo, kind, device, endpoint, processor: null, model: null, captioner };
    return current;
  }
  const [processor, model] = await Promise.all([
    tf.AutoProcessor.from_pretrained(repo, { progress_callback }),
    tf.AutoModelForImageTextToText.from_pretrained(repo, {
      device,
      dtype,
      progress_callback,
    }),
  ]);
  // A 2 048 px / 16-tile default overwhelms a laptop CPU for no extra stock
  // metadata accuracy. One 768 px view is enough to name the subject.
  const imageProcessor = processor?.image_processor as any;
  if (imageProcessor) {
    imageProcessor.do_image_splitting = false;
    if (imageProcessor.size) imageProcessor.size = { longest_edge: 768 };
  }
  current = { repo, kind, device, endpoint, processor, model };
  return current;
}

async function run(input: { id: number; repo: string; kind: 'caption' | 'vlm'; prompt: string; image: string; maxTokens?: number; device: 'webgpu' | 'wasm'; endpoint?: string }) {
  const tf = await runtime(input.endpoint);
  const loaded = await load(input.id, input.repo, input.kind, input.device, input.endpoint);
  report(input.id, { phase: 'reading', percent: 82, detail: 'Looking at the image' });
  const blob = await (await fetch(input.image)).blob();
  const image = await tf.RawImage.fromBlob(blob);

  if (loaded.kind === 'caption') {
    const output = await loaded.captioner!(image, { max_new_tokens: input.maxTokens ?? 48, do_sample: false });
    const text = Array.isArray(output) ? String(output[0]?.generated_text ?? output[0] ?? '') : String(output?.generated_text ?? output ?? '');
    return text.trim();
  }

  const messages = [
    {
      role: 'user',
      content: [
        { type: 'image' },
        { type: 'text', text: input.prompt },
      ],
    },
  ];
  const chat = loaded.processor!.apply_chat_template(messages, { add_generation_prompt: true, tokenize: false });
  // Image-first processors (LFM, LLaVA, Pixtral) and text-first processors
  // (SmolVLM/Idefics3, Qwen-VL) disagree on argument order. Passing the wrong
  // one produces an empty or hallucinated answer, so pick by architecture.
  const imageFirst = /lfm|llava|pixtral|paligemma|florence/i.test(loaded.repo);
  const inputs = imageFirst
    ? await loaded.processor!(image, chat, { add_special_tokens: false })
    : await loaded.processor!(chat, image, { add_special_tokens: false });
  report(input.id, { phase: 'generating', percent: 88, detail: 'Writing metadata' });
  const output = await loaded.model!.generate({
    ...inputs,
    max_new_tokens: input.maxTokens ?? 80,
    do_sample: false,
    repetition_penalty: 1.06,
  });
  return decodeNew(loaded.processor!.tokenizer || loaded.processor!, output, inputs.input_ids);
}

function decodeNew(processor: any, output: any, inputIds: any): string {
  try {
    const rows = typeof output?.tolist === 'function' ? output.tolist() : output;
    const row = Array.isArray(rows?.[0]) ? rows[0] : rows;
    const inputLength = Number(inputIds?.dims?.at?.(-1) ?? inputIds?.dims?.[1] ?? 0);
    if (Array.isArray(row) && inputLength > 0 && row.length > inputLength) {
      return String(processor.batch_decode([row.slice(inputLength)], { skip_special_tokens: true })?.[0] ?? '').trim();
    }
    const full = String(processor.batch_decode(output, { skip_special_tokens: true })?.[0] ?? '');
    const jsonAt = full.lastIndexOf('{"title"');
    if (jsonAt >= 0) return full.slice(jsonAt);
    const fence = full.lastIndexOf('```');
    return (fence > 0 ? full.slice(fence + 3) : full).replace(/^json\s*/i, '').trim();
  } catch {
    return '';
  }
}

self.addEventListener('message', async (event: MessageEvent) => {
  const data = event.data as { id: number; type: string; repo: string; kind: 'caption' | 'vlm'; prompt: string; image: string; maxTokens?: number; device: 'webgpu' | 'wasm'; endpoint?: string };
  if (data.type !== 'run') return;
  try {
    const text = await run(data);
    if (!text) throw new Error('The on-device model returned an empty answer.');
    self.postMessage({ id: data.id, type: 'done', text });
  } catch (error) {
    self.postMessage({ id: data.id, type: 'error', error: error instanceof Error ? error.message : String(error) });
  }
});
