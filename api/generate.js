import { check, make, VERSION } from "@heidenber/trazo";
import { COMPACT_EXAMPLES, SCHEMAS, VALID_THEMES, VALID_TYPES } from "./_schemas.js";

const MAX_PROMPT_CHARS = 2000;
const RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const RATE_MAX_SERVER_REQ = 8; // per IP when using server-side GEMINI_API_KEY
const MODEL_CACHE_TTL_MS = 30 * 60 * 1000;

const ipBuckets = new Map();
let cachedModels = { list: [], expiresAt: 0 };

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const FALLBACK_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash"
];

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "string") {
    try { return JSON.parse(req.body); } catch { return null; }
  }
  return req.body;
}

function getClientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.length > 0) return fwd.split(",")[0].trim();
  return req.socket?.remoteAddress || "unknown";
}

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = ipBuckets.get(ip);
  if (!entry || now > entry.resetAt) {
    ipBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return { allowed: true, remaining: RATE_MAX_SERVER_REQ - 1 };
  }
  if (entry.count >= RATE_MAX_SERVER_REQ) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  entry.count += 1;
  return { allowed: true, remaining: RATE_MAX_SERVER_REQ - entry.count };
}

function extractJsonText(raw) {
  const trimmed = String(raw || "").trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) return fence[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

function buildSystemPrompt(type, lang) {
  const langRule = lang === "es"
    ? "Write all human-readable titles, descriptions, labels, notes and edge/transition/message labels in Spanish."
    : "Write all human-readable titles, descriptions, labels, notes and edge/transition/message labels in English.";

  return [
    "You are an expert software architect generating valid JSON for the Trazo 0.2.0 diagram engine.",
    "Return ONLY one valid JSON object. No markdown fences, no commentary, no extra keys.",
    langRule,
    "Never write positions, coordinates, sizes or colors.",
    "Keep labels concise to avoid text-overflow and label-overlap warnings.",
    "",
    "STRICT SCHEMA:",
    SCHEMAS[type],
    "",
    "MINIMAL VALID EXAMPLE:",
    JSON.stringify(COMPACT_EXAMPLES[type])
  ].join("\n");
}

function getServerGeminiKey() {
  return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
}

function isUsableTextModel(id) {
  if (!id.startsWith("gemini-")) return false;
  const skip = ["embedding", "tts", "image", "audio", "live", "vision", "robotics", "computer-use", "deep-research"];
  return !skip.some((token) => id.includes(token));
}

function rankModel(id) {
  let score = 0;
  if (id.includes("flash")) score += 50;
  if (id.includes("lite")) score -= 5;
  if (id.includes("preview") || id.includes("exp")) score -= 8;
  const ver = id.match(/^gemini-(\d+(?:\.\d+)?)/);
  if (ver) score += parseFloat(ver[1]) * 10;
  return score;
}

async function discoverFlashModels(apiKey) {
  const now = Date.now();
  if (cachedModels.list.length > 0 && now < cachedModels.expiresAt) {
    return cachedModels.list;
  }

  try {
    const res = await fetch(`${GEMINI_API_BASE}/models?pageSize=100`, {
      headers: { "x-goog-api-key": apiKey }
    });
    if (!res.ok) return [];
    const data = await res.json();
    const models = (data?.models || [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
      .map((m) => String(m.name || "").replace(/^models\//, ""))
      .filter(isUsableTextModel)
      .sort((a, b) => rankModel(b) - rankModel(a))
      .slice(0, 6);

    if (models.length > 0) {
      cachedModels = { list: models, expiresAt: now + MODEL_CACHE_TTL_MS };
    }
    return models;
  } catch {
    return [];
  }
}

async function requestGemini(model, apiKey, systemPrompt, userPrompt) {
  const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json"
      }
    })
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    let detail = errText.slice(0, 280);
    try {
      const parsed = JSON.parse(errText);
      if (parsed?.error?.message) detail = parsed.error.message;
    } catch {}
    throw Object.assign(new Error(`Gemini [${model}] HTTP ${response.status}: ${detail}`), {
      status: response.status,
      model
    });
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error(`Gemini [${model}] returned an empty response`);
  return text;
}

async function callGoogleGemini(apiKey, systemPrompt, userPrompt) {
  const custom = (process.env.GEMINI_MODEL || "").trim();
  const discovered = await discoverFlashModels(apiKey);
  const candidates = [...new Set([
    ...(custom ? [custom] : []),
    ...discovered,
    ...FALLBACK_MODELS
  ])];

  let lastErr = null;
  for (const model of candidates) {
    try {
      const text = await requestGemini(model, apiKey, systemPrompt, userPrompt);
      return { text, modelUsed: model };
    } catch (err) {
      lastErr = err;
      // Retry next candidate on model-not-found, quota exhaustion, or temporary 5xx demand spikes
      if ([404, 429, 500, 502, 503, 504].includes(err?.status)) continue;
      throw err;
    }
  }
  throw lastErr || new Error("Google Gemini request failed");
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    const serverKey = getServerGeminiKey();
    const payload = {
      ok: true,
      version: VERSION,
      provider: "gemini",
      serverKeyConfigured: Boolean(serverKey)
    };
    if (req.query?.check === "models" && serverKey) {
      payload.models = await discoverFlashModels(serverKey);
    }
    return res.status(200).json(payload);
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const body = parseBody(req);
  if (!body || typeof body !== "object") {
    return res.status(400).json({ ok: false, error: "Invalid request payload" });
  }

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  const type = VALID_TYPES.includes(body.type) ? body.type : "architecture";
  const theme = VALID_THEMES.includes(body.theme) ? body.theme : "dark";
  const lang = body.lang === "en" ? "en" : "es";
  const userKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";

  if (!prompt) {
    return res.status(400).json({ ok: false, code: "EMPTY_PROMPT", error: "Prompt is required" });
  }
  if (prompt.length > MAX_PROMPT_CHARS) {
    return res.status(400).json({ ok: false, code: "PROMPT_TOO_LONG", error: `Prompt exceeds ${MAX_PROMPT_CHARS} chars` });
  }

  const serverKey = getServerGeminiKey();
  const usingServerKey = !userKey && Boolean(serverKey);
  const effectiveKey = userKey || serverKey;

  if (!effectiveKey) {
    return res.status(400).json({
      ok: false,
      code: "NO_API_KEY",
      error: "No Google Gemini API key configured. Set GEMINI_API_KEY in Vercel or paste your key in the Lab."
    });
  }

  if (usingServerKey) {
    const rl = checkRateLimit(getClientIp(req));
    if (!rl.allowed) {
      return res.status(429).json({
        ok: false,
        code: "RATE_LIMITED",
        retryAfterSec: rl.retryAfterSec,
        error: `Free server quota reached for this IP. Retry in ${rl.retryAfterSec}s or paste your own Google Gemini key.`
      });
    }
  }

  const systemPrompt = buildSystemPrompt(type, lang);
  const userRequest = `Generate a complete, realistic, well-structured Trazo "${type}" JSON diagram for the following request:\n\n${prompt}`;

  try {
    let { text, modelUsed } = await callGoogleGemini(effectiveKey, systemPrompt, userRequest);
    let jsonText = extractJsonText(text);
    let checkRes = check(jsonText);
    let repaired = false;

    if (!checkRes.ok) {
      const errorList = checkRes.issues
        .filter((i) => i.severity === "error")
        .slice(0, 15)
        .map((i) => `- [${i.code}] at ${i.path}: ${i.message}${i.hint ? ` (hint: ${i.hint})` : ""}`)
        .join("\n");

      const repairPrompt = [
        "Fix the following Trazo JSON so it passes validation with zero errors.",
        "Return ONLY the repaired JSON object.",
        "",
        "VALIDATION ERRORS:",
        errorList,
        "",
        "BROKEN JSON:",
        jsonText
      ].join("\n");

      const retry = await callGoogleGemini(effectiveKey, systemPrompt, repairPrompt);
      jsonText = extractJsonText(retry.text);
      modelUsed = retry.modelUsed;
      checkRes = check(jsonText);
      repaired = true;
    }

    let formattedJson = jsonText;
    try {
      formattedJson = JSON.stringify(JSON.parse(jsonText), null, 2);
    } catch {}

    if (!checkRes.ok) {
      return res.status(200).json({
        ok: false,
        json: formattedJson,
        issues: checkRes.issues,
        repaired,
        provider: "google-gemini",
        model: modelUsed
      });
    }

    const made = await make(formattedJson, { theme });
    return res.status(200).json({
      ok: made.ok,
      json: formattedJson,
      html: made.html,
      issues: made.issues,
      repaired,
      provider: "google-gemini",
      model: modelUsed
    });
  } catch (err) {
    const status = err?.status === 401 || err?.status === 403 ? err.status : err?.status === 429 ? 429 : 502;
    return res.status(status).json({
      ok: false,
      code: status === 401 || status === 403 ? "BAD_API_KEY" : status === 429 ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR",
      error: err instanceof Error ? err.message : "Google Gemini generation failed"
    });
  }
}
