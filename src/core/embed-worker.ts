/** The built-in E5 model off the server's thread: the 250k-word tokenizer and WASM inference each
 * block their thread for up to seconds. One model instance; the main thread queues and normalises. */
import type * as Ort from 'onnxruntime-web';
import {Tokenizer} from '@huggingface/tokenizers';
import {pathToFileURL} from 'node:url';
declare const self: Worker;
let ort: typeof Ort;
let loaded: Promise<{encoder: Tokenizer; model: Ort.InferenceSession}> | undefined;
const load = (root: string) => loaded ??= (async () => {
  const dir = root + '/multilingual-e5-small';
  const encoder = new Tokenizer(await Bun.file(dir + '/tokenizer.json').json(), await Bun.file(dir + '/tokenizer_config.json').json());
  ort = await import(pathToFileURL(root + '/ort.wasm.bundle.min.mjs').href);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = {mjs: pathToFileURL(root + '/ort-wasm-simd-threaded.mjs').href, wasm: pathToFileURL(root + '/ort-wasm-simd-threaded.wasm').href};
  return {encoder, model: await ort.InferenceSession.create(new Uint8Array(await Bun.file(dir + '/model.onnx').arrayBuffer()), {executionProviders: ['wasm']})};
})().catch(e => { loaded = undefined; throw e; });

/** The longest head of `text` that fits 512 tokens after `prefix`: its token ids and how much of `text` it covers. */
export function fitPassage(encode: (t: string) => number[], prefix: string, text: string, limit = 512) {
  for (let end = text.length; ; end = Math.floor(end * 0.75)) {
    const ids = encode(prefix + text.slice(0, end));
    if (ids.length <= limit) return {ids, end};
    if (end <= 1) throw new Error('passage heading alone exceeds the model input');
  }
}
self.onmessage = async ({data: {id, root, prefix, text}}: MessageEvent<{id: number; root: string; prefix: string; text: string}>) => {
  const feeds: Record<string, Ort.Tensor> = {};
  let outputs: Record<string, Ort.Tensor> = {};
  try {
    const {encoder, model} = await load(root);
    const {ids, end} = fitPassage(p => encoder.encode(p).ids, prefix, text);
    for (const name of model.inputNames) feeds[name] = new ort.Tensor('int64',
      BigInt64Array.from(name === 'input_ids' ? ids : ids.map(() => (name === 'attention_mask' ? 1 : 0)), BigInt), [1, ids.length]);
    outputs = await model.run(feeds);
    const out = outputs.last_hidden_state;
    if (!out) throw new Error('model output shape changed');
    // Masked mean pooling in the same order as 5.0.26: vectors stay bit-identical.
    const dim = out.dims[2]!, values = out.data as Float32Array, vector = new Float32Array(dim);
    for (let t = 0; t < ids.length; t++) for (let d = 0; d < dim; d++) vector[d]! += values[t * dim + d]! / ids.length;
    self.postMessage({id, vector, end}, [vector.buffer]);
  } catch (e) {
    self.postMessage({id, error: e instanceof Error ? e.message : String(e)});
  } finally {
    for (const t of [...Object.values(outputs), ...Object.values(feeds)]) t.dispose();
  }
};
