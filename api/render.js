import { check, make, VERSION } from "@heidenber/trazo";
import { VALID_THEMES } from "./_schemas.js";

const MAX_JSON_BYTES = 64 * 1024;

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "string") {
    try { return JSON.parse(req.body); } catch { return null; }
  }
  return req.body;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    return res.status(200).json({ ok: true, engine: "@heidenber/trazo", version: VERSION });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const body = parseBody(req);
  if (!body || typeof body !== "object") {
    return res.status(400).json({ ok: false, error: "Invalid request payload" });
  }

  const { json, theme = "dark" } = body;
  if (json === undefined || json === null || (typeof json === "string" && !json.trim())) {
    return res.status(400).json({ ok: false, error: "Missing JSON input" });
  }

  const rawText = typeof json === "string" ? json : JSON.stringify(json);
  if (Buffer.byteLength(rawText, "utf8") > MAX_JSON_BYTES) {
    return res.status(413).json({ ok: false, error: "JSON exceeds 64 KB limit" });
  }

  const safeTheme = VALID_THEMES.includes(theme) ? theme : "dark";

  try {
    const checkResult = check(json);
    if (!checkResult.ok) {
      return res.status(200).json({
        ok: false,
        issues: checkResult.issues,
        version: VERSION
      });
    }

    const made = await make(json, { theme: safeTheme });
    return res.status(200).json({
      ok: made.ok,
      html: made.html,
      issues: made.issues,
      version: VERSION
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : "Internal render error"
    });
  }
}
