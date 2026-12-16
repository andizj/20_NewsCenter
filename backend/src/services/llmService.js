/** Shared LLM integration. Credentials and endpoints are exclusively server-side.
 * All summaries continue to use the OpenAI-compatible Chat Completions API.
 */

const DEFAULT_BASE_URL = "http://localhost:11434/v1";
const DEFAULT_MODEL = "llama3.2:3b";
const DEFAULT_TIMEOUT_MS = 60000;
const PROVIDERS = {
  ollama: "Ollama (lokal)",
  openai: "OpenAI",
  anthropic: "Anthropic (Claude)",
  groq: "Groq",
  configured: "Server-Konfiguration (OpenAI-kompatibel)",
};

function legacyUsesOllama() {
  return !process.env.LLM_BASE_URL || /:11434\/v1\/?$/.test(process.env.LLM_BASE_URL);
}

function getDefaultProvider() {
  return process.env.LLM_PROVIDER || (legacyUsesOllama() ? "ollama" : "configured");
}

function validateProvider(provider) {
  if (typeof provider !== "string" || !Object.prototype.hasOwnProperty.call(PROVIDERS, provider))
    throw { status: 400, message: "Unbekannter KI-Anbieter" };
}

function getConfig(provider = getDefaultProvider()) {
  validateProvider(provider);
  const timeout = Number(process.env.LLM_TIMEOUT_MS);
  const configs = {
    ollama: {
      baseUrl: process.env.OLLAMA_BASE_URL || (legacyUsesOllama() && process.env.LLM_BASE_URL) || DEFAULT_BASE_URL,
      apiKey: legacyUsesOllama() ? process.env.LLM_API_KEY || "" : "",
      model: process.env.LLM_MODEL || DEFAULT_MODEL,
    },
    openai: {
      baseUrl: "https://api.openai.com/v1",
      apiKey: process.env.OPENAI_API_KEY || "",
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    },
    anthropic: {
      baseUrl: "https://api.anthropic.com/v1",
      apiKey: process.env.ANTHROPIC_API_KEY || "",
      model: process.env.ANTHROPIC_MODEL || "claude-haiku-4-5",
    },
    groq: {
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: process.env.GROQ_API_KEY || "",
      model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
    },
    configured: {
      baseUrl: process.env.LLM_BASE_URL || DEFAULT_BASE_URL,
      apiKey: process.env.LLM_API_KEY || "",
      model: process.env.LLM_MODEL || DEFAULT_MODEL,
    },
  };
  const config = configs[provider];
  return {
    ...config,
    baseUrl: config.baseUrl.replace(/\/+$/, ""),
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS,
  };
}

/** Only this explicit public projection may be returned by the settings API. */
function getProviders() {
  const defaultProvider = getDefaultProvider();
  validateProvider(defaultProvider);
  const ids = ["ollama", "openai", "anthropic", "groq"];
  if (!legacyUsesOllama() || defaultProvider === "configured") ids.push("configured");
  return {
    defaultProvider,
    providers: ids.map(id => {
      const config = getConfig(id);
      return {
        id,
        name: PROVIDERS[id],
        configured: !["openai", "anthropic", "groq"].includes(id) || Boolean(config.apiKey),
        defaultModel: config.model,
      };
    }),
  };
}

function unavailable(message) {
  return { status: 503, message };
}

function requireCredentials(provider, config) {
  if (["openai", "anthropic", "groq"].includes(provider) && !config.apiKey)
    throw unavailable("KI-Dienst: API-Key ist auf dem Server nicht konfiguriert");
}

function requestHeaders(config) {
  return {
    "Content-Type": "application/json",
    ...(config.apiKey && { Authorization: `Bearer ${config.apiKey}` }),
  };
}

async function requestJson(config, path, options) {
  let response;
  try {
    response = await fetch(`${config.baseUrl}${path}`, {
      ...options,
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (err) {
    if (err?.name === "TimeoutError") {
      console.error("[LLM] Request timed out");
      throw unavailable("KI-Dienst antwortet nicht (Timeout)");
    }
    console.error("[LLM] Service unreachable");
    throw unavailable("KI-Dienst nicht erreichbar");
  }

  if (!response.ok) {
    console.error(`[LLM] Provider responded with HTTP ${response.status}`);
    if (response.status === 401 || response.status === 403)
      throw unavailable("KI-Dienst: API-Key ungültig oder fehlt");
    if (response.status === 404)
      throw unavailable("KI-Dienst: Modell oder Endpunkt nicht gefunden");
    if (response.status === 429)
      throw unavailable("KI-Dienst: Anfragelimit erreicht, bitte später erneut versuchen");
    throw unavailable("KI-Dienst nicht verfügbar");
  }

  try {
    return await response.json();
  } catch {
    throw unavailable("KI-Dienst lieferte eine ungültige Antwort");
  }
}

function validModelId(id) {
  return typeof id === "string" && Boolean(id.trim()) && id.length <= 200 && !/[\u0000-\u001f\u007f]/.test(id);
}

/** Model catalogues also contain models unsuitable for text summaries. */
function supportsSummaries(provider, id) {
  if (provider === "groq")
    return !/whisper|tts|orpheus|guard|moderation|embedding|audio|transcrib/i.test(id);
  return provider !== "openai" || (
    /^(gpt-|chatgpt-|o\d+(?:-|$))/.test(id) &&
    !/embedding|audio|realtime|transcrib|tts|image|whisper|moderation/i.test(id)
  );
}

async function listModels(provider = getDefaultProvider()) {
  const config = getConfig(provider);
  requireCredentials(provider, config);
  // Anthropic's model catalogue is native; generation still uses the shared
  // OpenAI-compatible integration. No separate summarization implementation.
  const headers = provider === "anthropic"
    ? { "x-api-key": config.apiKey, "anthropic-version": "2023-06-01" }
    : requestHeaders(config);
  const models = new Map();
  const cursors = new Set();
  let path = provider === "anthropic" ? "/models?limit=100" : "/models";
  while (path) {
    const data = await requestJson(config, path, { method: "GET", headers });
    if (!Array.isArray(data?.data)) throw unavailable("KI-Dienst lieferte eine ungültige Modellliste");
    for (const model of data.data) {
      if (provider === "groq" && model?.active === false) continue;
      if (validModelId(model?.id) && supportsSummaries(provider, model.id))
        models.set(model.id, { id: model.id, name: typeof model.display_name === "string" ? model.display_name : model.id });
    }
    path = null;
    if (provider === "anthropic" && data.has_more) {
      if (!validModelId(data.last_id) || cursors.has(data.last_id))
        throw unavailable("KI-Dienst lieferte eine ungültige Modellliste");
      cursors.add(data.last_id);
      path = `/models?limit=100&after_id=${encodeURIComponent(data.last_id)}`;
    }
  }
  const available = [...models.values()].sort((a, b) => a.id.localeCompare(b.id));
  return {
    provider,
    models: available,
    defaultModel: models.has(config.model) ? config.model : available[0]?.id ?? null,
  };
}

async function generateText(prompt, selection) {
  const provider = selection === undefined ? getDefaultProvider() : selection?.provider;
  if (selection !== undefined) validateProvider(provider);
  const config = getConfig(provider);
  requireCredentials(provider, config);
  if (selection !== undefined) {
    if (!selection || Array.isArray(selection) || !validModelId(selection.model))
      throw { status: 400, message: "Bitte ein verfügbares KI-Modell auswählen" };
    const { models } = await listModels(provider);
    if (!models.some(model => model.id === selection.model))
      throw { status: 400, message: "Das gewählte KI-Modell ist bei diesem Anbieter nicht verfügbar" };
    config.model = selection.model;
  }
  const data = await requestJson(config, "/chat/completions", {
    method: "POST",
    headers: requestHeaders(config),
    body: JSON.stringify({
      model: config.model,
      messages: [{ role: "user", content: prompt }],
    }),
  });

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim())
    throw unavailable("KI-Dienst lieferte eine leere Antwort");

  return content.trim();
}

module.exports = { generateText, getConfig, getProviders, listModels };
