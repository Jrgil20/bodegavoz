/** Product id -> complementary product ids, in order of preference. */
export const AFFINITY: Readonly<Record<string, readonly string[]>> = {
  "leche-polvo-900g": ["cereal-maiz-300g", "avena-hojuelas-400g"],
  "cereal-maiz-300g": ["leche-polvo-900g"],
  "cerveza-pilsen-six": ["papas-fritas-150g", "snack-queso-80g"],
  "refresco-cola-2l": ["papas-fritas-150g"],
  "cafe-molido-250g": ["azucar-blanca-1kg", "leche-polvo-900g"],
  "pasta-larga-1kg": ["salsa-tomate-397g", "queso-blanco-500g"],
  "panales-m-24": ["toallitas-humedas-80"],
  "harina-maiz-1kg": ["queso-blanco-500g", "mantequilla-250g"],
  "pan-canilla": ["mortadela-500g", "mantequilla-250g"],
  "arroz-1kg": ["caraotas-negras-500g"],
  "atun-lata-140g": ["mayonesa-445g"],
  "galletas-soda-240g": ["atun-lata-140g"],
};
