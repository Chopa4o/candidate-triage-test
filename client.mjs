// Логика страницы. Вынесена в модуль, чтобы её можно было проверить тестами без браузера.

export const TOPIC_LABELS = Object.freeze({ delivery: "Доставка", pricing: "Цена и стоимость", other: "Другое" });

export const MESSAGES = Object.freeze({
  empty: "Введите текст заявки.",
  loading: "Разбираем заявку…",
  manual: "AI не смог разобрать заявку. Нужен ручной разбор: определите тему и напишите ответ клиенту сами.",
});

// Черновик показываем только для полностью корректного ответа. Всё остальное, включая
// сетевую ошибку и неожиданный формат, ведёт к ручному разбору.
function isReady(data) {
  return (
    data?.status === "ready" &&
    Object.hasOwn(TOPIC_LABELS, data.topic) &&
    typeof data.draft === "string" &&
    data.draft.trim() !== ""
  );
}

export function initTriage({ form, message, button, result, doc = document, fetchImpl = (...args) => fetch(...args) }) {
  let lastRequestId = 0;

  function clear() {
    result.className = "";
    result.replaceChildren();
  }

  // Каждый вывод заменяет содержимое блока целиком, а не дописывает к нему.
  function show(kind, title, draft) {
    result.className = kind;
    const heading = doc.createElement("p");
    heading.textContent = title;
    result.replaceChildren(heading);
    if (draft) {
      const pre = doc.createElement("pre");
      pre.id = "draft";
      pre.textContent = draft;
      result.append(pre);
    }
  }

  async function submit() {
    const requestId = ++lastRequestId;
    // Старый черновик убираем сразу, до проверки ввода и до запроса,
    // чтобы его нельзя было принять за ответ на новую заявку.
    clear();

    const text = message.value;
    if (text.trim() === "") {
      button.disabled = false;
      show("error", MESSAGES.empty);
      return;
    }

    button.disabled = true;
    result.textContent = MESSAGES.loading;
    let data = null;
    try {
      const reply = await fetchImpl("/api/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      data = await reply.json();
    } catch {
      data = null;
    }
    // Ответ на устаревший запрос не должен перезаписать свежий.
    if (requestId !== lastRequestId) return;
    button.disabled = false;

    if (isReady(data)) {
      show("ready", `Тема: ${TOPIC_LABELS[data.topic]}`, data.draft);
    } else if (data?.status === "invalid_input") {
      show("error", MESSAGES.empty);
    } else {
      show("manual", MESSAGES.manual);
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    return submit();
  });
}
