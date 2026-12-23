// Run via pnpm so child commands see the same compiler binaries as the test suite.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { createRouteCache, scanPureScriptRoutes, syncPureScriptRoutes } from "../packages/vite-plugin-purescript-start/src/routes.js";
import { fetchApp } from "../packages/vite-plugin-purescript-start/src/testing.js";

const runs = Number(process.env.BENCH_RUNS ?? 1);
assert.ok(Number.isSafeInteger(runs) && runs > 0, "BENCH_RUNS must be a positive integer");
const percentile = (samples, p) => +samples.toSorted((a, b) => a - b)[Math.ceil(samples.length * p) - 1].toFixed(4);
const median = (samples) => percentile(samples, 0.5);

function measure(fn, count, warmup = 0) {
  const samples = [];
  for (let i = -warmup; i < count; i++) {
    const start = performance.now();
    fn(i);
    if (i >= 0) samples.push(performance.now() - start);
  }
  return median(samples);
}

function command(args, es = false) {
  try {
    execFileSync(process.execPath, args, {
      env: { ...process.env, PURS_START_SKIP_BUILD: "0", PURS_BACKEND_ES: es ? "1" : "0" },
      stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024,
    });
  } catch (error) {
    process.stderr.write(error.stdout ?? "");
    throw error;
  }
}

function builds() {
  const pnpm = process.env.npm_execpath;
  assert.ok(pnpm, "Run with pnpm bench");
  command(["packages/vite-plugin-purescript-start/src/cli.js", "sync", "--root", "examples/basic-app", "--purs-only"]);
  command([pnpm, "exec", "spago", "build", "-p", "basic-app"]);
  const build = [pnpm, "run", "build:example"];
  return {
    fixtures: measure(() => command(["test/compile.mjs"]), runs),
    default: measure(() => command(build), runs),
    es: measure(() => command(build, true), runs),
  };
}

function routes(count) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "purs-bench-"));
  try {
    const src = path.join(root, "src");
    const dir = path.join(src, "Routes");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(src, "Router.purs"), "routerOptions = {}\n");
    const file = (i) => path.join(dir, "Page" + i + ".purs");
    const edit = (i, extra) => fs.writeFileSync(file(i),
      "route = defineRoute Routes.page" + i + " defaultRoute { component = page" + extra + " }\n");
    for (let i = 0; i < count; i++) edit(i, "");
    const options = { pursSrcDir: src, pursOutputDir: path.join(root, "output"), shimRoutesDir: path.join(root, "generated/routes") };
    const sync = (cache) => {
      const pending = syncPureScriptRoutes({ ...options, pursOnly: true }, cache);
      const published = syncPureScriptRoutes(options, cache);
      assert.equal(published.routes.length, count);
      if (cache) assert.equal(published.routes, pending.routes);
    };
    const routeEdit = (cache) => measure(i => {
      edit(0, i % 2 ? ", loader = Just load" : "");
      cache?.invalidate(file(0));
      sync(cache);
    }, 9, 2);
    const scan = measure(() => assert.equal(scanPureScriptRoutes(src).length, count), 9, 2);
    const uncachedRouteEdit = routeEdit();
    const cache = createRouteCache(src);
    sync(cache);
    const cachedRouteEdit = routeEdit(cache);
    const unrelatedEdit = measure(() => sync(cache), 51, 5);
    return { scan, uncachedRouteEdit, cachedRouteEdit, unrelatedEdit };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function localeLinks(count) {
  const { installLocales, localeRouting, defineLocales } = await import("../output/TanStack.Router.Locale/index.js");
  const paths = Array.from({ length: count }, (_, i) => ["/page" + i, false]);
  paths.push(["/api/health", true], ["/og/{$slug}.png", true], ["/posts/$id", false]);
  const router = {
    history: { location: { pathname: "/fr" } }, options: {},
    update({ rewrite }) { this.rewrite = rewrite; },
  };
  installLocales(localeRouting(defineLocales({ default: "en", prefixed: ["fr"], code: x => x })))(router, paths);
  const links = Array.from({ length: 100 }, (_, i) => ({ url: new URL("https://example.test/posts/" + i) }));
  const rewrite = router.rewrite.output;
  assert.equal(rewrite(links[0]).pathname, "/fr/posts/0");
  assert.equal(rewrite({ url: new URL("https://example.test/api/health") }), undefined);
  return measure(() => {
    for (const link of links) rewrite(link);
  }, 101, 30);
}

async function requests() {
  const { default: server } = await import("../examples/basic-app/dist/server/server.js");
  const samples = { "/api/health": [], "/": [], "/fr": [], "/posts/1": [] };
  for (let i = -30; i < 200; i++) {
    for (const [url, times] of Object.entries(samples)) {
      const start = performance.now();
      const response = await fetchApp(server, url);
      const body = await response.arrayBuffer();
      const elapsed = performance.now() - start;
      assert.equal(response.status, 200, url);
      assert.ok(body.byteLength);
      if (i >= 0) times.push(elapsed);
    }
  }
  const html = await (await fetchApp(server, "/")).text();
  const assets = new Set(Array.from(html.matchAll(/<link rel="modulepreload" href="(\/assets\/[^"]+\.js)"/g), m => m[1]));
  assert.ok(assets.size, "No JS preloads found");
  let gzipBytes = 0;
  for (const asset of assets) gzipBytes += gzipSync(fs.readFileSync(path.join("examples/basic-app/dist/client", asset))).length;
  const latencyMs = Object.fromEntries(Object.entries(samples).map(([url, times]) =>
    [url, { p50: median(times), p95: percentile(times, 0.95) }]));
  return { latencyMs, homepagePreloadGzipBytes: gzipBytes };
}

console.log(JSON.stringify({
  node: process.version, platform: process.platform, arch: process.arch, runs,
  buildMedianMs: builds(),
  routes1000MedianMs: routes(1000),
  localized100LinksMedianMs: await localeLinks(1000),
  serverES: await requests(),
}, null, 2));
