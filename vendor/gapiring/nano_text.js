// Uzbek letter front end of Gapiring Nano: text to the token ids of the symbols listed in nano.json.
const PUNCTUATION = [",", ".", "?", "!", ";", ":", '"', "(", ")", "—", "…"];
const LETTERS = /o'|g'|sh|ch|ng|[a-z']/g;

export class NanoText {
  constructor(symbols) {
    this.ids = new Map(symbols.map((symbol, index) => [symbol, index]));
    this.phones = new Set(symbols.slice(5 + PUNCTUATION.length));
    this.punctuation = new Set(PUNCTUATION);
  }

  normalize(text) {
    return text.normalize("NFKC").replace(/[ʻʼ‘’′ʹ`´]/g, "'").replace(/[“”«»„]/g, '"').toLowerCase()
      .replace(/\.{3,}/g, "…").replace(/-{2,}|\s[-–]\s|–/g, "—")
      .replace(/w/g, "v").replace(/c(?=[eiy])/g, "s").replace(/c(?!h)/g, "k")
      .replace(/\s+/g, " ").trim();
  }

  // Token ids of one utterance, or null when the text has nothing to pronounce.
  tokens(text) {
    const symbols = ["<bos>"];
    for (const piece of this.normalize(text).match(/[a-z']+|[^a-z'\s]/g) || []) {
      if (this.punctuation.has(piece)) {
        if (symbols[symbols.length - 1] !== piece) symbols.push(piece);
        continue;
      }
      const word = /^[a-z']/.test(piece) ? piece.replace(/^'+|'+$/g, "").match(LETTERS) || [] : [];
      if (!word.length) continue;
      if (this.phones.has(symbols[symbols.length - 1])) symbols.push("<sp>");
      symbols.push(...word);
    }
    symbols.push("<eos>");
    return symbols.some((symbol) => this.phones.has(symbol)) ? symbols.map((symbol) => this.ids.get(symbol)) : null;
  }

  // A text cut into utterances the model takes in one pass: sentences, and clauses where a sentence is too long.
  utterances(text, limit = 200) {
    const fit = (part) => {
      const ids = this.tokens(part);
      if (!ids) return [];
      if (ids.length <= limit) return [ids];
      const clauses = part.split(/(?<=[,;:—])\s+/);
      if (clauses.length > 1) return clauses.flatMap(fit);
      const words = part.split(" ");
      if (words.length < 2) return [];
      const half = Math.ceil(words.length / 2);
      return [...fit(words.slice(0, half).join(" ")), ...fit(words.slice(half).join(" "))];
    };
    // Neighbouring sentences go together while they fit, as in the training clips: the model then makes the pause.
    const packed = [];
    for (const sentence of text.replace(/\s+/g, " ").trim().split(/(?<=[.!?…]["»”)]?)\s+/)) {
      const joined = packed.length ? packed[packed.length - 1] + " " + sentence : null;
      if (joined && (this.tokens(joined) || []).length <= limit) packed[packed.length - 1] = joined;
      else packed.push(sentence);
    }
    return packed.flatMap(fit);
  }
}
