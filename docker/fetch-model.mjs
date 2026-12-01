// Nur für den Image-Bau (Dockerfile, Stufe model): lädt das Embedding-Modell
// der Suche in TRANSFORMERS_CACHE_DIR, damit der Container zur Laufzeit
// nichts aus dem Netz holt (TRANSFORMERS_OFFLINE=1). Rechnet einmal zur Probe
// ein Embedding. Modell und Genauigkeit wie lib/search/embedder.ts.
//
//   TRANSFORMERS_CACHE_DIR=/opt/models node docker/fetch-model.mjs
import { env, pipeline } from "@huggingface/transformers";

const model = "Xenova/multilingual-e5-small";
const dir = process.env.TRANSFORMERS_CACHE_DIR;
if (!dir) {
  console.error("TRANSFORMERS_CACHE_DIR fehlt.");
  process.exit(1);
}
env.cacheDir = dir;

const extractor = await pipeline("feature-extraction", model, { dtype: "q8" });
const out = await extractor("passage: Probe", { pooling: "mean", normalize: true });
const dim = out.dims.at(-1);
console.log(`[fetch-model] ${model} in ${dir} geladen, Dimension ${dim}.`);
if (dim !== 384) process.exit(1);
