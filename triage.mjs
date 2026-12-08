// Разбор заявки: проверка ввода, вызов модели с таймаутом и проверка её ответа.
// Всё, что пришло от модели, считается недоверенными данными.

export const TOPICS = new Set(["delivery", "pricing", "other"]);
export const MODEL_TIMEOUT_MS = 300;

export const INVALID_INPUT = Object.freeze({ status: "invalid_input" });
export const MANUAL_REVIEW = Object.freeze({ status: "manual_review", topic: null, draft: null });

export class InputError extends Error {}

// Возвращает текст заявки или бросает InputError.
export function parseInput(rawBody) {
  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    throw new InputError("bad_json");
  }
  const text = body && typeof body === "object" && !Array.isArray(body) ? body.text : undefined;
  if (typeof text !== "string") throw new InputError("text_not_string");
  if (text.trim() === "") throw new InputError("text_empty");
  return text;
}

// Проверяет сырой ответ модели. Возвращает { topic, draft } или null.
export function validateModelOutput(raw) {
  if (typeof raw !== "string") return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const { topic, draft } = data;
  if (typeof topic !== "string" || !TOPICS.has(topic)) return null;
  if (typeof draft !== "string" || draft.trim() === "") return null;
  return { topic, draft: draft.trim() };
}

// Вызывает модель не дольше timeoutMs. При таймауте отменяет запрос через AbortSignal.
async function callWithTimeout(classify, text, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("model_timeout"));
    }, timeoutMs);
  });
  try {
    return await Promise.race([classify(text, { signal: controller.signal }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Итог разбора для API: ready или manual_review. reason нужен только для логов.
export async function triage(text, { classify, timeoutMs = MODEL_TIMEOUT_MS }) {
  let raw;
  try {
    raw = await callWithTimeout(classify, text, timeoutMs);
  } catch (error) {
    const reason = error?.message === "model_timeout" ? "model_timeout" : "model_error";
    return { body: MANUAL_REVIEW, reason };
  }
  const result = validateModelOutput(raw);
  if (!result) return { body: MANUAL_REVIEW, reason: "invalid_model_output" };
  return { body: { status: "ready", ...result }, reason: null };
}
