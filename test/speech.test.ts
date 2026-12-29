import assert from "node:assert/strict";
import { test } from "node:test";
import { sanitizeForSpeech, SpeechStream } from "../src/speech.ts";

const MARKED = "## Tu pedido\n- **Harina de maíz** 🌽\n2. Arroz `blanco`\nMira [el catálogo](https://x.example) 👍🏽 en la casa #12, quedan 3. Total 5.50";
const CLEAN = "Tu pedido Harina de maíz Arroz blanco Mira el catálogo en la casa #12, quedan 3. Total 5.50";
const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

test("quita markdown y emojis sin tocar números ni direcciones", () => {
  assert.equal(collapse(sanitizeForSpeech(MARKED)), CLEAN);
});

test("el resultado no depende de cómo se corte la transmisión", () => {
  for (let size = 1; size <= MARKED.length; size++) {
    const stream = new SpeechStream();
    let output = "";
    for (let i = 0; i < MARKED.length; i += size) output += stream.push(MARKED.slice(i, i + size));
    assert.equal(collapse(output + stream.flush()), CLEAN, `trozos de ${size}`);
  }
});
