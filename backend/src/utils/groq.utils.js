const OpenAI = require("openai");

const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";

const GROQ_MODEL_FALLBACKS = [
  process.env.GROQ_MODEL,
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
  "allam-2-7b",
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant"
].filter(Boolean);

function getGroqClient() {
  if (!process.env.GROQ_API_KEY) {
    const error = new Error("GROQ_API_KEY is missing in .env file.");
    error.status = 500;
    throw error;
  }
  return new OpenAI({
    apiKey: process.env.GROQ_API_KEY,
    baseURL: "https://api.groq.com/openai/v1"
  });
}

function isGroqModelUnavailableError(err) {
  const errMsg = (err?.message || "").toLowerCase();
  const status = err?.status || err?.statusCode;
  const mentionsModelIssue =
    errMsg.includes("decommissioned") ||
    errMsg.includes("deprecated") ||
    errMsg.includes("does not exist") ||
    errMsg.includes("not have access") ||
    errMsg.includes("model_not_found") ||
    errMsg.includes("model not found") ||
    (errMsg.includes("model") && errMsg.includes("not found"));

  return (
    status === 404 ||
    errMsg.includes("404") ||
    mentionsModelIssue
  );
}

/**
 * Executes a Groq chat completion with automatic fallback across active models
 * when a configured/preferred model is unavailable or decommissioned.
 */
async function safeGroqCall(config, timeoutMs = 30000) {
  const client = getGroqClient();
  const modelsToTry = Array.from(
    new Set(
      (config.model ? [config.model, ...GROQ_MODEL_FALLBACKS] : GROQ_MODEL_FALLBACKS).filter(Boolean)
    )
  );

  let lastErr = null;
  for (const targetModel of modelsToTry) {
    let timer = null;
    try {
      const completion = await Promise.race([
        client.chat.completions.create({
          ...config,
          model: targetModel
        }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Groq Timeout")), timeoutMs);
        })
      ]);

      const content = completion?.choices?.[0]?.message?.content;
      if (typeof content === "string" && content.trim().length > 0) {
        return completion;
      }

      lastErr = new Error(`Empty response received from Groq model ${targetModel}`);
      console.warn(`Groq Model ${targetModel} returned empty content, trying next fallback...`);
    } catch (err) {
      lastErr = err;
      const errMsg = err?.message || "";
      if (isGroqModelUnavailableError(err)) {
        console.warn(`Groq Model ${targetModel} unavailable (${errMsg.slice(0, 100)}), trying next fallback...`);
        continue;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw lastErr;
}

module.exports = {
  DEFAULT_GROQ_MODEL,
  GROQ_MODEL_FALLBACKS,
  getGroqClient,
  isGroqModelUnavailableError,
  safeGroqCall
};
