import { describe, it, expect, beforeAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defaultSerovalDeserializerPlugins } from "@tanstack/react-start";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(appRoot, "../..");

let serverHandler;
let rpcHandlers;
let toJSONAsync;
let fromCrossJSON;
let DataMaybe;
let DataEither;
let DataTuple;
let Serializable;
let ServerFnMod;
let ControlPromise;

beforeAll(async () => {
  const serverMod = await import(path.join(appRoot, "dist/server/server.js"));
  serverHandler = serverMod.default;

  const serverAssetsDir = path.join(appRoot, "dist/server/assets");
  const fnChunk = fs
    .readdirSync(serverAssetsDir)
    .find((f) => f.startsWith("Functions.Notes-") && f.endsWith(".js"));
  rpcHandlers = await import(path.join(serverAssetsDir, fnChunk));

  const serovalPath = fs.globSync(
    path.join(repoRoot, "node_modules/.pnpm/seroval@*/node_modules/seroval/dist/index.js")
  )[0];
  ({ toJSONAsync, fromCrossJSON } = await import(serovalPath));

  DataMaybe = await import(path.join(repoRoot, "output/Data.Maybe/index.js"));
  DataEither = await import(path.join(repoRoot, "output/Data.Either/index.js"));
  DataTuple = await import(path.join(repoRoot, "output/Data.Tuple/index.js"));
  Serializable = await import(path.join(repoRoot, "output/TanStack.Router.Serializable/index.js"));
  ServerFnMod = await import(path.join(repoRoot, "output/TanStack.Start.ServerFn/index.js"));
  ControlPromise = await import(path.join(repoRoot, "output/Control.Promise/index.js"));
});

function makeHttpRpcClient(rpcPath, method) {
  return async (opts = {}) => {
    const headers = {
      "x-tsr-serverfn": "true",
      accept: "application/json",
      origin: "http://localhost:3000",
      "sec-fetch-site": "same-origin",
    };
    let req;
    if (method === "POST" && opts.data instanceof FormData) {
      req = new Request(`http://localhost:3000${rpcPath}`, {
        method: "POST",
        headers,
        body: opts.data,
      });
    } else {
      const payload = await toJSONAsync({ data: opts.data });
      if (method === "POST") {
        req = new Request(`http://localhost:3000${rpcPath}`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
      } else {
        const url = `http://localhost:3000${rpcPath}?payload=${encodeURIComponent(JSON.stringify(payload))}`;
        req = new Request(url, { method: "GET", headers });
      }
    }
    const res = await serverHandler.fetch(req);
    const json = await res.json();
    const decoded = fromCrossJSON(json, { plugins: defaultSerovalDeserializerPlugins });
    if (!res.ok || (decoded && typeof decoded === "object" && "error" in decoded)) {
      throw decoded?.error ?? new Error(JSON.stringify(json));
    }
    return decoded && typeof decoded === "object" && "result" in decoded
      ? decoded.result
      : decoded;
  };
}

describe("Wire codec (minification-safe ADTs, O(1) identity fast path, safeFromWire)", () => {
  it("uses strict O(1) identity (zero allocation) for plain records and arrays", () => {
    const plainRecDict = Serializable.wireRecord()({
      wireRowListEncoders: () => [
        { key: "id", fn: Serializable.wireInt.toWire },
        { key: "title", fn: Serializable.wireString.toWire },
      ],
      wireRowListDecoders: () => [
        { key: "id", fn: Serializable.wireInt.fromWire },
        { key: "title", fn: Serializable.wireString.fromWire },
      ],
      wireRowListSafeDecoders: () => [
        { key: "id", fn: Serializable.wireInt.safeFromWire },
        { key: "title", fn: Serializable.wireString.safeFromWire },
      ],
    });
    const arrDict = Serializable.wireArray(plainRecDict);
    const items = [{ id: 1, title: "Fast" }];
    expect(arrDict.toWire(items)).toBe(items);
    expect(arrDict.fromWire(items)).toBe(items);
  });

  it("never relies on constructor.name (minification-safe) and round-trips nested ADTs + safeFromWire", () => {
    const clientAssetsDir = path.join(appRoot, "dist/client/assets");
    const files = fs.readdirSync(clientAssetsDir).filter((f) => f.endsWith(".js"));
    for (const f of files) {
      const content = fs.readFileSync(path.join(clientAssetsDir, f), "utf8");
      expect(content).not.toContain('constructor.name==="Nothing"');
      expect(content).not.toContain('constructor.name===`Nothing`');
      expect(content).not.toContain('constructor.name==="Left"');
      expect(content).not.toContain('constructor.name===`Left`');
    }

    const mmDict = Serializable.wireMaybe(Serializable.wireMaybe(Serializable.wireInt));
    const cases = [
      DataMaybe.Nothing.value,
      new DataMaybe.Just(DataMaybe.Nothing.value),
      new DataMaybe.Just(new DataMaybe.Just(42)),
    ];

    for (const c of cases) {
      const wireJson = JSON.parse(JSON.stringify(mmDict.toWire(c)));
      const decoded = mmDict.fromWire(wireJson);
      const safeDecoded = mmDict.safeFromWire(wireJson);
      expect(safeDecoded instanceof DataEither.Right).toBe(true);
      if (c instanceof DataMaybe.Nothing) {
        expect(decoded instanceof DataMaybe.Nothing).toBe(true);
        expect(safeDecoded.value0 instanceof DataMaybe.Nothing).toBe(true);
      } else {
        expect(decoded instanceof DataMaybe.Just).toBe(true);
        expect(safeDecoded.value0 instanceof DataMaybe.Just).toBe(true);
        if (c.value0 instanceof DataMaybe.Nothing) {
          expect(decoded.value0 instanceof DataMaybe.Nothing).toBe(true);
          expect(safeDecoded.value0.value0 instanceof DataMaybe.Nothing).toBe(true);
        } else {
          expect(decoded.value0 instanceof DataMaybe.Just).toBe(true);
          expect(decoded.value0.value0).toBe(42);
          expect(safeDecoded.value0.value0.value0).toBe(42);
        }
      }
    }

    // safeFromWire rejects malformed untrusted inputs cleanly without crashing
    expect(Serializable.wireInt.safeFromWire("not-an-int") instanceof DataEither.Left).toBe(true);
    expect(Serializable.wireInt.safeFromWire(3.14) instanceof DataEither.Left).toBe(true);

    const eitherDict = Serializable.wireEither(Serializable.wireString)(
      Serializable.wireTuple(Serializable.wireInt)(Serializable.wireBoolean)
    );
    const leftDecoded = eitherDict.fromWire(
      JSON.parse(JSON.stringify(eitherDict.toWire(new DataEither.Left("oops"))))
    );
    expect(leftDecoded instanceof DataEither.Left).toBe(true);
    expect(leftDecoded.value0).toBe("oops");

    const rightDecoded = eitherDict.fromWire(
      JSON.parse(JSON.stringify(eitherDict.toWire(new DataEither.Right(new DataTuple.Tuple(7, true)))))
    );
    expect(rightDecoded instanceof DataEither.Right).toBe(true);
    expect(rightDecoded.value0 instanceof DataTuple.Tuple).toBe(true);
    expect(rightDecoded.value0.value0).toBe(7);
    expect(rightDecoded.value0.value1).toBe(true);
  });
});

describe("router and middleware boundaries", () => {
  it("defers a ClientM factory through SSR and initializes it once on the client", async () => {
    const Route = await import("../../../output/TanStack.Router.Route/index.js");
    const { clientWidget } = await import("../../../output/Generated.Routes/index.js");
    const factory = vi.fn(() => {
      window.localStorage.getItem("setting");
      return () => null;
    });
    const handle = Route.restrictSSR()(Route.isSSRModeSSRClientOnly)(Route.SSRClientOnly.value)(clientWidget);
    const route = Route.defineClientOnlyRoute(Serializable.wireRecord()(Serializable.wireRowListNil))(handle)({
      component: () => factory,
      lifecycle: Route.defaultStaticLifecycle,
    });
    expect(route.component()).toBeNull();
    expect(factory).not.toHaveBeenCalled();
    vi.stubGlobal("window", { localStorage: { getItem: vi.fn() } });
    try {
      expect(route.component().type).toBe(route.component().type);
      expect(factory).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("preserves redirect and notFound across two middleware continuations", async () => {
    const mw = await import("../../../output/TanStack.Start.Middleware/index.js");
    const { redirect, notFound } = await import("@tanstack/react-router");
    const pass = (next) => () => mw.runMiddlewareServer(mw.continue(mw.awaitNext(next)))();
    for (const [signal, type] of [
      [redirect({ to: "/about" }), ServerFnMod.RedirectError],
      [notFound(), ServerFnMod.NotFoundError],
    ]) {
      const fn = pass(pass(async () => { throw signal; }));
      await expect(fn()).rejects.toBe(signal);
      const result = await ControlPromise.fromAff(ServerFnMod.callServerFn(Serializable.wireString)(fn))();
      expect(result).toBeInstanceOf(DataEither.Left);
      expect(result.value0).toBeInstanceOf(type);
    }
  });

  it("rejects short-circuit HTTP responses before any Wire decoder can run", async () => {
    const mw = await import("../../../output/TanStack.Start.Middleware/index.js");
    const http = await import("../../../output/TanStack.Start.Http/index.js");
    const res = http.textResponse(http.StatusUnauthorized.value)("Denied");
    const action = mw.runMiddlewareOutcome(new mw.ShortCircuitResponse(res));
    const fn = ServerFnMod.runServerMToPromise(action);
    for (const wire of [Serializable.wireString, Serializable.wireMaybe(Serializable.wireString),
      Serializable.wireArray(Serializable.wireMaybe(Serializable.wireString))]) {
      const result = await ControlPromise.fromAff(ServerFnMod.callServerFn(wire)(fn))();
      expect(result).toBeInstanceOf(DataEither.Left);
      expect(result.value0).toBeInstanceOf(ServerFnMod.ServerError);
      expect(result.value0.value0).toContain("401");
    }
  });
});

describe("purescript-react-tanstack-start E2E (production build)", () => {
  it("contains ZERO .js/.ts/.jsx/.tsx files inside examples/basic-app/src (100% PureScript)", () => {
    const srcFiles = fs.globSync(path.join(appRoot, "src/**/*.{js,ts,jsx,tsx,mjs,cjs}"));
    expect(srcFiles).toEqual([]);
  });

  it("strips all server-only secrets, Server.* modules, Node built-ins, and TanStack.Start.Server from client bundles", () => {
    const clientAssetsDir = path.join(appRoot, "dist/client/assets");
    const files = fs.readdirSync(clientAssetsDir).filter((f) => f.endsWith(".js"));
    expect(files.length).toBeGreaterThan(0);

    for (const f of files) {
      const content = fs.readFileSync(path.join(clientAssetsDir, f), "utf8");
      expect(content).not.toContain("SUPER_SECRET_SERVER_ONLY_TOKEN_987654321");
      expect(content).not.toContain("node:process");
      expect(content).not.toContain("Server.SecretStore");
      expect(content).not.toContain("TanStack.Start.Server/");
      expect(content).not.toContain("@tanstack/react-start/server");
    }
  });

  it("genuinely code-splits route UIs (AboutPage & PostPage absent from main index-*.js, present in lazy chunks)", () => {
    const clientAssetsDir = path.join(appRoot, "dist/client/assets");
    const files = fs.readdirSync(clientAssetsDir).filter((f) => f.endsWith(".js"));
    const mainFile = files.find((f) => f.startsWith("index-"));
    const aboutFile = files.find((f) => f.startsWith("about-"));
    const postFile = files.find((f) => f.startsWith("_postId-"));

    expect(mainFile).toBeTruthy();
    expect(aboutFile).toBeTruthy();
    expect(postFile).toBeTruthy();

    const mainCode = fs.readFileSync(path.join(clientAssetsDir, mainFile), "utf8");
    const aboutCode = fs.readFileSync(path.join(clientAssetsDir, aboutFile), "utf8");
    const postCode = fs.readFileSync(path.join(clientAssetsDir, postFile), "utf8");

    expect(mainCode).not.toContain("About PureScript + TanStack Start");
    expect(mainCode).not.toContain("Route param postId:");
    expect(aboutCode).toContain("About PureScript + TanStack Start");
    expect(postCode).toContain("Route param postId:");
  });

  it("auto-discovers src/styles.css via Vite ?url and injects a zero-FOUC stylesheet link in SSR <head>", async () => {
    const clientAssetsDir = path.join(appRoot, "dist/client/assets");
    const cssFiles = fs.readdirSync(clientAssetsDir).filter((f) => f.endsWith(".css"));
    expect(cssFiles.some((f) => f.startsWith("styles-"))).toBe(true);

    const res = await serverHandler.fetch(new Request("http://localhost:3000/"));
    const html = await res.text();
    expect(html).toMatch(/<link[^>]+rel="stylesheet"[^>]+href="\/assets\/styles-[^"]+\.css"/);
  });

  it("runs global Start.purs requestMiddleware (x-global-start-mw) and SSR renders / with chained middleware + Maybe ADT", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("x-global-start-mw")).toBe("active");
    expect(res.headers.get("x-purescript-start")).toBe("1");
    expect(html).toContain("<h1>PureScript + TanStack Start</h1>");
    expect(html).toContain("Middleware tag: ps-mw-ok | Audit: audit:ps-mw-ok");
    expect(html).toContain("Featured: PureScript + TanStack Start SSR works!");
    expect(html).toContain("Zero server code leaked to client bundle");
  });

  it("filters / using total IndexSearch without crashing on malformed query params", async () => {
    const filteredRes = await serverHandler.fetch(
      new Request("http://localhost:3000/?filter=Zero")
    );
    const filteredHtml = await filteredRes.text();
    expect(filteredRes.status).toBe(200);
    expect(filteredHtml).toContain("Filter active: Zero");
    expect(filteredHtml).toContain("Zero server code leaked to client bundle");
    expect(filteredHtml).not.toContain("<li>PureScript + TanStack Start SSR works!</li>");

    const badRes = await serverHandler.fetch(
      new Request("http://localhost:3000/?filter=123&unknown[]=broken")
    );
    expect(badRes.status).toBe(200);
  });

  it("SSR renders lazy-split /about route", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/about"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("About PureScript + TanStack Start");
  });

  it("SSR renders split /posts/$postId with dynamic head title, ISR Cache-Control header, Either ADT, and streamed Deferred <Await>", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/posts/1"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(
      "public, s-maxage=60, stale-while-revalidate=300"
    );
    expect(html).toContain("<title>Type-Safe Full-Stack PureScript — Post #1</title>");
    expect(html).toContain("Route param postId: 1");
    expect(html).toContain("Verified: post-1");
    expect(html).toContain("Streamed summary for 1");
  });

  it("returns HTTP 404 for unknown post via RouteOutcome.NotFound (root NotFoundComponent preserved on split routes)", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/posts/999"));
    const html = await res.text();
    expect(res.status).toBe(404);
    expect(html).toContain("404 — Not Found");
  });

  it("enforces pathless LayoutAuthenticated beforeLoad redirect when unauthenticated, and injects user context + <ClientOnly> fallback when authenticated", async () => {
    // 1. Unauthenticated -> redirected to /about
    const unauthRes = await serverHandler.fetch(new Request("http://localhost:3000/dashboard"));
    expect(unauthRes.status).toBe(307);
    expect(unauthRes.headers.get("location")).toBe("/about");

    // 2. Authenticated via cookie -> renders layout + child route using context.user + <ClientOnly> fallback during SSR
    const authRes = await serverHandler.fetch(
      new Request("http://localhost:3000/dashboard", {
        headers: { cookie: "ps_demo_user=Alice" },
      })
    );
    const html = await authRes.text();
    expect(authRes.status).toBe(200);
    expect(authRes.headers.get("cache-control")).toBe("private, no-store");
    expect(html).toContain("Signed in as: Alice (member)");
    expect(html).toContain("Dashboard for Alice");
    expect(html).toContain("Client widget loading...");
  });

  it("respects Selective SSR (ssr: false) on /client-widget (defers component render to client)", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/client-widget"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).not.toContain("Client-Only Selective SSR Route");
  });

  it("serves tag-free PlainJson on /api/health (Maybe Nothing -> null, zero __ps tags)", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/api/health"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = await res.json();
    expect(body).toEqual({
      ok: true,
      framework: "purescript-react-tanstack-start",
      optionalNote: null,
    });
  });

  it("runs per-route short-circuit RequestMiddleware & raw body reading on /api/webhook", async () => {
    // Missing token -> short-circuited with 401 by RequestMiddleware
    const unauth = await serverHandler.fetch(
      new Request("http://localhost:3000/api/webhook", {
        method: "POST",
        body: '{"event":"ping"}',
      })
    );
    expect(unauth.status).toBe(401);
    expect(await unauth.text()).toBe("Invalid webhook token");

    // Valid token -> 202 Accepted with raw body + injected middleware context
    const ok = await serverHandler.fetch(
      new Request("http://localhost:3000/api/webhook", {
        method: "POST",
        headers: { "x-webhook-token": "secret-hook-token" },
        body: "raw-hmac-payload-123",
      })
    );
    expect(ok.status).toBe(202);
    expect(ok.headers.get("x-webhook-source")).toBe("trusted-webhook");
    expect(await ok.json()).toEqual({
      received: "raw-hmac-payload-123",
      source: "trusted-webhook",
    });

    // OPTIONS -> 204 No Content with Allow header
    const opt = await serverHandler.fetch(
      new Request("http://localhost:3000/api/webhook", {
        method: "OPTIONS",
        headers: { "x-webhook-token": "secret-hook-token" },
      })
    );
    expect(opt.status).toBe(204);
    expect(opt.headers.get("allow")).toBe("POST, OPTIONS");
  });

  it("sets secure HttpOnly/Secure/SameSite=Lax/Path=/ cookies by default via setCookie", async () => {
    const rpcUrl = `http://localhost:3000${rpcHandlers.setDemoSessionCookie_createServerFn_handler.url}`;
    const payload = await toJSONAsync({ data: { user: "Bob" } });
    const res = await serverHandler.fetch(
      new Request(rpcUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          origin: "http://localhost:3000",
          "sec-fetch-site": "same-origin",
        },
        body: JSON.stringify(payload),
      })
    );
    expect(res.status).toBe(200);
    const setCookieHeader = res.headers.get("set-cookie") || "";
    expect(setCookieHeader).toContain("ps_demo_user=Bob");
    expect(setCookieHeader).toMatch(/HttpOnly/i);
    expect(setCookieHeader).toMatch(/Secure/i);
    expect(setCookieHeader).toMatch(/SameSite=Lax/i);
    expect(setCookieHeader).toMatch(/Path=\//i);
  });

  it("preserves ServerFn RedirectError cleanly without swallowing or crashing on fromWire", async () => {
    const rpcUrl = `http://localhost:3000${rpcHandlers.redirectToAboutFn_createServerFn_handler.url}`;
    const res = await serverHandler.fetch(
      new Request(rpcUrl, {
        method: "GET",
        headers: {
          accept: "application/json",
          origin: "http://localhost:3000",
          "sec-fetch-site": "same-origin",
        },
      })
    );
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("/about");

    // Also test direct PureScript callServerFn against a redirect-throwing RPC stub
    const { redirect } = await import("@tanstack/react-router");
    const fakeRedirectFn = async () => {
      throw redirect({ to: "/about" });
    };
    const outcome = await ControlPromise.fromAff(
      ServerFnMod.callServerFn(Serializable.wireString)(fakeRedirectFn)
    )();
    expect(outcome instanceof DataEither.Left).toBe(true);
    expect(outcome.value0 instanceof ServerFnMod.RedirectError).toBe(true);
  });

  it("executes real HTTP POST RPC for addNote & POST-only FormData addNoteForm", async () => {
    const rpcUrl = `http://localhost:3000${rpcHandlers.addNote_createServerFn_handler.url}`;

    // CSRF guard rejects cross-origin / missing origin headers
    const csrfRes = await serverHandler.fetch(
      new Request(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data: { title: "Blocked" } }),
      })
    );
    expect(csrfRes.status).toBe(403);

    const clientAddNote = makeHttpRpcClient(rpcHandlers.addNote_createServerFn_handler.url, "POST");
    const noteWire = Serializable.wireRecord()({
      wireRowListEncoders: () => [
        { key: "id", fn: Serializable.wireInt.toWire },
        { key: "title", fn: Serializable.wireString.toWire },
      ],
      wireRowListDecoders: () => [
        { key: "id", fn: Serializable.wireInt.fromWire },
        { key: "title", fn: Serializable.wireString.fromWire },
      ],
      wireRowListSafeDecoders: () => [
        { key: "id", fn: Serializable.wireInt.safeFromWire },
        { key: "title", fn: Serializable.wireString.safeFromWire },
      ],
    });
    const titleInWire = Serializable.wireRecord()({
      wireRowListEncoders: () => [{ key: "title", fn: Serializable.wireString.toWire }],
      wireRowListDecoders: () => [{ key: "title", fn: Serializable.wireString.fromWire }],
      wireRowListSafeDecoders: () => [{ key: "title", fn: Serializable.wireString.safeFromWire }],
    });

    // Validation error via safeFromWire + domain check
    const badEither = await ControlPromise.fromAff(
      ServerFnMod.callServerFnWith(titleInWire)(noteWire)(clientAddNote)({ title: "   " })
    )();
    expect(badEither instanceof DataEither.Left).toBe(true);
    expect(badEither.value0 instanceof ServerFnMod.ValidationError).toBe(true);
    expect(badEither.value0.value0).toBe("Title cannot be empty");

    // Valid JSON POST RPC
    const okEither = await ControlPromise.fromAff(
      ServerFnMod.callServerFnWith(titleInWire)(noteWire)(clientAddNote)({
        title: "Created over HTTP POST RPC",
      })
    )();
    expect(okEither instanceof DataEither.Right).toBe(true);
    expect(okEither.value0.title).toBe("Created over HTTP POST RPC");
    expect(okEither.value0.id).toBe(3);

    // POST-only FormData RPC (addNoteForm)
    const clientFormNote = makeHttpRpcClient(
      rpcHandlers.addNoteForm_createServerFn_handler.url,
      "POST"
    );
    const badFd = new FormData();
    badFd.append("title", "  ");
    const badFormRes = await ControlPromise.fromAff(
      ServerFnMod.callFormServerFn(noteWire)(clientFormNote)(badFd)
    )();
    expect(badFormRes instanceof DataEither.Left).toBe(true);
    expect(badFormRes.value0 instanceof ServerFnMod.ValidationError).toBe(true);

    const goodFd = new FormData();
    goodFd.append("title", "Created via FormData POST");
    const goodFormRes = await ControlPromise.fromAff(
      ServerFnMod.callFormServerFn(noteWire)(clientFormNote)(goodFd)
    )();
    expect(goodFormRes instanceof DataEither.Right).toBe(true);
    expect(goodFormRes.value0.title).toBe("Created via FormData POST");
    expect(goodFormRes.value0.id).toBe(4);
  });

  it("returns only the presence of the server setting over RPC", async () => {
    const original = process.env.PS_DEMO_SERVER_SECRET;
    const clientEnvFn = makeHttpRpcClient(
      rpcHandlers.readServerEnvDemo_createServerFn_handler.url,
      "GET"
    );
    try {
      delete process.env.PS_DEMO_SERVER_SECRET;
      expect(await clientEnvFn()).toBe(false);
      process.env.PS_DEMO_SERVER_SECRET = "server-secret-value-42";
      expect(await clientEnvFn()).toBe(true);
    } finally {
      if (original === undefined) delete process.env.PS_DEMO_SERVER_SECRET;
      else process.env.PS_DEMO_SERVER_SECRET = original;
    }
  });

  it("round-trips Maybe Post via GET RPC", async () => {
    const clientGetPost = makeHttpRpcClient(rpcHandlers.getPostById_createServerFn_handler.url, "GET");
    const postIdInWire = Serializable.wireRecord()({
      wireRowListEncoders: () => [{ key: "postId", fn: Serializable.wireString.toWire }],
      wireRowListDecoders: () => [{ key: "postId", fn: Serializable.wireString.fromWire }],
      wireRowListSafeDecoders: () => [{ key: "postId", fn: Serializable.wireString.safeFromWire }],
    });
    const maybePostWire = Serializable.wireMaybe(
      Serializable.wireRecord()({
        wireRowListEncoders: () => [
          { key: "id", fn: Serializable.wireString.toWire },
          { key: "title", fn: Serializable.wireString.toWire },
          { key: "body", fn: Serializable.wireString.toWire },
        ],
        wireRowListDecoders: () => [
          { key: "id", fn: Serializable.wireString.fromWire },
          { key: "title", fn: Serializable.wireString.fromWire },
          { key: "body", fn: Serializable.wireString.fromWire },
        ],
        wireRowListSafeDecoders: () => [
          { key: "id", fn: Serializable.wireString.safeFromWire },
          { key: "title", fn: Serializable.wireString.safeFromWire },
          { key: "body", fn: Serializable.wireString.safeFromWire },
        ],
      })
    );

    const foundEither = await ControlPromise.fromAff(
      ServerFnMod.callServerFnWith(postIdInWire)(maybePostWire)(clientGetPost)({ postId: "1" })
    )();
    expect(foundEither instanceof DataEither.Right).toBe(true);
    expect(foundEither.value0 instanceof DataMaybe.Just).toBe(true);
    expect(foundEither.value0.value0.title).toBe("Type-Safe Full-Stack PureScript");

    const missingEither = await ControlPromise.fromAff(
      ServerFnMod.callServerFnWith(postIdInWire)(maybePostWire)(clientGetPost)({ postId: "999" })
    )();
    expect(missingEither instanceof DataEither.Right).toBe(true);
    expect(missingEither.value0 instanceof DataMaybe.Nothing).toBe(true);
  });
});
