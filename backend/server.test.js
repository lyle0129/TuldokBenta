import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";

// Set dummy environment before dynamically importing server.js so env.js
// validates without touching any .env secrets, and NODE_ENV=test keeps cron off.
process.env.DATABASE_URL = "postgresql://user:pass@host.neon.tech/db";
process.env.JWT_ACCESS_SECRET = "a".repeat(40);
process.env.JWT_REFRESH_SECRET = "b".repeat(40);
process.env.NODE_ENV = "test";

const { app } = await import("./server.js");

const extractMountPath = (layer) => {
  if (!layer.regexp || layer.regexp.fast_slash) return "";
  let src = layer.regexp.source
    .replace(/^\^/, "")
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, "")
    .replace(/\(\?=\\\/\|\$\)$/, "");

  let keyIndex = 0;
  src = src.replace(/\(\?:\(\[\^\\\/]\+\?\)\)/g, () => {
    const key = layer.keys?.[keyIndex++];
    return key ? `:${key.name}` : ":param";
  });

  return src.replace(/\\\//g, "/");
};

const joinPaths = (prefix, suffix) => {
  const cleanPrefix = prefix === "/" ? "" : prefix.replace(/\/+$/, "");
  const cleanSuffix = suffix === "/" ? "" : suffix.replace(/^\/+/, "");
  if (!cleanPrefix && !cleanSuffix) return "/";
  if (!cleanSuffix) return cleanPrefix || "/";
  return `${cleanPrefix}/${cleanSuffix}`;
};

const collectRoutes = (stack, prefix = "") => {
  const routes = [];
  for (const layer of stack) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path)
        ? layer.route.path
        : [layer.route.path];
      const methods = Object.keys(layer.route.methods)
        .filter((m) => layer.route.methods[m])
        .map((m) => (m === "_all" ? "GET" : m.toUpperCase()));

      for (const routePath of paths) {
        const fullPath = joinPaths(prefix, routePath);
        for (const method of methods) {
          routes.push({ method, path: fullPath });
        }
      }
    } else if (layer.name === "router" && layer.handle?.stack) {
      const mountPrefix = extractMountPath(layer);
      routes.push(
        ...collectRoutes(layer.handle.stack, joinPaths(prefix, mountPrefix))
      );
    }
  }
  return routes;
};

const materializePath = (routePath) =>
  routePath.replace(/:([^/]+)/g, (_m, name) =>
    name === "table" ? "closed" : "1"
  );

describe("SP2 — Nothing is open", () => {
  let server;
  let baseUrl;

  before(async () => {
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  test("GET /api/health returns 200 and every other non-credential route returns 401 without Authorization", async () => {
    const allRoutes = collectRoutes(app._router?.stack ?? []);
    assert.ok(
      allRoutes.length >= 25,
      `expected enumerated routes >= 25, got ${allRoutes.length}`
    );

    const seen = new Set();
    const PUBLIC_ENDPOINTS = new Set([
      "GET /api/health",
      "POST /api/auth/login",
      "POST /api/auth/refresh",
    ]);

    let healthChecked = false;

    for (const { method, path } of allRoutes) {
      const key = `${method} ${path}`;
      if (seen.has(key)) continue;
      seen.add(key);

      if (key === "GET /api/health") {
        const res = await fetch(`${baseUrl}${path}`, { method });
        assert.equal(res.status, 200, `expected 200 for ${key}`);
        healthChecked = true;
        continue;
      }

      if (PUBLIC_ENDPOINTS.has(key)) continue;

      const concretePath = materializePath(path);
      const res = await fetch(`${baseUrl}${concretePath}`, { method });
      assert.equal(
        res.status,
        401,
        `expected 401 without Authorization for ${key} (${concretePath}), got ${res.status}`
      );
    }

    assert.equal(healthChecked, true, "GET /api/health must be mounted");
  });
});
