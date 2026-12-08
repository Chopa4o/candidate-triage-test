import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.mjs";
import { initTriage, MESSAGES } from "../client.mjs";
import { FakeElement, fakeDocument } from "./fake-dom.mjs";

// Страница работает против настоящего сервера с выданным имитатором модели.
const silentLog = { warn() {}, error() {} };
let server;
let baseUrl;

before(async () => {
  server = createApp({ log: silentLog });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

const realFetch = (url, init) => fetch(`${baseUrl}${url}`, init);

function mountPage(fetchImpl = realFetch) {
  const page = {
    form: new FakeElement("form"),
    message: new FakeElement("textarea"),
    button: new FakeElement("button"),
    result: new FakeElement("div"),
  };
  initTriage({ ...page, doc: fakeDocument, fetchImpl });
  page.submit = (text) => {
    page.message.value = text;
    return page.form.dispatch("submit");
  };
  page.draft = () => page.result.findById("draft");
  return page;
}

async function showReadyDraft(page) {
  await page.submit("Какая цена у дивана?");
  assert.equal(page.result.className, "ready");
  assert.ok(page.draft(), "перед сбоем на экране должен быть черновик");
}

function assertManualReview(page) {
  assert.equal(page.result.className, "manual");
  assert.equal(page.result.textContent, MESSAGES.manual);
  assert.equal(page.draft(), null, "черновика на экране быть не должно");
  assert.equal(page.button.disabled, false);
}

test("успех: видны тема и черновик", async () => {
  const page = mountPage();
  const event = await page.submit("Какая цена у дивана?");
  assert.equal(event.defaultPrevented, true);
  assert.equal(page.result.className, "ready");
  assert.equal(page.result.children[0].textContent, "Тема: Цена и стоимость");
  assert.equal(page.draft().textContent, "Спасибо за обращение. Уточним детали заявки.");
  assert.equal(page.button.disabled, false);
});

for (const tag of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`сбой модели ${tag}: прошлый черновик стирается сразу, затем сообщение о ручном разборе`, async () => {
    const page = mountPage();
    await showReadyDraft(page);

    const pending = page.submit(`Вопрос по цене ${tag}`);
    // Ответа сервера ещё нет, а старого черновика на экране уже нет.
    assert.equal(page.draft(), null);
    assert.equal(page.result.textContent, MESSAGES.loading);
    assert.equal(page.button.disabled, true);

    await pending;
    assertManualReview(page);
  });
}

test("сеть недоступна: прошлый черновик не остаётся, ручной разбор", async () => {
  let calls = 0;
  const page = mountPage((url, init) => (++calls === 1 ? realFetch(url, init) : Promise.reject(new TypeError("fetch failed"))));
  await showReadyDraft(page);
  await page.submit("Где мой заказ?");
  assertManualReview(page);
});

test("сервер ответил не JSON (500): ручной разбор без черновика", async () => {
  let calls = 0;
  const page = mountPage((url, init) => (++calls === 1 ? realFetch(url, init) : Promise.resolve(new Response("Internal Server Error", { status: 500 }))));
  await showReadyDraft(page);
  await page.submit("Где мой заказ?");
  assertManualReview(page);
});

test("ответ ready с чужой темой или пустым черновиком страница не показывает", async () => {
  for (const body of [
    { status: "ready", topic: "refund", draft: "Текст" },
    { status: "ready", topic: "pricing", draft: "   " },
    { status: "ready", topic: "pricing" },
  ]) {
    const page = mountPage(async () => Response.json(body));
    await page.submit("Вопрос");
    assertManualReview(page);
  }
});

test("пустой ввод после успешного разбора: черновик стёрт, запрос не отправлен", async () => {
  let calls = 0;
  const page = mountPage((url, init) => {
    calls += 1;
    return realFetch(url, init);
  });
  await showReadyDraft(page);
  await page.submit("   ");
  assert.equal(calls, 1);
  assert.equal(page.result.className, "error");
  assert.equal(page.result.textContent, MESSAGES.empty);
  assert.equal(page.draft(), null);
  assert.equal(page.button.disabled, false);
});

test("поздний ответ на старую заявку не возвращает её черновик", async () => {
  const replies = [];
  const page = mountPage(() => new Promise((resolve) => replies.push(resolve)));

  const first = page.submit("Какая цена у дивана?");
  const second = page.submit("Вопрос [error]");
  // Сначала приходит ответ на вторую заявку (сбой), потом на первую (успех).
  replies[1](Response.json({ status: "manual_review", topic: null, draft: null }));
  await second;
  replies[0](Response.json({ status: "ready", topic: "pricing", draft: "Черновик для старой заявки" }));
  await first;

  assertManualReview(page);
});
