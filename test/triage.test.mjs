import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.mjs";

const silentLog = { warn() {}, error() {} };
let server;
let baseUrl;

before(async () => {
  server = createApp({ log: silentLog });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

async function post(body) {
  const response = await fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };

test("корректная заявка: тема и непустой черновик", async () => {
  const { status, body } = await post({ text: "Какая цена у дивана?" });
  assert.equal(status, 200);
  assert.equal(body.status, "ready");
  assert.equal(body.topic, "pricing");
  assert.ok(body.draft.trim().length > 0);
});

test("тема доставки", async () => {
  const { body } = await post({ text: "Когда будет доставка?" });
  assert.deepEqual([body.status, body.topic], ["ready", "delivery"]);
});

for (const [name, payload] of [
  ["пустая строка", { text: "" }],
  ["только пробелы", { text: "   \n\t" }],
  ["нет поля text", {}],
  ["text не строка", { text: 42 }],
  ["text = null", { text: null }],
  ["тело не объект", [{ text: "привет" }]],
  ["битый JSON", "{\"text\": "],
]) {
  test(`неверный ввод (${name}): 400 invalid_input`, async () => {
    const { status, body } = await post(payload);
    assert.equal(status, 400);
    assert.deepEqual(body, { status: "invalid_input" });
  });
}

for (const tag of ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`сбой модели ${tag}: 200 manual_review без темы и черновика`, async () => {
    const { status, body } = await post({ text: `Вопрос по цене ${tag}` });
    assert.equal(status, 200);
    assert.deepEqual(body, MANUAL_REVIEW);
  });
}

test("таймаут модели: manual_review не позже чем через ~300 мс", async () => {
  const started = performance.now();
  const { status, body } = await post({ text: "Где мой заказ? [timeout]" });
  const elapsed = performance.now() - started;
  assert.equal(status, 200);
  assert.deepEqual(body, MANUAL_REVIEW);
  assert.ok(elapsed < 800, `ответ пришёл через ${Math.round(elapsed)} мс`);
});

test("модель, которая игнорирует AbortSignal, тоже обрывается по таймауту", async () => {
  const hanging = createApp({ classify: () => new Promise(() => {}), timeoutMs: 50, log: silentLog });
  await new Promise((resolve) => hanging.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${hanging.address().port}/api/triage`, {
      method: "POST",
      body: JSON.stringify({ text: "привет" }),
    });
    assert.deepEqual(await response.json(), MANUAL_REVIEW);
  } finally {
    hanging.closeAllConnections();
    await new Promise((resolve) => hanging.close(resolve));
  }
});

test("страница и модуль с её логикой отдаются сервером", async () => {
  const page = await fetch(`${baseUrl}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /^text\/html/);
  assert.match(await page.text(), /import \{ initTriage \} from "\/client\.mjs"/);

  const script = await fetch(`${baseUrl}/client.mjs`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get("content-type"), /^text\/javascript/);
  assert.match(await script.text(), /export function initTriage/);
});
