import { check, make, VERSION } from "@heidenber/trazo";
import { COMPACT_EXAMPLES, SCHEMAS, VALID_THEMES, VALID_TYPES } from "./_schemas.js";

const MAX_PROMPT_CHARS = 2000;
const RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const RATE_MAX_SERVER_REQ = 8; // per IP when using server-side GEMINI_API_KEY
const ipBuckets = new Map();

const DEFAULT_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash"];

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

function getCandidateModels() {
  const custom = (process.env.GEMINI_MODEL || "").trim();
  if (custom) return [custom, ...DEFAULT_MODELS.filter((m) => m !== custom)];
  return DEFAULT_MODELS;
}

async function requestGeminiEndpoint(url, apiKey, systemPrompt, userPrompt) {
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
    throw Object.assign(new Error(`Google Gemini HTTP ${response.status}: ${errText.slice(0, 240)}`), {
      status: response.status
    });
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Empty response from Google Gemini");
  return text;
}

async function callGoogleGemini(apiKey, systemPrompt, userPrompt) {
  const models = getCandidateModels();
  // Support both Google AI Studio keys (AIza... / AQ....) and Vertex AI Express keys (AQ....)
  const endpoints = apiKey.startsWith("AQ.")
    ? [
        (m) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
        (m) => `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:generateContent`
      ]
    : [
        (m) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`
      ];

  let lastErr = null;
  for (const makeUrl of endpoints) {
    for (const model of models) {
      try {
        const text = await requestGeminiEndpoint(makeUrl(model), apiKey, systemPrompt, userPrompt);
        return { text, modelUsed: model };
      } catch (err) {
        lastErr = err;
        // Try next model on 404/429; try alternate Google endpoint on 400/401/403
        if (err?.status === 404 || err?.status === 429) continue;
        if (err?.status === 400 || err?.status === 401 || err?.status === 403) break;
        throw err;
      }
    }
  }
  throw lastErr || new Error("Google Gemini request failed");
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    return res.status(200).json({
      ok: true,
      version: VERSION,
      provider: "gemini",
      serverKeyConfigured: Boolean(getServerGeminiKey())
    });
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

    // 1 automatic self-repair pass using Trazo's exact path + hint diagnostics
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
    } catch {
      // Keep raw jsonText so the user can inspect/fix in the live editor
    }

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
    const status = err?.status === 401 || err?.status === 403 ? 401 : err?.status === 429 ? 429 : 502;
    return res.status(status).json({
      ok: false,
      code: status === 401 ? "BAD_API_KEY" : status === 429 ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR",
      error: err instanceof Error ? err.message : "Google Gemini generation failed"
    });
  }
}
