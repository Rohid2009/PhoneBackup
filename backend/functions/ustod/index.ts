// «Устод» — one edge function for accounts, progress sync, weekly league and the AI teacher.
// Secrets (set them in Supabase → Edge Functions → Secrets):
//   GEMINI_API_KEY    — Google AI Studio key (free tier)          [used when no Claude key]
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

async function askGemini(key: string, msgs: Msg[], json: boolean) {
  const models = [...new Set([Deno.env.get("GEMINI_MODEL"), "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.1-flash-lite"].filter(Boolean))] as string[];
  const body = JSON.stringify({
    contents: msgs.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
    generationConfig: { temperature: 0.8, maxOutputTokens: 4096, ...(json ? { responseMimeType: "application/json" } : {}) },
  });
  let last: Record<string, unknown> = { error: "provider" };
  for (const model of models) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      signal: AbortSignal.timeout(60000),
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body,
    });
    if (r.status === 401 || r.status === 403) {
      const t = await r.text();
      if (/API key|API_KEY|permission/i.test(t)) return { error: "bad_key" };
      last = { error: "provider", status: r.status }; continue;
    }
    if (r.status === 429) { last = { error: "busy" }; continue; }      // each model has its own free quota
    if (r.status === 404 || r.status === 400) { last = { error: "provider", status: r.status }; continue; }
    if (!r.ok) { last = { error: "provider", status: r.status }; continue; }
    const d = await r.json();
    const parts = d?.candidates?.[0]?.content?.parts || [];
    const text = parts.filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text || "").join("");
    if (!text) { last = { error: "empty" }; continue; }
    return { text, model };
  }
  return last;
}

async function ai(b: Record<string, unknown>) {
  const msgs = cleanMessages(b);
  if (!msgs) return { error: "bad_input" };
  const ck = Deno.env.get("ANTHROPIC_API_KEY"), gk = Deno.env.get("GEMINI_API_KEY");
  if (!ck && !gk) return { error: "no_key" };
  const q = await rpc("ustod_ai_quota", { p_token: str(b.token, 100), p_limit: DAILY_AI });
  if (q?.error) return q;
  const json = b.json !== false;
  const r: Record<string, unknown> = ck ? await askClaude(ck, msgs) : await askGemini(gk!, msgs, json);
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
      case "status":
        return j({ ok: true, ai: Deno.env.get("ANTHROPIC_API_KEY") ? "claude" : Deno.env.get("GEMINI_API_KEY") ? "gemini" : null });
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
      default:
        return j({ error: "unknown_action" }, 400);
    }
  } catch (e) {
    console.error(e);
    return j({ error: "server" }, 500);
  }
});
