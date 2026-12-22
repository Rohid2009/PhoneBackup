// «Устод» — one edge function for accounts, progress sync, weekly league and the AI teacher.
// Secrets (set them in Supabase → Edge Functions → Secrets):
//   GEMINI_API_KEY    — Google AI Studio key (free tier); the owner can also type it inside the app (kept in Vault)
//   ANTHROPIC_API_KEY — Claude API key (paid, better quality)     [used first when present]
//   GEMINI_MODEL / ANTHROPIC_MODEL / AI_DAILY_LIMIT               [optional]
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const DAILY_AI = Number(Deno.env.get("AI_DAILY_LIMIT") ?? 250);
const j = (o: unknown, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");

async function rpc(fn: string, args: Record<string, unknown>) {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

// Gemini key: the secret if it is set, otherwise the one the owner typed in the app
let keyAt = 0, keyVal = "";
async function geminiKey(): Promise<string> {
  const env = Deno.env.get("GEMINI_API_KEY");
  if (env) return env;
  if (keyVal && Date.now() - keyAt < 600000) return keyVal;
  keyVal = String((await rpc("ustod_get_key", {})) || "");
  keyAt = Date.now();
  return keyVal;
}
async function setKey(b: Record<string, unknown>) {
  const token = str(b.token, 100), key = str(b.key, 400).trim();
  const c = await rpc("ustod_claim_owner", { p_token: token, p_code: str(b.code, 20) });
  if (c?.error) return c;
  if (!/^[\x21-\x7e]{20,400}$/.test(key)) return { error: "bad_key" };
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(20000) });
  await r.body?.cancel();
  if (r.status === 400 || r.status === 401 || r.status === 403) return { error: "bad_key" };
  if (!r.ok && r.status !== 429) return { error: "provider", status: r.status };
  const s = await rpc("ustod_set_key", { p_token: token, p_key: key });
  if (!s?.error) { keyVal = key; keyAt = Date.now(); }
  return s;
}

type Msg = { role: "user" | "assistant"; content: string };
function cleanMessages(b: Record<string, unknown>): Msg[] | null {
  let m: unknown = b.messages;
  if (typeof b.prompt === "string") m = [{ role: "user", content: b.prompt }];
  if (!Array.isArray(m) || !m.length || m.length > 60) return null;
  const out: Msg[] = [];
  let total = 0;
  for (const x of m) {
    if (!x || typeof x !== "object") return null;
    const role = (x as Msg).role === "assistant" ? "assistant" : "user";
    const content = String((x as Msg).content ?? "");
    total += content.length;
    if (total > 80000) return null;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content += "\n\n" + content; // merge same-role turns
    else out.push({ role, content });
  }
  if (out[0].role !== "user" || out[out.length - 1].role !== "user") return null;
  return out;
}

function parseJson(t: string): unknown {
  const s = t.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
  try { return JSON.parse(s); } catch { /* fall through */ }
  const a = s.indexOf("{"), z = s.lastIndexOf("}");
  if (a >= 0 && z > a) { try { return JSON.parse(s.slice(a, z + 1)); } catch { /* none */ } }
  return null;
}

async function askClaude(key: string, msgs: Msg[]) {
  const model = Deno.env.get("ANTHROPIC_MODEL") || "claude-haiku-5-5";
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    signal: AbortSignal.timeout(60000),
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model, max_tokens: 2000, messages: msgs }),
  });
  if (r.status === 401 || r.status === 403) return { error: "bad_key" };
  if (r.status === 429 || r.status === 529) return { error: "busy" };
  if (!r.ok) return { error: "provider", status: r.status };
  const d = await r.json();
  const text = (d.content || []).filter((p: { type: string }) => p.type === "text").map((p: { text: string }) => p.text).join("");
  return { text, model };
}

// a model that is slow or out of quota rests for a while, so the next question goes straight to one that answers
const rest = new Map<string, number>();
const tired = (m: string, ms: number) => rest.set(m, Date.now() + ms);
function ready(list: (string | undefined)[]): string[] {
  const all = [...new Set(list.filter(Boolean))] as string[], now = Date.now();
  return [...all.filter((m) => (rest.get(m) || 0) <= now), ...all.filter((m) => (rest.get(m) || 0) > now)];
}
// asks the first model; if it is silent for a few seconds the next one starts beside it, and the first good answer wins
function race<T>(models: string[], call: (m: string, sig: AbortSignal) => Promise<T | null>, gap = 2500, budget = 50000): Promise<T | null> {
  return new Promise((res) => {
    let i = 0, live = 0, done = false, timer: ReturnType<typeof setTimeout> | undefined;
    const ac = new AbortController();
    const fin = (v: T | null) => { if (done) return; done = true; clearTimeout(timer); clearTimeout(cap); ac.abort(); res(v); };
    const cap = setTimeout(() => fin(null), budget);
    const next = () => {
      clearTimeout(timer);
      if (done) return;
      if (i >= models.length) { if (!live) fin(null); return; }
      const m = models[i++], t0 = Date.now(); live++;
      call(m, ac.signal).then((v) => { live--; if (done) (v as { stop?: () => void } | null)?.stop?.(); else if (v) fin(v); else next(); }, (e) => {
        live--; if (Date.now() - t0 > 6000) tired(m, 300000);
        if (!done) { console.error("gemini", m, String(e)); next(); }
      });
      timer = setTimeout(next, gap);
    };
    next();
  });
}
const SCRIPT = "Tajik must be natural literary Tajik in Cyrillic only (with ғ ӣ қ ӯ ҳ ҷ); never use Arabic or Persian letters. Uzbek must be in Latin script with oʻ and gʻ.";
async function askGemini(key: string, msgs: Msg[], json: boolean, fast = false) {
  const body = {
    systemInstruction: { parts: [{ text: SCRIPT }] },
    contents: msgs.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
    generationConfig: { temperature: 0.8, maxOutputTokens: 4096, ...(json ? { responseMimeType: "application/json" } : {}) },
  };
  let last: Record<string, unknown> = { error: "provider" };
  const win = await race<Record<string, unknown>>(ready(fast ? FAST_MODELS : TEXT_MODELS), async (model, sig) => {
    const r = await gPost(key, `models/${model}:generateContent`, body, 45000, sig);
    if (r.bad) return { error: "bad_key" };
    if (!r.ok) { if (r.status !== 400) tired(model, 60000); last = { error: r.status === 429 ? "busy" : "provider", status: r.status }; return null; }
    const text = textOf(r.d);
    if (!text) { last = { error: "empty" }; return null; }
    return { text, model };
  }, fast ? 1500 : 2500);
  return win || last;
}

// ---------- voice: Gemini speaks and understands Tajik, Uzbek and English ----------
const GV = "https://generativelanguage.googleapis.com/v1beta";
const TEXT_MODELS = [Deno.env.get("GEMINI_MODEL"), "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash"];
const FAST_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash"]; // live talk and listening
// deno-lint-ignore no-explicit-any
const textOf = (d: any) => (d?.candidates?.[0]?.content?.parts || []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text || "").join("");
const LANG_NAME: Record<string, string> = { tj: "Tajik", uz: "Uzbek", en: "English" };
async function gPost(key: string, path: string, body: unknown, ms = 25000, sig?: AbortSignal): Promise<{ ok: boolean; d?: any; status?: number; bad?: boolean }> {
  let r: Response;
  try {
    r = await fetch(`${GV}/${path}`, {
      method: "POST", signal: sig ? AbortSignal.any([sig, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms),
      headers: { "x-goog-api-key": key, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    if (r.ok) return { ok: true, d: await r.json() };
  } catch (e) { if (sig) throw e; console.error("gemini", path, String(e)); return { ok: false, status: 0 }; }
  const t = (await r.text()).slice(0, 300);
  console.error("gemini", path, r.status, t);
  return { ok: false, status: r.status, bad: (r.status === 401 || r.status === 403 || r.status === 400) && /API key|API_KEY/i.test(t) };
}
// 16-bit sound -> 8-bit mu-law at the same 24 kHz: half the size, so it starts sooner on mobile internet
function mu(v: number): number {
  const sign = v < 0 ? 0x80 : 0;
  v = Math.min(32635, Math.abs(v)) + 132;
  let e = 7;
  for (let m = 0x4000; (v & m) === 0 && e > 0; m >>= 1) e--;
  return ~(sign | (e << 4) | ((v >> (e + 3)) & 15)) & 255;
}
const unb64 = (t: string) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
function pcmToMu(p: Uint8Array): Uint8Array {
  const o = new Uint8Array(p.length >> 1);
  for (let i = 0; i < o.length; i++) o[i] = mu(((p[2 * i] | (p[2 * i + 1] << 8)) << 16) >> 16);
  return o;
}
function wavMu(d: Uint8Array, rate = 24000): Uint8Array {
  const h = new DataView(new ArrayBuffer(58)), w = (o: number, t: string) => { for (let i = 0; i < 4; i++) h.setUint8(o + i, t.charCodeAt(i)); };
  w(0, "RIFF"); h.setUint32(4, 50 + d.length, true); w(8, "WAVE"); w(12, "fmt "); h.setUint32(16, 18, true); h.setUint16(20, 7, true); h.setUint16(22, 1, true);
  h.setUint32(24, rate, true); h.setUint32(28, rate, true); h.setUint16(32, 1, true); h.setUint16(34, 8, true); h.setUint16(36, 0, true);
  w(38, "fact"); h.setUint32(42, 4, true); h.setUint32(46, d.length, true); w(50, "data"); h.setUint32(54, d.length, true);
  const o = new Uint8Array(58 + d.length); o.set(new Uint8Array(h.buffer)); o.set(d, 58); return o;
}
function b64(d: Uint8Array): string { let t = ""; for (let i = 0; i < d.length; i += 8190) t += String.fromCharCode(...d.subarray(i, i + 8190)); return btoa(t); }
const TTS_MODELS = [Deno.env.get("GEMINI_TTS_MODEL"), "gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "gemini-3.1-flash-tts-preview"];
type Voice = { parts: AsyncGenerator<Uint8Array>; first: Uint8Array; model: string; stop: () => void };
// opens a speaking stream and waits for its first sound, so a silent model is dropped before anything is sent
async function openVoice(key: string, model: string, text: string, lang: string, sig: AbortSignal): Promise<Voice | null> {
  const ac = new AbortController(), stop = () => ac.abort();
  sig.addEventListener("abort", stop, { once: true });
  const style = `A warm, wise male teacher, native ${LANG_NAME[lang]} speaker, clear pronunciation, natural pace`;
  const r = await fetch(`${GV}/interactions?alt=sse`, {
    method: "POST", signal: ac.signal, headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({
      model, stream: true, input: [{ type: "user_input", content: [{ type: "text", text, annotations: [{ type: "speech_metadata", style }] }] }],
      response_format: { type: "audio", mime_type: "audio/l16", sample_rate: 24000 }, generation_config: { speech_config: [{ voice: "Charon" }] },
    }),
  });
  if (!r.ok || !r.body) { const t = (await r.text()).slice(0, 300); console.error("voice", model, r.status, t); tired(model, r.status === 429 ? 120000 : 60000); if (r.status === 429) voiceBusy = Date.now(); return null; }
  async function* sound() {
    const rd = r.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "", odd: Uint8Array = new Uint8Array(0);
    for (;;) {
      const { done, value } = await rd.read();
      if (done) return;
      buf += value;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.startsWith("data:") || !line.includes('"audio"')) continue;
        const d = (parseJson(line.slice(5)) as any)?.delta;
        if (typeof d?.data !== "string") continue;
        const x = unb64(d.data), p = new Uint8Array(odd.length + x.length); p.set(odd); p.set(x, odd.length);
        const n = p.length & ~1; odd = p.slice(n);
        if (n) yield pcmToMu(p.subarray(0, n));
      }
    }
  }
  const parts = sound(), f = await parts.next();
  if (f.done) { tired(model, 60000); return null; }
  sig.removeEventListener("abort", stop); // chosen: the race must not close it any more
  return { parts, first: f.value, model, stop };
}
let voiceBusy = 0;
async function tts(b: Record<string, unknown>): Promise<Response | Record<string, unknown>> {
  const text = str(b.text, 900).trim(), lang = LANG_NAME[str(b.lang, 4)] ? str(b.lang, 4) : "tj";
  if (!text) return { error: "bad_input" };
  const [key, q] = await Promise.all([geminiKey(), rpc("ustod_ai_quota", { p_token: str(b.token, 100), p_limit: DAILY_AI * 2 })]);
  if (!key) return { error: "no_key" };
  if (q?.error) return q;
  const t0 = Date.now(), v = await race<Voice>(ready(TTS_MODELS), (m, sig) => openVoice(key, m, text, lang, sig), 2800, 30000);
  if (!v) return { error: voiceBusy >= t0 ? "busy" : "provider" };
  if (b.stream === true) {
    const body = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(v.first); },
      async pull(c) { try { const n = await v.parts.next(); if (n.done) c.close(); else c.enqueue(n.value); } catch (e) { console.error("voice", String(e)); try { c.close(); } catch { /* closed */ } } },
      cancel() { v.stop(); },
    });
    return new Response(body, { headers: { ...CORS, "Content-Type": "application/octet-stream", "X-Voice": v.model } });
  }
  const all = [v.first]; for await (const p of v.parts) all.push(p);
  const d = new Uint8Array(all.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of all) { d.set(x, o); o += x.length; }
  return { audio: b64(wavMu(d)), mime: "audio/wav", model: v.model };
}
async function stt(b: Record<string, unknown>) {
  const audio = str(b.audio, 6000000), mime = str(b.mime, 60).split(";")[0] || "audio/webm", lang = LANG_NAME[str(b.lang, 4)] ? str(b.lang, 4) : "";
  if (audio.length < 500 || !/^audio\/[a-z0-9.+-]+$/.test(mime)) return { error: "bad_input" };
  const [key, q] = await Promise.all([geminiKey(), rpc("ustod_ai_quota", { p_token: str(b.token, 100), p_limit: DAILY_AI * 2 })]);
  if (!key) return { error: "no_key" };
  if (q?.error) return q;
  const prompt = "Write down exactly what this person says. They are a language learner from Tajikistan or Uzbekistan and speak Tajik, Uzbek or English, sometimes mixed" +
    (lang ? `; most likely ${LANG_NAME[lang]} here` : "") +
    ". Tajik: standard Cyrillic Tajik spelling with ғ ӣ қ ӯ ҳ ҷ, never Persian script and never Russian translation. Uzbek: Latin script with oʻ gʻ sh ch. English: normal spelling, and keep the learner's grammar mistakes exactly as spoken. Do not translate, correct, answer or add anything. If there is no speech, return an empty string." +
    ' Reply with JSON only: {"text": "...", "lang": "tj" | "uz" | "en"}';
  let busy = false;
  const win = await race<Record<string, unknown>>(ready(FAST_MODELS), async (model, sig) => {
    const r = await gPost(key, `models/${model}:generateContent`, {
      contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: { mimeType: mime, data: audio } }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 2048, responseMimeType: "application/json" },
    }, 40000, sig);
    if (r.bad) return { error: "bad_key" };
    if (!r.ok) { if (r.status === 429) busy = true; if (r.status !== 400) tired(model, 60000); return null; }
    const v = parseJson(textOf(r.d)) as { text?: string; lang?: string } | null;
    return v && typeof v.text === "string" ? { text: v.text.trim(), lang: v.lang || lang || null, model } : null;
  }, 1500);
  return win || { error: busy ? "busy" : "provider" };
}

async function ai(b: Record<string, unknown>) {
  const msgs = cleanMessages(b);
  if (!msgs) return { error: "bad_input" };
  const ck = Deno.env.get("ANTHROPIC_API_KEY");
  const [gk, q] = await Promise.all([geminiKey(), rpc("ustod_ai_quota", { p_token: str(b.token, 100), p_limit: DAILY_AI })]);
  if (!ck && !gk) return { error: "no_key" };
  if (q?.error) return q;
  const json = b.json !== false;
  const r: Record<string, unknown> = ck ? await askClaude(ck, msgs) : await askGemini(gk, msgs, json, b.fast === true);
  if (r.error === "bad_key") keyVal = "";
  if (r.error || typeof r.text !== "string") return r;
  const out: Record<string, unknown> = { text: r.text, provider: ck ? "claude" : "gemini", model: r.model, calls: q.calls, limit: DAILY_AI };
  if (json) { out.json = parseJson(r.text); if (out.json === null) out.error = "bad_json"; }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return j({ error: "method" }, 405);
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return j({ error: "bad_json" }, 400); }
  if (!b || typeof b !== "object") return j({ error: "bad_json" }, 400);
  const t = str(b.token, 100);
  try {
    switch (str(b.action, 30)) {
      case "status": {
        const g = await geminiKey();
        return j({ ok: true, ai: Deno.env.get("ANTHROPIC_API_KEY") ? "claude" : g ? "gemini" : null, voice: !!g });
      }
      case "set_key":
        return j(await setKey(b));
      case "register":
        return j(await rpc("ustod_register", { p_username: str(b.username, 40), p_name: str(b.name, 60), p_password: str(b.password, 100), p_lang: str(b.lang, 4) }));
      case "login":
        return j(await rpc("ustod_login", { p_username: str(b.username, 40), p_password: str(b.password, 100) }));
      case "logout":
        return j(await rpc("ustod_logout", { p_token: t }));
      case "me":
        return j(await rpc("ustod_me", { p_token: t }));
      case "sync":
        return j(await rpc("ustod_sync", { p_token: t, p_state: b.state ?? null, p_force: b.force === true }));
      case "league":
        return j(await rpc("ustod_league", { p_token: t }));
      case "add_friend":
        return j(await rpc("ustod_add_friend", { p_token: t, p_username: str(b.username, 40) }));
      case "profile":
        return j(await rpc("ustod_set_profile", { p_token: t, p_name: str(b.name, 60), p_lang: str(b.lang, 4) }));
      case "ai":
        return j(await ai(b));
      case "tts":
        { const v = await tts(b); return v instanceof Response ? v : j(v); }
      case "stt":
        return j(await stt(b));
      default:
        return j({ error: "unknown_action" }, 400);
    }
  } catch (e) {
    console.error(e);
    return j({ error: "server" }, 500);
  }
});
