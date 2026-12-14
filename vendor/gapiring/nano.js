// Gapiring Nano in the gapiring package: one small ONNX graph, one voice (f1), no roles or manners. The text front
// (nano_text.js) is the file of the Nano repository. Nano reads Uzbek letters only: write numbers as words and
// English words the way they sound (the Python package has the normaliser and the dictionary that do this).
import * as ort from "../ort/ort.wasm.bundle.min.mjs";
import { NanoText } from "./nano_text.js";

export const NANO_REPO = "islomov/gapi-uz-gapiring-nano-v1";
const SPEED = { slow: 0.85, fast: 1.2 };   // pace maps onto Nano's speed setting

export class GapiringNano {
  static async load(read, onProgress) {
    const nano = new GapiringNano();
    nano.model = "nano";
    nano.meta = JSON.parse(new TextDecoder().decode(await read("nano.json")));
    nano.text = new NanoText(nano.meta.symbols);
    nano.session = await ort.InferenceSession.create(await read("nano.onnx", onProgress), { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
    return nano;
  }

  // The token ids of one utterance, or null when the text has nothing to pronounce.
  tokens(text) { return this.text.tokens(text); }

  // Float32Array chunks (24 kHz mono), one per utterance (a sentence or two): Nano makes an utterance in one pass.
  // Options: pace "slow" | "fast" or speed (1 = as it is, larger is faster), signal. voice, role, manner, serious and
  // hesitant belong to the other models and are ignored with a warning.
  async *stream(text, { voice, role, manner, pace, serious, hesitant, speed, signal } = {}) {
    const ignored = Object.entries({ voice: voice && voice !== "f1", role: role && role !== "assistant", manner: manner != null, serious, hesitant })
      .filter(([, given]) => given).map(([name]) => name);
    if (ignored.length) console.warn(`gapiring: Gapiring Nano has one voice and no roles or manners: ${ignored.join(", ")} ignored`);
    if (pace != null && !(pace in SPEED)) throw new Error(`pace ${pace}: slow or fast`);
    const one = (value) => new ort.Tensor("float32", Float32Array.of(value), [1]);
    for (const ids of this.text.utterances(text)) {
      if (signal?.aborted) return;
      const out = await this.session.run({
        tokens: new ort.Tensor("int64", BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
        stress: new ort.Tensor("int64", new BigInt64Array(ids.length), [1, ids.length]),
        voice: new ort.Tensor("int64", BigInt64Array.of(0n), [1]),
        speed: one(speed ?? SPEED[pace] ?? 1), pitch_shift: one(0), pitch_range: one(1),
      });
      yield new Float32Array(out.audio.data);
    }
  }

  // The whole text as one Float32Array.
  async speak(text, options) {
    const parts = []; let n = 0;
    for await (const c of this.stream(text, options)) { parts.push(c); n += c.length; }
    const out = new Float32Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
}
