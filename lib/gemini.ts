/** Gemini client. Gemini is the contextualiser: it condenses everything Exa and Apify
 *  found into ranked concepts and the text-to-3D prompt that drives generation. */

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export type GeminiSchema = Record<string, unknown>;

function creds() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY missing from .env.local");
  return { key, model: process.env.GEMINI_MODEL || "gemini-3.5-flash" };
}

type Candidate = { content?: { parts?: { text?: string }[] }; finishReason?: string };

/** Structured JSON call. Uses Gemini's native responseSchema so we never parse fences. */
export async function geminiJson<T>(system: string, user: string, schema: GeminiSchema, temperature = 0.7): Promise<T> {
  const { key, model } = creds();
  const res = await fetch(`${BASE}/${model}:generateContent?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: {
        temperature,
        responseMimeType: "application/json",
        responseSchema: schema,
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Gemini ${res.status} (${model}): ${body.slice(0, 400)}`);
  }

  const json = (await res.json()) as { candidates?: Candidate[]; promptFeedback?: unknown };
  const cand = json.candidates?.[0];
  if (!cand) throw new Error(`Gemini returned no candidate: ${JSON.stringify(json).slice(0, 300)}`);
  if (cand.finishReason && !["STOP", "MAX_TOKENS"].includes(cand.finishReason)) {
    throw new Error(`Gemini stopped early: ${cand.finishReason}`);
  }

  // a response can arrive split across several parts; thought parts carry no text
  const text = (cand.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
  if (!text) throw new Error("Gemini returned an empty response body");

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Gemini returned non-JSON despite responseSchema: ${text.slice(0, 300)}`);
  }
}

/** Plain-text call, for the human-readable market brief. */
export async function geminiText(system: string, user: string, temperature = 0.6): Promise<string> {
  const { key, model } = creds();
  const res = await fetch(`${BASE}/${model}:generateContent?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { temperature },
    }),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status} (${model}): ${(await res.text()).slice(0, 400)}`);
  const json = (await res.json()) as { candidates?: Candidate[] };
  const text = (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
  if (!text) throw new Error("Gemini returned an empty response body");
  return text;
}
