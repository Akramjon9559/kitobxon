// Gapiring: Uzbek text-to-speech in the browser and in Node, on the CPU (onnxruntime-web, WebAssembly).
//
//   import { Gapiring } from "gapiring";
//   const tts = await Gapiring.load();                                   // Edge model, fetched once
//   for await (const chunk of tts.stream("Assalomu alaykum!", { voice: "f1", role: "assistant", manner: "warm" })) play(chunk);
import * as ort from "../ort/ort.wasm.bundle.min.mjs";
import { UnigramTokenizer, pocketText, splitText, tagsFor, ROLES, MANNERS, ROLE_MANNERS, PACES, PACE_MANNERS, PIECE } from "./text.js";
import { GapiringNano, NANO_REPO } from "./nano.js";

export { ROLES, ROLE_MANNERS, PACES, PACE_MANNERS, tagsFor, splitText };
export const REPO = "islomov/gapi-uz-gapiring-v2";
export const MODELS = ["edge", "large", "nano"];
export { NANO_REPO };
export const VOICES = ["f1", "m1"];
export const SAMPLE_RATE = 24000;
export const manners = (role) => ROLE_MANNERS[role];
const GRAPHS = ["text_conditioner", "flow_lm_main", "flow_lm_flow", "mimi_decoder"];
const isNode = typeof process !== "undefined" && !!process.versions?.node && typeof window === "undefined";

function mulberry32(seed) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// A reader of the model files: an https base is fetched, anything else is a folder on disk (Node).
async function reader(base) {
  if (/^https?:/.test(base)) {
    return async (name, onProgress) => {
      const r = await fetch(base + name);
      if (!r.ok) throw new Error(`${base + name}: HTTP ${r.status}`);
      if (!onProgress || !r.body) return new Uint8Array(await r.arrayBuffer());
      const total = Number(r.headers.get("content-length")) || 0, parts = [];
      let got = 0;
      for (const rd = r.body.getReader(); ;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProgress(name, got, total); }
      const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
      return buf;
    };
  }
  if (!isNode) throw new Error(`base ${base}: a folder path works only in Node; give an https URL`);
  const fs = await import(/* webpackIgnore: true */ "node:fs/promises"), path = await import(/* webpackIgnore: true */ "node:path");
  return async (name) => new Uint8Array(await fs.readFile(path.join(base, name)));
}

export class Gapiring {
  // model: "edge" (Gapiring Edge v2, int8), "large" (Gapiring Large v2, int8) or "nano" (Gapiring Nano: one voice, no
  // roles or manners, see nano.js). base: where the model folder is, an https URL ending in "/" or,
  // in Node, a folder; the default is the public repository. threads: WebAssembly threads (a browser page must be
  // cross-origin isolated for more than one). onProgress(file, bytes, total) while downloading.
  static async load({ model = "edge", base, threads, onProgress } = {}) {
    if (!MODELS.includes(model)) throw new Error(`model ${model}: choose from ${MODELS}`);
    const cores = isNode ? (await import(/* webpackIgnore: true */ "node:os")).cpus().length : globalThis.navigator?.hardwareConcurrency || 2;
    ort.env.wasm.numThreads = threads ?? (isNode || globalThis.crossOriginIsolated ? Math.min(4, cores) : 1);
    if (model === "nano") return GapiringNano.load(await reader(base ?? `https://huggingface.co/${NANO_REPO}/resolve/main/`), onProgress);
    const read = await reader(base ?? `https://huggingface.co/${REPO}/resolve/main/${model}/`);
    const text = (u8) => new TextDecoder().decode(u8);
    const tts = new Gapiring();
    tts.model = model;
    tts.meta = JSON.parse(text(await read("bundle.json")));
    tts.tok = new UnigramTokenizer(JSON.parse(text(await read("tokenizer.json"))));
    tts.s = {};
    for (const n of GRAPHS) tts.s[n] = await ort.InferenceSession.create(await read(`${n}_int8.onnx`, onProgress), { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
    tts.voices = {};
    for (const [v, shape] of Object.entries(tts.meta.voice_shapes)) {
      const u8 = await read(`voices/${v}.bin`);
      tts.voices[v] = { emb: new ort.Tensor("float32", new Float32Array(u8.buffer, u8.byteOffset, u8.byteLength / 4), shape), state: null };
    }
    tts.ldim = tts.meta.latent_dim; tts.dim = tts.meta.conditioning_dim;
    return tts;
  }

  #state(manifest) {
    return manifest.map((m) => {
      const size = m.shape.reduce((a, b) => a * b, 1);
      if (m.dtype === "int64") return new ort.Tensor("int64", new BigInt64Array(size), m.shape);
      if (m.dtype === "bool") return new ort.Tensor("bool", new Uint8Array(size).fill(m.fill === "ones" ? 1 : 0), m.shape);
      return new ort.Tensor("float32", new Float32Array(size), m.shape);
    });
  }

  async #main(sequence, textEmb, states) {
    const feed = { sequence, text_embeddings: textEmb }, man = this.meta.flow_lm_state_manifest;
    man.forEach((m, i) => { feed[m.input_name] = states[i]; });
    const out = await this.s.flow_lm_main.run(feed);
    return [out.conditioning, out.eos_logit.data[0], man.map((m) => out[m.output_name])];
  }

  async #voice(v) {
    const voice = this.voices[v];
    if (!voice) throw new Error(`voice ${v}: choose from ${Object.keys(this.voices)}`);
    voice.state ??= (await this.#main(new ort.Tensor("float32", new Float32Array(0), [1, 0, this.ldim]), voice.emb, this.#state(this.meta.flow_lm_state_manifest)))[2];
    return voice.state;
  }

  // The token ids the model reads for a line (role and manner by name; pace, serious, hesitant as in tagsFor).
  tokens(text, { role = "assistant", manner, pace, serious, hesitant } = {}) {
    let t = pocketText(text, tagsFor(role, manner, { pace, serious, hesitant }));
    if (!".!?…".includes(t[t.length - 1])) t += ".";
    return this.tok.encode(t);
  }

  // Float32Array chunks (24 kHz mono) of one sentence or short paragraph, as they are made: the first after one
  // frame (80 ms of audio), then every chunkFrames frames. signal: an AbortSignal stops the line.
  // A text of any length: a longer one is spoken piece by piece (splitText), `pause` seconds of silence apart.
  async *stream(text, options = {}) {
    tagsFor(options.role ?? "assistant", options.manner, options);   // a wrong name fails before any audio
    const pieces = splitText(text, ...(PIECE[options.role] ?? [])), gap = Math.round((options.pause ?? 0.25) * SAMPLE_RATE);
    for (let i = 0; i < pieces.length && !options.signal?.aborted; i++) {
      if (i && gap) yield new Float32Array(gap);
      yield* this.#line(pieces[i], options);
    }
  }

  // One sentence or a short paragraph.
  async *#line(text, { voice = "f1", role = "assistant", manner, pace, serious, hesitant, seed = 1, chunkFrames = 3, signal } = {}) {
    const m = this.meta, rand = mulberry32(seed), std = Math.sqrt(m.temperature);
    const ids = this.tokens(text, { role, manner, pace, serious, hesitant });
    const emb = (await this.s.text_conditioner.run({ token_ids: new ort.Tensor("int64", BigInt64Array.from(ids.map(BigInt)), [1, ids.length]) })).text_embeddings;
    let st = (await this.#main(new ort.Tensor("float32", new Float32Array(0), [1, 0, this.ldim]), emb, await this.#voice(voice)))[2];
    const maxGen = Math.floor((ids.length / m.tokens_per_second_estimate + m.gen_seconds_padding) * m.frame_rate);
    const after = (text.split(/\s+/).filter(Boolean).length <= 4 ? 3 : 1) + 2;
    let dstate = this.#state(m.mimi_state_manifest);
    let seq = new ort.Tensor("float32", new Float32Array(this.ldim).fill(NaN), [1, 1, this.ldim]);
    const emptyTxt = new ort.Tensor("float32", new Float32Array(0), [1, 0, this.dim]);
    const s0 = new ort.Tensor("float32", new Float32Array([0]), [1, 1]), s1 = new ort.Tensor("float32", new Float32Array([1]), [1, 1]);
    let pending = [], eosStep = null, first = true;
    const decode = async (lat) => {
      const data = new Float32Array(lat.length * this.ldim); lat.forEach((l, i) => data.set(l, i * this.ldim));
      const feed = { latent: new ort.Tensor("float32", data, [1, lat.length, this.ldim]) };
      m.mimi_state_manifest.forEach((x, i) => { feed[x.input_name] = dstate[i]; });
      const out = await this.s.mimi_decoder.run(feed);
      dstate = m.mimi_state_manifest.map((x) => out[x.output_name]);
      const audio = new Float32Array(out.audio.data);
      if (first) { const n = Math.min(m.fade_in_samples, audio.length); for (let i = 0; i < n; i++) audio[i] *= i / m.fade_in_samples; first = false; }
      return audio;
    };
    for (let step = 0; step < maxGen && !signal?.aborted; step++) {
      const [cond, eos, ns] = await this.#main(seq, emptyTxt, st);
      st = ns;
      if (eos > m.eos_threshold && eosStep === null && step >= m.min_frames_before_eos) eosStep = step;
      if (eosStep !== null && step >= eosStep + after) break;
      const noise = new Float32Array(this.ldim);
      for (let i = 0; i < this.ldim; i += 2) {   // Box-Muller pairs
        const u = Math.max(rand(), 1e-12), v = rand(), r = Math.sqrt(-2 * Math.log(u)) * std;
        noise[i] = r * Math.cos(2 * Math.PI * v); if (i + 1 < this.ldim) noise[i + 1] = r * Math.sin(2 * Math.PI * v);
      }
      const flow = (await this.s.flow_lm_flow.run({ c: cond, s: s0, t: s1, x: new ort.Tensor("float32", noise, [1, this.ldim]) })).flow_dir.data;
      const latent = new Float32Array(this.ldim); for (let i = 0; i < this.ldim; i++) latent[i] = noise[i] + flow[i];
      seq = new ort.Tensor("float32", latent, [1, 1, this.ldim]);
      pending.push(latent);
      if (first || pending.length >= chunkFrames) { const a = await decode(pending); pending = []; yield a; }
    }
    if (pending.length) yield await decode(pending);
  }

  // The whole line as one Float32Array.
  async speak(text, options) {
    const parts = []; let n = 0;
    for await (const c of this.stream(text, options)) { parts.push(c); n += c.length; }
    const out = new Float32Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
}

// A 16-bit mono WAV file (Uint8Array) of Float32Array audio.
export function wav(audio, sampleRate = SAMPLE_RATE) {
  const buf = new ArrayBuffer(44 + audio.length * 2), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + audio.length * 2, true); str(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, audio.length * 2, true);
  for (let i = 0; i < audio.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, audio[i])) * 32767, true);
  return new Uint8Array(buf);
}
