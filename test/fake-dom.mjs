// Минимальная заглушка DOM: только то, чем пользуется client.mjs.
// Нужна, чтобы проверять логику страницы на node:test без браузера и без зависимостей.

export class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.id = "";
    this.className = "";
    this.value = "";
    this.disabled = false;
    this.children = [];
    this.ownText = "";
    this.listeners = new Map();
  }

  get textContent() {
    return this.ownText + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this.children = [];
    this.ownText = String(value);
  }

  append(...nodes) {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes) {
    this.children = [];
    this.ownText = "";
    this.append(...nodes);
  }

  findById(id) {
    for (const child of this.children) {
      if (child.id === id) return child;
      const found = child.findById(id);
      if (found) return found;
    }
    return null;
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }

  // Синхронная часть обработчиков выполняется сразу, как в браузере.
  // Возвращает промис, который завершится вместе с асинхронной частью.
  dispatch(type) {
    const event = { type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    const pending = (this.listeners.get(type) ?? []).map((listener) => listener(event));
    return Promise.all(pending).then(() => event);
  }
}

export const fakeDocument = { createElement: (tagName) => new FakeElement(tagName) };
