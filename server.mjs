import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { classify as mockClassify } from "./mock-ai.mjs";
import { INVALID_INPUT, InputError, MODEL_TIMEOUT_MS, parseInput, triage } from "./triage.mjs";

// Статика: страница и модуль с её логикой.
const STATIC = new Map([
  ["/", { type: "text/html; charset=utf-8", body: await readFile(new URL("./index.html", import.meta.url)) }],
  ["/client.mjs", { type: "text/javascript; charset=utf-8", body: await readFile(new URL("./client.mjs", import.meta.url)) }],
]);
const MAX_BODY_BYTES = 64 * 1024;

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new InputError("body_too_large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// classify и timeoutMs можно подменить в тестах.
export function createApp({ classify = mockClassify, timeoutMs = MODEL_TIMEOUT_MS, log = console } = {}) {
  async function handleTriage(request, response) {
    let text;
    try {
      text = parseInput(await readBody(request));
    } catch (error) {
      if (error instanceof InputError) return json(response, 400, INVALID_INPUT);
      throw error;
    }
    const { body, reason } = await triage(text, { classify, timeoutMs });
    if (reason) log.warn(`[triage] manual_review: ${reason}`);
    return json(response, 200, body);
  }

  return createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    const file = request.method === "GET" ? STATIC.get(pathname) : undefined;
    if (file) {
      response.writeHead(200, { "Content-Type": file.type });
      response.end(file.body);
      return;
    }
    if (request.method !== "POST" || pathname !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    try {
      await handleTriage(request, response);
    } catch (error) {
      log.error("[triage] server_error", error);
      if (!response.headersSent) json(response, 500, { status: "server_error" });
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000);
  createApp().listen(port, "127.0.0.1", () => {
    console.log(`Открыть: http://127.0.0.1:${port}`);
  });
}
