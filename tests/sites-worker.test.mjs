import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import test from "node:test";
import worker from "../worker/index.js";

test("serves existing static assets without a fallback", async () => {
  const calls = [];
  const response = await worker.fetch(new Request("https://example.test/assets/app.js"), {
    ASSETS: {
      fetch: async (request) => {
        calls.push(new URL(request.url).pathname);
        return new Response("asset", { status: 200 });
      },
    },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(calls, ["/assets/app.js"]);
});

test("falls back to index.html for an unknown app route", async () => {
  const calls = [];
  const response = await worker.fetch(
    new Request("https://example.test/flow/step-two?source=share", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async (request) => {
          const url = new URL(request.url);
          calls.push(url.pathname + url.search);
          return new Response(url.pathname === "/index.html" ? "app" : "missing", {
            status: url.pathname === "/index.html" ? 200 : 404,
          });
        },
      },
    },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(calls, ["/flow/step-two?source=share", "/index.html"]);
});

test("does not turn missing API or write requests into the app shell", async () => {
  for (const request of [
    new Request("https://example.test/api/missing", { headers: { accept: "application/json" } }),
    new Request("https://example.test/flow", { method: "POST", headers: { accept: "text/html" } }),
  ]) {
    let calls = 0;
    const response = await worker.fetch(request, {
      ASSETS: {
        fetch: async () => {
          calls += 1;
          return new Response("missing", { status: 404 });
        },
      },
    });

    assert.equal(response.status, 404);
    assert.equal(calls, 1);
  }
});

test("gateway protects and strictly forwards supported government reservation requests", async () => {
  const previousFetch = globalThis.fetch;
  const upstreamCalls = [];
  globalThis.fetch = async (request, options = {}) => {
    const url = new URL(request);
    upstreamCalls.push(url);
    assert.equal(url.hostname, "reservation.pc.gc.ca");
    assert.equal(options.headers.origin, "https://reservation.pc.gc.ca");
    return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
  };

  const env = { SCANNER_PROXY_SECRET: "worker-secret", ASSETS: { fetch: async () => new Response("missing", { status: 404 }) } };
  try {
    const unauthorized = await worker.fetch(new Request("https://example.test/api/going-to-camp-gateway?provider=parks-canada&path=resource-locations"), env);
    assert.equal(unauthorized.status, 401);
    const unsupported = await worker.fetch(new Request("https://example.test/api/going-to-camp-gateway?provider=parks-canada&path=other", { headers: { "x-opencamp-gateway-secret": "worker-secret" } }), env);
    assert.equal(unsupported.status, 400);
    const allowed = await worker.fetch(new Request("https://example.test/api/going-to-camp-gateway?provider=parks-canada&path=resource-locations", { headers: { "x-opencamp-gateway-secret": "worker-secret" } }), env);
    assert.equal(allowed.status, 200);
    const equipment = await worker.fetch(new Request("https://example.test/api/going-to-camp-gateway?provider=parks-canada&path=equipment", { headers: { "x-opencamp-gateway-secret": "worker-secret" } }), env);
    assert.equal(equipment.status, 200);
    assert.equal(upstreamCalls.length, 2);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("emits the files required by Sites packaging", async () => {
  await access(new URL("../dist/client/index.html", import.meta.url));
  await access(new URL("../dist/server/index.js", import.meta.url));
  await access(new URL("../dist/.openai/hosting.json", import.meta.url));
});
