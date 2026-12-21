import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "..");

let serverHandler;

beforeAll(async () => {
  const serverMod = await import(path.join(appRoot, "dist/server/server.js"));
  serverHandler = serverMod.default;
});

describe("purescript-tanstack-start E2E (production build)", () => {
  it("strips all server-only secrets and Node built-ins from the client bundle", () => {
    const clientAssetsDir = path.join(appRoot, "dist/client/assets");
    const files = fs.readdirSync(clientAssetsDir).filter((f) => f.endsWith(".js"));
    expect(files.length).toBeGreaterThan(0);

    for (const f of files) {
      const content = fs.readFileSync(path.join(clientAssetsDir, f), "utf8");
      expect(content).not.toContain("SUPER_SECRET_SERVER_ONLY_TOKEN_987654321");
      expect(content).not.toContain("node:process");
      expect(content).not.toContain("Server.SecretStore");
    }
  });

  it("SSR renders / with server function loader and typed middleware context + response header", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("x-purescript-start")).toBe("1");
    expect(html).toContain("<h1>PureScript + TanStack Start</h1>");
    expect(html).toContain("Middleware tag: ps-mw-ok");
    expect(html).toContain("PureScript + TanStack Start SSR works!");
  });

  it("SSR renders static /about route with custom head title", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/about"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("<title>About — PureScript + TanStack Start</title>");
    expect(html).toContain("About PureScript + TanStack Start");
  });

  it("SSR renders dynamic /posts/$postId route via validated ServerFn", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/posts/1"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("Type-Safe Full-Stack PureScript");
    expect(html).toContain("Route param postId: 1");
  });

  it("returns HTTP 404 for unknown post via RouteOutcome.NotFound", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/posts/999"));
    const html = await res.text();
    expect(res.status).toBe(404);
    expect(html).toContain("404 — Not Found");
  });

  it("serves JSON from PureScript API route /api/health", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/api/health"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = await res.json();
    expect(body).toEqual({ ok: true, framework: "purescript-tanstack-start" });
  });
});
