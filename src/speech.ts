const LIST_OR_HEADING = String.raw`[ \t]*(?:#{1,6}|>|[-*•+]|\d+[.)])[ \t]+`;
const AT_LINE_START = new RegExp(`(^|\\n)${LIST_OR_HEADING}`, "g");
const AFTER_NEWLINE = new RegExp(`(\\n)${LIST_OR_HEADING}`, "g");

/** Removes markdown and emojis, which a text-to-speech voice would read aloud. */
export function sanitizeForSpeech(text: string, atLineStart = true): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(atLineStart ? AT_LINE_START : AFTER_NEWLINE, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/\|/g, " ")
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u{FE0F}\u{200D}\u{20E3}]/gu, "")
    .replace(/\s+/g, " ");
}

/** A line start that may still become a list marker or heading, or a link whose end has not been reached. */
const INCOMPLETE_START = /^\s*(?:#{1,6}|>|[-*•+]|\d+[.)]?)?\s*$/;
const INCOMPLETE_LINK = /!?\[[^\]]*(?:\](?:\([^)]*(?:\)\S*)?)?)?$/;
const MAX_HELD = 200;

/** Sanitizes a stream, holding back only text whose formatting is still undecided. */
export class SpeechStream {
  #buffer = "";
  #atLineStart = true;

  push(delta: string): string {
    this.#buffer += delta;
    const lastSpace = this.#buffer.search(/\s\S*$/) + 1;
    const link = this.#buffer.length > MAX_HELD ? -1 : this.#buffer.search(INCOMPLETE_LINK);
    const end = link >= 0 ? Math.min(lastSpace, link) : lastSpace;
    const ready = this.#buffer.slice(0, end);
    const lastLine = ready.slice(ready.lastIndexOf("\n") + 1);
    const lineIsNew = ready.includes("\n") || this.#atLineStart;
    if (lineIsNew && INCOMPLETE_START.test(lastLine)) return "";
    return this.#take(end);
  }

  flush(): string {
    return this.#take(this.#buffer.length).trimEnd();
  }

  #take(end: number): string {
    const ready = this.#buffer.slice(0, end);
    this.#buffer = this.#buffer.slice(end);
    const clean = sanitizeForSpeech(ready, this.#atLineStart);
    if (ready) this.#atLineStart = ready.endsWith("\n");
    return clean;
  }
}
