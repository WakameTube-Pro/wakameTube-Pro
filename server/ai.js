"use strict";
// ============================================================
// AIチャット (サーバー側のみ)
// ------------------------------------------------------------
// OpenAI 互換の /chat/completions をサーバーから呼び出す。
// ・ベースURLとAPIキーは環境変数で変えられる (AI_API_BASE / AI_API_KEY)
// ・キーはクライアントへ一切返さない (モデル一覧にもエラー文にも含めない)
// ・モデル一覧は /models から取得して 10 分キャッシュ。国・提供元・無料かどうかを付けて返す
// ・入力は長さと件数を制限し、会話は user / assistant だけを通す
// ============================================================

const BASE_URL = (process.env.AI_API_BASE || "https://opencode.ai/inference/openai/v1").replace(/\/+$/, "");
// 環境変数が無ければ、依頼時に指定されたキーを使う (サーバー内の既定値。画面には出さない)
const PREFERRED_DEFAULT = process.env.AI_DEFAULT_MODEL || "deepseek-v4.1-flash-free";

const MODEL_TTL = 10 * 60 * 1000;
function timeoutEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}
const CHAT_TIMEOUT = timeoutEnv("AI_CHAT_TIMEOUT_MS", 75 * 1000);
// 複数モデルへ順に試す場合でも、モデル一覧の取得を含めた1リクエスト全体で
// 75秒を超えないようにする。AI_CHAT_TOTAL_TIMEOUT_MSで変更できる。
const CHAT_TOTAL_TIMEOUT = timeoutEnv("AI_CHAT_TOTAL_TIMEOUT_MS", 75 * 1000);
const MAX_MESSAGES = 30;
const MAX_TOTAL_CHARS = 24000;
const MAX_ONE_CHARS = 6000;
const SYSTEM_PROMPT = "You are a helpful, friendly AI assistant. Reply in the same language as the user's message (usually Japanese). Use plain, concise explanations. When you show code, wrap it in fenced code blocks.";

// 国・地域の並びと表示名
const REGIONS = [
  { key: "us", label: "アメリカ", flag: "🇺🇸" },
  { key: "cn", label: "中国", flag: "🇨🇳" },
  { key: "jp", label: "日本", flag: "🇯🇵" },
  { key: "other", label: "その他", flag: "🌐" },
];
const REGION_RANK = { us: 0, cn: 1, jp: 2, other: 3 };

// モデルIDの先頭から提供元と地域を推定する
const VENDORS = [
  [/^(gpt|chatgpt|o\d|whisper|sora|text-embedding|gpt-image|gpt-live|gpt-transcribe)/i, "OpenAI", "us"],
  [/^claude/i, "Anthropic", "us"],
  [/^(gemini|gemma|veo|imagen|nano-banana)/i, "Google", "us"],
  [/^grok/i, "xAI", "us"],
  [/^nemotron/i, "NVIDIA", "us"],
  [/^(amazon|nova-)/i, "Amazon", "us"],
  [/^voyage/i, "Voyage AI", "us"],
  [/^(mistral|codestral|voxtral)/i, "Mistral AI (フランス)", "other"],
  [/^(deepseek)/i, "DeepSeek", "cn"],
  [/^(qwen)/i, "Alibaba (Qwen)", "cn"],
  [/^(glm)/i, "Zhipu AI (GLM)", "cn"],
  [/^(kimi)/i, "Moonshot AI (Kimi)", "cn"],
  [/^(minimax)/i, "MiniMax", "cn"],
  [/^(mimo)/i, "Xiaomi (MiMo)", "cn"],
  [/^(bge)/i, "BAAI", "cn"],
  [/^seed(ance|ream)/i, "ByteDance", "cn"],
  [/^(hy\d)/i, "Tencent (Hunyuan)", "cn"],
  [/^(kotoba|sarashina|llm-jp|pfcli|plamo|tsuzumi|karakuri)/i, "日本", "jp"],
  [/^big-pickle/i, "OpenCode", "other"],
];
const REGION_BY_KEY = Object.fromEntries(REGIONS.map((r) => [r.key, r]));

// チャットに使えない種類 (埋め込み・画像・動画・音声など) を除く
const NON_CHAT = /(embed|embedding|image|video|tts|transcribe|whisper|kokoro|veo|seedance|seedream|sora|imagen|nano-banana|moderation|realtime|audio|live-)/i;

function cleanStr(v, max) {
  return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";
}

function describe(id, raw) {
  const r = raw || {};
  const hit = VENDORS.find(([re]) => re.test(id));
  const region = (hit && hit[2]) || "other";
  const vendor = (hit && hit[1]) || "その他";
  let free = /-free$/i.test(id);
  const price = r.cost && r.cost.text && r.cost.text.output && r.cost.text.output.price;
  if (typeof price === "number" && price === 0) free = true;
  // 表示名: 上流の name が無ければIDから作る
  let name = cleanStr(r.name, 60) || id;
  return {
    id: cleanStr(id, 80),
    name,
    vendor,
    region,
    regionLabel: REGION_BY_KEY[region] ? REGION_BY_KEY[region].label : "その他",
    flag: REGION_BY_KEY[region] ? REGION_BY_KEY[region].flag : "🌐",
    free,
    context: (r.limit && Number(r.limit.context)) || null,
    description: cleanStr(r.description, 140),
  };
}

function isChatModel(m) {
  if (!m || typeof m.id !== "string" || !m.id) return false;
  if (NON_CHAT.test(m.id)) return false;
  if (m.type && m.type !== "chat") return false;
  if (m.capabilities && m.capabilities.image_generation === true) return false;
  return true;
}

// 上流から取れなかったときの予備 (一覧が空でも画面を動かすため)
// -free サフィックス付きは無料モデルとして画面に「無料」バッジを表示
const FALLBACK_IDS = [
  // OpenCode Inference / OpenRouter 系 無料モデル (主要)
  "deepseek-v4.1-flash-free", "deepseek-chat-free", "deepseek-coder-free",
  "qwen3-8b-free", "qwen3-32b-free", "qwen3-72b-free",
  "llama-3.3-70b-instruct-free", "llama-3.1-70b-instruct-free",
  "llama-3.1-8b-instruct-free", "llama-3.2-3b-instruct-free", "llama-3.2-1b-instruct-free",
  "gemma-2-9b-it-free", "gemma-2-2b-it-free", "gemma-3-1b-it-free",
  "mistral-7b-instruct-free", "mixtral-8x7b-instruct-free",
  "nemotron-mini-free", "nemotron-nano-free",
  // 中国系無料モデル
  "kimi-k2-free", "kimi-k2.5-free", "glm-4.5-flash-free", "glm-4.5-air-free",
  "minimax-m3-free", "minimax-m1-free",
  // その他系無料モデル
  "big-pickle", "flint-1.1-free", "iceman-free", "muse-ember-1.1-free",
  // 有料も含む（上流で無料枠があるもの・試行価値あり）
  "gpt-5.4-nano", "gpt-5.4-mini", "claude-haiku-5-5", "gemini-3.5-flash-lite", "grok-4.7",
  "deepseek-v4.1-flash", "glm-5.3-flash", "kimi-k3", "minimax-m3", "qwen3.8-flash",
];

// 無料モデルの利用上限に達したとき、自動試行する代替モデル (同ベンダー/同地域優先)
const FALLBACK_BY_VENDOR = {
  deepseek: ["deepseek-coder-free", "deepseek-chat-free", "qwen3-8b-free", "gemma-2-2b-it-free", "mistral-7b-instruct-free"],
  qwen: ["qwen3-8b-free", "qwen3-32b-free", "deepseek-v4.1-flash-free", "gemma-2-9b-it-free"],
  llama: ["llama-3.2-3b-instruct-free", "llama-3.2-1b-instruct-free", "gemma-2-2b-it-free", "mistral-7b-instruct-free"],
  gemma: ["gemma-2-2b-it-free", "gemma-2-9b-it-free", "mistral-7b-instruct-free", "llama-3.2-1b-instruct-free"],
  mistral: ["mistral-7b-instruct-free", "gemma-2-2b-it-free", "llama-3.2-1b-instruct-free"],
  nemotron: ["nemotron-nano-free", "gemma-2-2b-it-free", "llama-3.2-1b-instruct-free"],
  kimi: ["kimi-k2-free", "glm-4.5-flash-free", "qwen3-8b-free"],
  glm: ["glm-4.5-flash-free", "qwen3-8b-free", "deepseek-v4.1-flash-free"],
  minimax: ["minimax-m1-free", "qwen3-8b-free", "deepseek-v4.1-flash-free"],
  "big-pickle": ["big-pickle", "deepseek-v4.1-flash-free", "qwen3-8b-free"],
  openrouter: ["big-pickle", "deepseek-v4.1-flash-free", "qwen3-8b-free", "gemma-2-2b-it-free"],
};

function guessVendor(modelId) {
  const id = (modelId || "").toLowerCase();
  for (const key of Object.keys(FALLBACK_BY_VENDOR)) {
    if (id.includes(key)) return key;
  }
  if (id.includes("deepseek")) return "deepseek";
  if (id.includes("qwen")) return "qwen";
  if (id.includes("llama")) return "llama";
  if (id.includes("gemma")) return "gemma";
  if (id.includes("mistral") || id.includes("mixtral")) return "mistral";
  if (id.includes("nemotron")) return "nemotron";
  if (id.includes("kimi")) return "kimi";
  if (id.includes("glm")) return "glm";
  if (id.includes("minimax")) return "minimax";
  return "openrouter";
}

function getFallbackModels(modelId) {
  const vendor = guessVendor(modelId);
  const list = FALLBACK_BY_VENDOR[vendor] || FALLBACK_BY_VENDOR["openrouter"];
  // 自分自身は除外
  return list.filter((m) => m !== modelId);
}

function finalizeList(rawList) {
  const seen = new Set();
  const models = [];
  for (const raw of rawList || []) {
    if (!isChatModel(raw)) continue;
    const m = describe(raw.id, raw);
    if (!m.id || seen.has(m.id)) continue;
    seen.add(m.id);
    models.push(m);
  }
  models.sort((a, b) => {
    if (a.free !== b.free) return a.free ? -1 : 1;
    const r = (REGION_RANK[a.region] ?? 9) - (REGION_RANK[b.region] ?? 9);
    if (r !== 0) return r;
    return a.name.localeCompare(b.name, "ja");
  });
  const counts = {};
  for (const r of REGIONS) counts[r.key] = models.filter((m) => m.region === r.key).length;
  const regions = REGIONS.filter((r) => counts[r.key] > 0).map((r) => ({ key: r.key, label: r.label, flag: r.flag, count: counts[r.key] }));
  let defaultModel = PREFERRED_DEFAULT;
  if (!models.some((m) => m.id === defaultModel)) {
    const firstFree = models.find((m) => m.free);
    defaultModel = (firstFree && firstFree.id) || (models[0] && models[0].id) || PREFERRED_DEFAULT;
  }
  return { models, regions, defaultModel };
}

let modelCache = null; // { at, data }
let modelInflight = null;

// APIキー優先順位: 引数 > 環境変数。ヘッダからの入力も長さを制限する。
function resolveKey(apiKey) {
  const supplied = typeof apiKey === "string" ? apiKey.trim().slice(0, 512) : "";
  const configured = typeof process.env.AI_API_KEY === "string" ? process.env.AI_API_KEY.trim().slice(0, 512) : "";
  return supplied || configured;
}

async function fetchModels(apiKey, options = {}) {
  const key = resolveKey(apiKey);
  if (!key) throw new Error("AI_API_KEY is not configured");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  const externalSignal = options && options.signal;
  const signal = externalSignal ? AbortSignal.any([ctrl.signal, externalSignal]) : ctrl.signal;
  try {
    const r = await fetch(BASE_URL + "/models", {
      headers: { Authorization: "Bearer " + key, Accept: "application/json" },
      signal,
    });
    if (!r.ok) throw new Error("models HTTP " + r.status);
    const j = await r.json();
    const list = Array.isArray(j && j.data) ? j.data : (Array.isArray(j) ? j : []);
    const fin = finalizeList(list);
    if (!fin.models.length) throw new Error("models empty");
    return { ...fin, fallback: false };
  } finally {
    clearTimeout(timer);
  }
}

function abortReason(signal) {
  return signal.reason || Object.assign(new Error("aborted"), { name: "AbortError" });
}

// 共有中のモデル取得を、呼び出し側の総時間制限だけ中断する。共有元の
// fetch は既存の12秒制限で終わるため、他のリクエストのキャッシュも壊さない。
function withAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => { signal.removeEventListener("abort", onAbort); resolve(value); },
      (error) => { signal.removeEventListener("abort", onAbort); reject(error); }
    );
  });
}

async function getModels(apiKey, options = {}) {
  const signal = options && options.signal;
  if (signal && signal.aborted) throw abortReason(signal);
  // クライアントキーが指定されている場合はキャッシュを使わず毎回取得
  if (!apiKey) {
    if (modelCache && Date.now() - modelCache.at < MODEL_TTL) return modelCache.data;
    if (!modelInflight) {
      modelInflight = fetchModels(apiKey)
        .then((data) => { modelCache = { at: Date.now(), data }; return data; })
        .catch((e) => {
          console.error("[ai] models fetch failed:", e.message || e);
          if (modelCache) return modelCache.data;
          return { ...finalizeList(FALLBACK_IDS.map((id) => ({ id, type: "chat" }))), fallback: true };
        })
        .finally(() => { modelInflight = null; });
    }
    return withAbort(modelInflight, signal);
  }
  return fetchModels(apiKey, { signal });
}

function findModel(models, id) {
  return models.find((m) => m.id === id) || null;
}

// 上流エラーを、キーを含まない日本語のメッセージに変える
function upstreamError(status, body) {
  let type = "", message = "";
  try {
    const j = JSON.parse(body);
    const e = (j && j.error) || j || {};
    type = String(e.type || (j && j.type) || "");
    message = String(e.message || "");
  } catch (e) { /* 非JSON */ }
  const err = new Error("upstream");
  err.upstreamStatus = status;
  if (status === 402) {
    err.httpStatus = 402; err.code = "balance";
    err.userMessage = "AIの残高が不足しているため利用できません。APIキーの残高・プランを確認してください。";
  } else if (status === 429 || /FreeUsageLimit/i.test(type) || /free usage limit/i.test(message)) {
    err.httpStatus = 429; err.code = "limit";
    err.userMessage = "無料モデルの利用上限に達しました。少し時間をおいて試すか、別のモデル（有料プラン）を選んでください。";
  } else if (status === 401 || status === 403) {
    err.httpStatus = 502; err.code = "auth";
    err.userMessage = "AIの認証に失敗しました。サーバーのAPIキー設定を確認してください。";
  } else if (/model is unavailable|not found|does not exist/i.test(message)) {
    err.httpStatus = 502; err.code = "model";
    err.userMessage = "このモデルは現在利用できません。別のモデルを選んでください。";
  } else if (status === 400) {
    err.httpStatus = 400; err.code = "bad_request";
    err.userMessage = "AIへのリクエストが受け付けられませんでした。会話を短くするか、別のモデルを試してください。";
  } else {
    err.httpStatus = 502; err.code = "upstream";
    err.userMessage = "AIから応答を取得できませんでした。時間をおいて試してください。";
  }
  err.detail = message.slice(0, 200);
  return err;
}

function validateMessages(input) {
  if (!Array.isArray(input)) return { error: "messages は配列で指定してください。" };
  if (input.length === 0) return { error: "メッセージが空です。" };
  if (input.length > MAX_MESSAGES) return { error: `メッセージが多すぎます（最大${MAX_MESSAGES}件）。新しい会話を始めてください。` };
  const out = [];
  let total = 0;
  for (const raw of input) {
    if (!raw || typeof raw !== "object") return { error: "メッセージの形式が正しくありません。" };
    const role = raw.role === "assistant" ? "assistant" : raw.role === "user" ? "user" : null;
    if (!role) return { error: "role は user か assistant だけを指定できます。" };
    let content = typeof raw.content === "string" ? raw.content : "";
    content = content.replace(/\u0000/g, "").trim();
    if (!content) return { error: "空のメッセージは送信できません。" };
    if (content.length > MAX_ONE_CHARS) return { error: `1回のメッセージは${MAX_ONE_CHARS}文字までです。` };
    total += content.length;
    if (total > MAX_TOTAL_CHARS) return { error: `会話が長すぎます（合計${MAX_TOTAL_CHARS}文字まで）。新しい会話を始めてください。` };
    out.push({ role, content });
  }
  // 先頭は user から始まるように整える / 最後は user であること
  while (out.length && out[0].role !== "user") out.shift();
  if (!out.length || out[out.length - 1].role !== "user") return { error: "最後はユーザーのメッセージである必要があります。" };
  return { messages: out };
}

// 指定モデルでチャットを試行し、レート制限エラーなら代替モデルを順に試す
// 総時間のAbortControllerを here で作り、モデル一覧・本文読み込み・各候補まで
// 同じsignalで束ねる。finallyでタイマーを必ず解放する。
async function chatWithFallback(body, apiKey) {
  const totalController = new AbortController();
  const totalTimer = setTimeout(() => totalController.abort(), CHAT_TOTAL_TIMEOUT);
  try {
    return await chatWithFallbackWithin(body, apiKey, totalController.signal);
  } finally {
    clearTimeout(totalTimer);
  }
}

async function chatWithFallbackWithin(body, apiKey, totalSignal) {
  const chatStartedAt = Date.now();
  const key = resolveKey(apiKey);
  const input = body && typeof body === "object" ? body : {};
  const modelId = cleanStr(input.model, 80);
  if (!modelId) return { status: 400, json: { ok: false, code: "bad_request", error: "モデルを選んでください。" } };
  if (!key) return { status: 503, json: { ok: false, code: "not_configured", error: "AI_API_KEY または APIキーの入力が必要です。" } };

  const v = validateMessages(input.messages);
  if (v.error) return { status: 400, json: { ok: false, code: "bad_request", error: v.error } };

  // 環境変数のキーならモデル一覧のキャッシュを使い、利用者が入力したキーだけ
  // 毎回取得するよう getModels(apiKey) に渡す (resolve したキーを渡さない)
  let modelData;
  try {
    modelData = await getModels(apiKey, { signal: totalSignal });
  } catch (e) {
    if (totalSignal.aborted) {
      return { status: 504, json: { ok: false, code: "timeout", error: "AIからの応答がタイムアウトしました。もう一度試してください。" } };
    }
    console.error("[ai] model lookup failed:", e && e.message ? e.message : e);
    return { status: 502, json: { ok: false, code: "models", error: "AIのモデル一覧を取得できませんでした。APIキーの設定を確認してください。" } };
  }
  const { models } = modelData || {};
  if (!Array.isArray(models)) {
    return { status: 502, json: { ok: false, code: "models", error: "AIのモデル一覧の形式が正しくありません。" } };
  }
  if (Date.now() - chatStartedAt >= CHAT_TOTAL_TIMEOUT) {
    return { status: 504, json: { ok: false, code: "timeout", error: "AIからの応答がタイムアウトしました。もう一度試してください。" } };
  }
  const model = findModel(models, modelId);
  if (!model) return { status: 400, json: { ok: false, code: "bad_model", error: "指定されたモデルは使えません。一覧から選び直してください。" } };

  // 試行候補: 指定モデル → 同ベンダー代替 → 汎用無料モデル
  const fallbackModels = getFallbackModels(modelId);
  const candidates = [model.id, ...fallbackModels.filter((m) => !!findModel(models, m))];
  // 重複除去
  const seen = new Set();
  const uniqueCandidates = candidates.filter((m) => {
    if (seen.has(m)) return false;
    seen.add(m);
    return true;
  });

  let lastErr = null;
  for (const candId of uniqueCandidates) {
    const remainingMs = CHAT_TOTAL_TIMEOUT - (Date.now() - chatStartedAt);
    if (totalSignal.aborted || remainingMs <= 0) {
      lastErr = Object.assign(new Error("timeout"), { code: "timeout", userMessage: "AIからの応答がタイムアウトしました。もう一度試してください。", httpStatus: 504 });
      break;
    }
    const candModel = findModel(models, candId);
    const payload = {
      model: candModel.id,
      messages: [{ role: "system", content: SYSTEM_PROMPT }, ...v.messages],
      stream: false,
    };
    const temperature = Number(input.temperature);
    if (Number.isFinite(temperature) && temperature >= 0 && temperature <= 2) payload.temperature = temperature;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(CHAT_TIMEOUT, remainingMs));
    const signal = totalSignal ? AbortSignal.any([ctrl.signal, totalSignal]) : ctrl.signal;
    try {
      const r = await fetch(BASE_URL + "/chat/completions", {
        method: "POST",
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
        signal,
      });
      const text = await r.text();
      if (!r.ok) {
        const e = upstreamError(r.status, text);
        // レート制限/残高不足/モデル unavailable なら次の候補を試す
        if (e.code === "limit" || e.code === "balance" || e.code === "model" || e.code === "auth") {
          lastErr = e;
          continue;
        }
        // その他のエラーは即座に返す
        console.error("[ai] chat upstream error:", r.status, e.code);
        return { status: e.httpStatus, json: { ok: false, code: e.code, error: e.userMessage, model: candModel.id } };
      }
      let data;
      try { data = JSON.parse(text); } catch (e) { throw new Error("bad json"); }
      const choice = data && Array.isArray(data.choices) && data.choices[0];
      let reply = choice && choice.message && choice.message.content;
      if (Array.isArray(reply)) reply = reply.map((p) => (p && typeof p.text === "string" ? p.text : "")).join("");
      reply = typeof reply === "string" ? reply.trim() : "";
      if (!reply) {
        return { status: 502, json: { ok: false, code: "empty", error: "AIから空の応答が返りました。もう一度試してください。", model: candModel.id } };
      }
      const usedFallback = candId !== modelId;
      return {
        status: 200,
        json: {
          ok: true,
          model: candModel.id,
          modelName: candModel.name,
          reply: reply.slice(0, 20000),
          usage: data.usage && { prompt_tokens: data.usage.prompt_tokens, completion_tokens: data.usage.completion_tokens } || null,
          fallback: usedFallback,
          fallbackFrom: usedFallback ? modelId : null,
          fallbackReason: usedFallback && lastErr ? lastErr.userMessage : null,
        },
      };
    } catch (e) {
      if (totalSignal && totalSignal.aborted) {
        return { status: 504, json: { ok: false, code: "timeout", error: "AIからの応答がタイムアウトしました。もう一度試してください。", model: candModel.id } };
      }
      if (e && (e.name === "AbortError" || e.name === "TimeoutError")) {
        lastErr = Object.assign(new Error("timeout"), { code: "timeout", userMessage: "AIからの応答がタイムアウトしました。もう一度試してください。", httpStatus: 504 });
        if (Date.now() - chatStartedAt >= CHAT_TOTAL_TIMEOUT) break;
        continue;
      }
      lastErr = Object.assign(new Error(e.message || e), { code: "network", userMessage: "AIに接続できませんでした。時間をおいて試してください。", httpStatus: 502 });
      continue;
    } finally {
      clearTimeout(timer);
    }
  }

  // 全候補失敗
  if (lastErr) {
    const alt = getFallbackModels(modelId).slice(0, 3).join("、");
    const altHint = alt.length > 0 ? `\n代替モデル候補: ${alt}` : "";
    return { status: lastErr.httpStatus || 502, json: { ok: false, code: lastErr.code || "upstream", error: lastErr.userMessage + altHint, model: model.id, fallback: true } };
  }
  return { status: 502, json: { ok: false, code: "upstream", error: "AIから応答を取得できませんでした。時間をおいて試してください。", model: model.id, fallback: true } };
}

async function chat(body, apiKey) {
  return chatWithFallback(body, apiKey);
}

module.exports = {
  getModels,
  chat,
  BASE_URL,
  hasKey: (apiKey) => Boolean(resolveKey(apiKey)),
  resolveKey,
  _internals: { describe, isChatModel, validateMessages, finalizeList, upstreamError, MAX_MESSAGES, MAX_TOTAL_CHARS, MAX_ONE_CHARS, CHAT_TOTAL_TIMEOUT },
};
