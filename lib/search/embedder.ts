/**
 * Sinngemäße Suche: Embedding-Modell `Xenova/multilingual-e5-small` (q8,
 * 384 Dimensionen, normalisiert) über `@huggingface/transformers` — wie im
 * Vorbild „Digital Brain“. Ein Modell je Prozess, erst beim ersten Bedarf
 * geladen (Indexierung im Hintergrund bzw. erste Suchanfrage).
 *
 * e5 erwartet Präfixe: "passage: " für Inhalte, "query: " für Anfragen.
 * Vektoren sind normalisiert — Kosinus-Ähnlichkeit = Skalarprodukt.
 *
 * Umgebung:
 *  - SEARCH_EMBEDDINGS=off: Modell nie laden, Suche nur im Volltext.
 *  - TRANSFORMERS_CACHE_DIR: Ordner des Modells (im Image eingebacken unter
 *    /opt/models; lokal Standard ./data/models, beim ersten Laden aus dem Netz).
 *  - TRANSFORMERS_OFFLINE=1: nie aus dem Netz laden (im Image gesetzt).
 *  - SEARCH_EMBED_THREADS: Rechen-Threads des Modells (Standard 1 — schont
 *    eine kleine NAS; mehr rechnet schneller, belegt aber mehr Kerne).
 *
 * Schlägt das Laden fehl, bleibt die Suche beim Volltext; ein neuer Versuch
 * folgt frühestens nach RETRY_MS (keine Fehlerschleife im Hintergrund).
 */
/** Umgebungsvariablen (process.env oder ein Ersatz in Tests). */
type Env = Record<string, string | undefined>;

import path from "node:path";

export const EMBEDDING_MODEL = "Xenova/multilingual-e5-small";
export const EMBEDDING_DIMENSIONS = 384;
/**
 * Abschnitte je Modellaufruf: einer. Der Aufruf blockiert den Haupt-Thread,
 * und die Blockade wächst mit dem Stapel (gemessen mit einem Thread: 1 →
 * 39 ms, 4 → 134 ms, 8 → 267 ms längster Aufruf), während die Zeit je
 * Abschnitt gleich bleibt (~33 ms). Auch die Speicherspitze wächst mit dem
 * Stapel (4 → +64 MB, 16 → +236 MB über dem geladenen Modell).
 */
export const EMBED_BATCH_SIZE = 1;
const RETRY_MS = 10 * 60_000;
/** Standard für SEARCH_EMBED_THREADS. */
export const DEFAULT_EMBED_THREADS = 1;

/** Rechen-Threads des Modells aus der Umgebung (1–32, sonst der Standard). */
export function embedThreads(env: Env = process.env): number {
  const n = Number.parseInt((env.SEARCH_EMBED_THREADS ?? "").trim(), 10);
  return Number.isFinite(n) && n >= 1 && n <= 32 ? n : DEFAULT_EMBED_THREADS;
}

/** Bettet Texte ein, die das Präfix schon tragen; liefert normalisierte Vektoren. */
export type EmbedFn = (texts: string[]) => Promise<Float32Array[]>;

type Extractor = (
  texts: string | string[],
  opts: { pooling: "mean"; normalize: boolean },
) => Promise<{ dims: number[]; data: Float32Array | number[] }>;

type TransformersEnv = { cacheDir: string | null; allowRemoteModels: boolean };

const state = globalThis as unknown as {
  __searchEmbedder?: Promise<EmbedFn>;
  __searchEmbedderFailedAt?: number;
  __searchEmbedderOverride?: EmbedFn | null;
  __searchEmbedderError?: string;
};

export function embeddingsEnabled(env: Env = process.env): boolean {
  if (state.__searchEmbedderOverride) return true;
  const v = (env.SEARCH_EMBEDDINGS ?? "").trim().toLowerCase();
  return !(v === "off" || v === "false" || v === "0" || v === "aus");
}

/** Einstellungen für @huggingface/transformers aus der Umgebung (auch für docker/fetch-model.mjs). */
export function applyTransformersEnv(env: TransformersEnv, vars: Env = process.env): void {
  env.cacheDir = vars.TRANSFORMERS_CACHE_DIR || path.resolve(process.cwd(), "data", "models");
  if (vars.TRANSFORMERS_OFFLINE === "1" || vars.TRANSFORMERS_OFFLINE === "true") env.allowRemoteModels = false;
}

async function loadModel(): Promise<EmbedFn> {
  // Erst zur Laufzeit laden: native Bibliothek (onnxruntime-node), nicht gebündelt
  // (next.config.mjs, serverExternalPackages).
  const t = await import("@huggingface/transformers");
  applyTransformersEnv(t.env as unknown as TransformersEnv);
  // Threads begrenzen: Ohne Angabe nimmt onnxruntime alle Kerne — dann
  // konkurrieren Modell, Import und Anfragen um jeden Kern.
  const threads = embedThreads();
  const extractor = (await t.pipeline("feature-extraction", EMBEDDING_MODEL, {
    dtype: "q8",
    session_options: { intraOpNumThreads: threads, interOpNumThreads: 1, executionMode: "sequential" },
  })) as unknown as Extractor;
  console.log(`[suche] Modell geladen (${threads} Thread${threads === 1 ? "" : "s"}).`);
  return async (texts) => {
    const out: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
      const batch = texts.slice(i, i + EMBED_BATCH_SIZE);
      const res = await extractor(batch, { pooling: "mean", normalize: true });
      const dim = res.dims[res.dims.length - 1];
      if (dim !== EMBEDDING_DIMENSIONS) throw new Error(`Embedding hat ${dim} statt ${EMBEDDING_DIMENSIONS} Dimensionen.`);
      const data = res.data instanceof Float32Array ? res.data : Float32Array.from(res.data);
      for (let r = 0; r < batch.length; r++) out.push(data.slice(r * dim, (r + 1) * dim));
    }
    return out;
  };
}

/**
 * Das Modell (einmal je Prozess). null, wenn abgeschaltet oder zuletzt
 * fehlgeschlagen (dann erst nach RETRY_MS ein neuer Versuch).
 */
export function getEmbedder(): Promise<EmbedFn> | null {
  if (state.__searchEmbedderOverride) return Promise.resolve(state.__searchEmbedderOverride);
  if (!embeddingsEnabled()) return null;
  if (!state.__searchEmbedder) {
    if (state.__searchEmbedderFailedAt && Date.now() - state.__searchEmbedderFailedAt < RETRY_MS) return null;
    state.__searchEmbedder = loadModel().then(
      (fn) => {
        state.__searchEmbedderError = undefined;
        return fn;
      },
      (err) => {
        state.__searchEmbedder = undefined;
        state.__searchEmbedderFailedAt = Date.now();
        state.__searchEmbedderError = (err as Error).message;
        console.error("[suche] Modell für die sinngemäße Suche nicht geladen — es bleibt beim Volltext:", (err as Error).message);
        throw err;
      },
    );
    // Unbeobachtete Ablehnung vermeiden; Aufrufer sehen den Fehler selbst.
    state.__searchEmbedder.catch(() => undefined);
  }
  return state.__searchEmbedder;
}

/** Ist das Modell schon geladen (ohne zu warten)? */
export function embedderStatus(): { enabled: boolean; error: string | null } {
  return { enabled: embeddingsEnabled(), error: state.__searchEmbedderError ?? null };
}

/** Nur für Tests: Ersatz-Embedder (null = wieder das echte Modell). */
export function setEmbedderForTests(fn: EmbedFn | null): void {
  state.__searchEmbedderOverride = fn;
}

// ---------------------------------------------------------------------------
// Speicherform: 384 × float32, little-endian, als bytea
// ---------------------------------------------------------------------------

export function vectorToBytes(v: Float32Array): Buffer {
  if (v.length !== EMBEDDING_DIMENSIONS) throw new Error("Ungültiger Vektor.");
  const buf = Buffer.alloc(v.length * 4);
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (!Number.isFinite(x)) throw new Error("Ungültiger Vektor.");
    buf.writeFloatLE(x, i * 4);
  }
  return buf;
}

export function bytesToVector(b: Uint8Array): Float32Array | null {
  if (b.byteLength !== EMBEDDING_DIMENSIONS * 4) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = new Float32Array(EMBEDDING_DIMENSIONS);
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
