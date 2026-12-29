import { readFileSync } from "node:fs";
import { z } from "zod";

const productSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  aliases: z.array(z.string().min(1)),
  priceUsd: z
    .number()
    .positive()
    .refine((price) => Math.abs(price * 100 - Math.round(price * 100)) < 1e-6, "máximo 2 decimales"),
  stock: z.number().int().min(0),
  unit: z.string().min(1),
  category: z.string().min(1),
});

const catalogSchema = z
  .array(productSchema)
  .min(1)
  .refine((products) => new Set(products.map((p) => p.id)).size === products.length, "hay ids repetidos");

export type Product = z.infer<typeof productSchema>;

export type Resolution =
  | { kind: "found"; product: Product }
  | { kind: "ambiguous"; options: Product[] }
  | { kind: "none" };

export function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const STOPWORDS = new Set(["de", "del", "la", "el", "los", "las", "un", "una", "unos", "unas", "en", "con", "para", "y"]);

function singular(word: string): string {
  if (word.length > 4 && /[lrndjz]es$/.test(word)) return word.slice(0, -2);
  return word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word;
}

function tokenize(text: string): string[] {
  return normalizeText(text)
    .split(" ")
    .filter((word) => word && !STOPWORDS.has(word))
    .map(singular);
}

const EXACT = 100;
const RESOLVABLE = 50;

/** Exact phrase, then phrase containing the query, then query containing the phrase, then prefix. */
function scorePhrase(query: string[], phrase: string[]): number {
  if (phrase.length === 0) return 0;
  const matched = query.filter((token) => phrase.includes(token)).length;
  if (matched === query.length) {
    return query.length === phrase.length ? EXACT : 60 + (20 * query.length) / phrase.length;
  }
  if (phrase.every((token) => query.includes(token))) return RESOLVABLE + phrase.length;
  if (query.every((token) => token.length >= 3 && phrase.some((word) => word.startsWith(token)))) return 30;
  return 0;
}

export class Catalog {
  readonly products: readonly Product[];
  readonly #byId: Map<string, Product>;
  readonly #index: { product: Product; phrases: string[][] }[];

  constructor(products: Product[]) {
    this.products = products;
    this.#byId = new Map(products.map((product) => [product.id, product]));
    this.#index = products.map((product) => ({
      product,
      phrases: [product.name, ...product.aliases].map(tokenize),
    }));
  }

  get(id: string): Product | undefined {
    return this.#byId.get(id);
  }

  search(query: string, limit = 5): Product[] {
    return this.#rank(query)
      .slice(0, limit)
      .map(({ product }) => product);
  }

  /** Picks one product only when the best match is strong and unique. */
  resolve(name: string): Resolution {
    const ranked = this.#rank(name);
    const best = ranked[0];
    if (!best) return { kind: "none" };
    const top = ranked.filter(({ score }) => score === best.score);
    return best.score >= RESOLVABLE && top.length === 1
      ? { kind: "found", product: best.product }
      : { kind: "ambiguous", options: ranked.slice(0, 4).map(({ product }) => product) };
  }

  #rank(query: string): { product: Product; score: number }[] {
    const tokens = tokenize(query);
    if (tokens.length === 0) return [];
    return this.#index
      .map(({ product, phrases }) => ({
        product,
        score: Math.max(...phrases.map((phrase) => scorePhrase(tokens, phrase))),
      }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score);
  }
}

export function loadCatalog(file: string): Catalog {
  const parsed = catalogSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.success) {
    throw new Error(`Catálogo inválido en ${file}:\n${z.prettifyError(parsed.error)}`);
  }
  return new Catalog(parsed.data);
}
