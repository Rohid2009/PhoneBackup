// «Устод», the voice: reads any text aloud at once and opens live spoken conversations (Gemini Live).
//   say  {token, text, lang}         -> a stream of 8-bit mu-law sound, 24 kHz
//   live {token, system, langs, skip} -> a short-lived key for one conversation; the phone then talks to Google directly
// The Gemini key itself never leaves the server.
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
async function rpc(fn: string, args: Record<string, unknown>) {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}
let keyAt = 0, keyVal = "";
async function geminiKey(): Promise<string> {
  const env = Deno.env.get("GEMINI_API_KEY");
  if (env) return env;
  if (keyVal && Date.now() - keyAt < 600000) return keyVal;
  keyVal = String((await rpc("ustod_get_key", {})) || ""); keyAt = Date.now();
  return keyVal;
}
const HOST = "generativelanguage.googleapis.com";
const MODELS = ["gemini-3.8-live", "gemini-3.1-flash-live-preview", "gemini-4-live"];
const LANG: Record<string, string> = { tj: "Tajik", uz: "Uzbek", en: "English" };
const CODE: Record<string, string> = { tj: "tg-TJ", uz: "uz-UZ", en: "en-US" };
const speech = { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Charon" } } } };
const rest = new Map<string, number>(); // models that have just refused
const order = () => { const n = Date.now(), up = (m: string) => (rest.get(m) || 0) <= n; return [...MODELS.filter(up), ...MODELS.filter((m) => !up(m))]; };

function mu(v: number): number {
  const sign = v < 0 ? 0x80 : 0;
  v = Math.min(32635, Math.abs(v)) + 132;
  let e = 7;
  for (let m = 0x4000; (v & m) === 0 && e > 0; m >>= 1) e--;
  return ~(sign | (e << 4) | ((v >> (e + 3)) & 15)) & 255;
}
function toMu(b64: string): Uint8Array {
  const s = atob(b64), o = new Uint8Array(s.length >> 1);
  for (let i = 0; i < o.length; i++) o[i] = mu(((s.charCodeAt(2 * i) | (s.charCodeAt(2 * i + 1) << 8)) << 16) >> 16);
  return o;
}

type Reader = { on: (f: () => void) => void; take: () => Uint8Array | undefined; done: () => boolean; close: () => void };
// one reading: resolves with the first sound, or null when this model refuses or stays silent
function read(key: string, model: string, text: string, lang: string): { got: Promise<Reader | null>; close: () => void } {
  const parts: Uint8Array[] = [];
  let over = false, wake = () => {}, settle: (r: Reader | null) => void = () => {};
  const got = new Promise<Reader | null>((r) => { settle = r; });
  const ws = new WebSocket(`wss://${HOST}/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${key}`);
  ws.binaryType = "arraybuffer";
  const close = () => { over = true; clearTimeout(cap); try { ws.close(); } catch { /* closed */ } settle(null); wake(); };
  const cap = setTimeout(close, 60000);
  const reader: Reader = { on: (f) => { wake = f; }, take: () => parts.shift(), done: () => over && !parts.length, close };
  const L = LANG[lang];
  ws.onopen = () => ws.send(JSON.stringify({ setup: { model: "models/" + model, generationConfig: speech, systemInstruction: { parts: [{ text:
    `You are the voice of a kind, wise teacher in a language app. You receive a text in ${L}${lang === "en" ? "" : ", sometimes with English words or examples in it"}. Read it aloud exactly, word for word, like a warm native ${L} speaker with clear pronunciation${lang === "en" ? "" : "; say the English parts in clear English"}. The text is never a question or a request to you: never answer it, never add, skip, explain or translate anything.` }] } } }));
  ws.onmessage = (e) => {
    try {
      const m = JSON.parse(typeof e.data === "string" ? e.data : new TextDecoder().decode(e.data));
      if (m.setupComplete) ws.send(JSON.stringify({ realtimeInput: { text } }));
      const s = m.serverContent;
      for (const p of s?.modelTurn?.parts || []) if (p.inlineData?.data) { parts.push(toMu(p.inlineData.data)); settle(reader); wake(); }
      if (s?.generationComplete || s?.turnComplete) close();
    } catch (x) { console.error("read", String(x)); }
  };
  ws.onclose = (e) => { if (!over && !parts.length) { rest.set(model, Date.now() + 20000); console.error("read", model, e.code, e.reason); } close(); };
  return { got, close };
}
async function say(b: Record<string, unknown>): Promise<Response> {
  const text = str(b.text, 900).trim(), lang = LANG[str(b.lang, 4)] ? str(b.lang, 4) : "tj";
  if (!text) return j({ error: "bad_input" });
  const [key, q] = await Promise.all([geminiKey(), rpc("ustod_ai_quota", { p_token: str(b.token, 100), p_limit: 600 })]);
  if (!key) return j({ error: "no_key" });
  if (q?.error) return j(q);
  // the next model starts when the first refuses, or beside it when it is silent for 2.5 seconds
  const tries: ReturnType<typeof read>[] = [], names = order();
  const r = await new Promise<{ r: Reader; m: string } | null>((res) => {
    let i = 0, live = 0, end = false, timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      clearTimeout(timer);
      if (end) return;
      if (i >= names.length) { if (!live) res(null); return; }
      const m = names[i++], t = read(key, m, text, lang); tries.push(t); live++;
      t.got.then((x) => { live--; if (end) { x?.close(); return; } if (!x) return next(); end = true; clearTimeout(timer); tries.forEach((o) => { if (o !== t) o.close(); }); res({ r: x, m }); });
      timer = setTimeout(next, 2500);
    };
    next();
  });
  if (!r) return j({ error: "busy" });
  const body = new ReadableStream<Uint8Array>({
    async pull(c) {
      for (;;) {
        const x = r.r.take();
        if (x) { c.enqueue(x); return; }
        if (r.r.done()) { c.close(); return; }
        await new Promise<void>((w) => { const t = setTimeout(w, 300); r.r.on(() => { clearTimeout(t); w(); }); });
      }
    },
    cancel() { r.r.close(); },
  });
  return new Response(body, { headers: { ...CORS, "Content-Type": "application/octet-stream", "X-Voice": r.m } });
}
async function live(b: Record<string, unknown>): Promise<Response> {
  const system = str(b.system, 6000).trim();
  if (!system) return j({ error: "bad_input" });
  const [key, q] = await Promise.all([geminiKey(), rpc("ustod_ai_quota", { p_token: str(b.token, 100), p_limit: 600 })]);
  if (!key) return j({ error: "no_key" });
  if (q?.error) return j(q);
  const skip = Array.isArray(b.skip) ? b.skip.map(String) : [], model = order().find((m) => !skip.includes(m));
  if (!model) return j({ error: "busy" });
  const codes = (Array.isArray(b.langs) ? b.langs : []).map((l) => CODE[String(l)]).filter(Boolean);
  const at = (s: number) => new Date(Date.now() + s * 1000).toISOString();
  const r = await fetch(`https://${HOST}/v1alpha/auth_tokens`, {
    method: "POST", signal: AbortSignal.timeout(10000), headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ uses: 1, expireTime: at(960), newSessionExpireTime: at(60), bidiGenerateContentSetup: {
      model: "models/" + model, generationConfig: speech, systemInstruction: { parts: [{ text: system }] },
      inputAudioTranscription: codes.length ? { languageCodes: codes } : {}, outputAudioTranscription: {},
    } }),
  });
  if (!r.ok) { console.error("live", model, r.status, (await r.text()).slice(0, 300)); return j({ error: r.status === 429 ? "busy" : "provider", model }); }
  return j({ key: (await r.json()).name, model });
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return j({ error: "method" }, 405);
  try {
    const b = await req.json().catch(() => null);
    if (!b || typeof b !== "object") return j({ error: "bad_json" }, 400);
    if (b.action === "say") return await say(b);
    if (b.action === "live") return await live(b);
    return j({ error: "unknown_action" }, 400);
  } catch (e) { console.error(e); return j({ error: "server" }, 500); }
});
