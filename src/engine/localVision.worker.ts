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
  kind: 'caption' | 'vlm' | 'moondream';
  device: 'webgpu' | 'wasm';
  processor: any;
  model: any;
  tokenizer?: any;
  captioner?: any;
} | null = null;

let Transformers: typeof import('@huggingface/transformers') | null = null;

async function runtime() {
  if (!Transformers) {
    Transformers = await import('@huggingface/transformers');
    const env = Transformers.env;
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    // Without cross-origin isolation the browser gives us a single WASM
    // thread; asking for more only produces warnings and failed spawns.
    if (env.backends?.onnx?.wasm) {
      env.backends.onnx.wasm.numThreads = 1;
      env.backends.onnx.wasm.wasmPaths = { wasm: ortWasmUrl, mjs: ortMjsUrl };
    }
  }
  return Transformers;
}

function report(id: number, progress: Progress) {
  self.postMessage({ id, type: 'progress', ...progress });
}

async function load(id: number, repo: string, kind: 'caption' | 'vlm' | 'moondream', device: 'webgpu' | 'wasm') {
  if (current && current.repo === repo && current.device === device) return current;
  const tf = await runtime();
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
  const dtype = device === 'webgpu' ? 'q4f16' : 'q4';
  if (kind === 'caption') {
    const captioner = await tf.pipeline('image-to-text', repo, {
      device,
      dtype,
      progress_callback,
    });
    current = { repo, kind, device, processor: null, model: null, captioner };
    return current;
  }
  if (kind === 'moondream') {
    const [processor, tokenizer, model] = await Promise.all([
      tf.AutoProcessor.from_pretrained(repo, { progress_callback }),
      tf.AutoTokenizer.from_pretrained(repo, { progress_callback }),
      tf.AutoModelForImageTextToText.from_pretrained(repo, {
        device,
        dtype: { embed_tokens: device === 'webgpu' ? 'q4f16' : 'q4', vision_encoder: 'q4', decoder_model_merged: device === 'webgpu' ? 'q4f16' : 'q4' },
        progress_callback,
      }),
    ]);
    current = { repo, kind, device, processor, model, tokenizer };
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
  current = { repo, kind, device, processor, model };
  return current;
}

async function run(input: { id: number; repo: string; kind: 'caption' | 'vlm' | 'moondream'; prompt: string; image: string; device: 'webgpu' | 'wasm' }) {
  const tf = await runtime();
  const loaded = await load(input.id, input.repo, input.kind, input.device);
  report(input.id, { phase: 'reading', percent: 82, detail: 'Looking at the image' });
  const blob = await (await fetch(input.image)).blob();
  const image = await tf.RawImage.fromBlob(blob);

  if (loaded.kind === 'caption') {
    const output = await loaded.captioner!(image, { max_new_tokens: 64, do_sample: false });
    const text = Array.isArray(output) ? String(output[0]?.generated_text ?? output[0] ?? '') : String(output?.generated_text ?? output ?? '');
    return text.trim();
  }

  if (loaded.kind === 'moondream') {
    const text = `<image>\n\nQuestion: ${input.prompt}\n\nAnswer:`;
    const textInputs = loaded.tokenizer!(text);
    const visionInputs = await loaded.processor!(image);
    report(input.id, { phase: 'generating', percent: 88, detail: 'Writing metadata' });
    const output = await loaded.model!.generate({
      ...textInputs,
      ...visionInputs,
      max_new_tokens: 420,
      do_sample: false,
      repetition_penalty: 1.08,
    });
    return decodeNew(loaded.tokenizer!, output, textInputs.input_ids);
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
  const text = loaded.processor!.apply_chat_template(messages, { add_generation_prompt: true, tokenize: false });
  const inputs = await loaded.processor!(text, image, { add_special_tokens: false });
  report(input.id, { phase: 'generating', percent: 88, detail: 'Writing metadata' });
  const output = await loaded.model!.generate({
    ...inputs,
    max_new_tokens: 420,
    do_sample: false,
    repetition_penalty: 1.08,
  });
  return decodeNew(loaded.processor!, output, inputs.input_ids);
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
  const data = event.data as { id: number; type: string; repo: string; kind: 'caption' | 'vlm' | 'moondream'; prompt: string; image: string; device: 'webgpu' | 'wasm' };
  if (data.type !== 'run') return;
  try {
    const text = await run(data);
    if (!text) throw new Error('The on-device model returned an empty answer.');
    self.postMessage({ id: data.id, type: 'done', text });
  } catch (error) {
    self.postMessage({ id: data.id, type: 'error', error: error instanceof Error ? error.message : String(error) });
  }
});
