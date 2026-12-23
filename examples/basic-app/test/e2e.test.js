import { describe, it, expect, beforeAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM, VirtualConsole } from "jsdom";
import { createElement, useState } from "react";
import { renderToString } from "react-dom/server";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createRpcTestClient, fetchApp } from "vite-plugin-purescript-start/testing";
import { defaultSerovalDeserializerPlugins } from "@tanstack/react-start";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(appRoot, "../..");

let serverHandler;
let rpcHandlers;
let toJSONAsync;
let fromJSON;
let fromCrossJSON;
let DataMaybe;
let DataEither;
let DataTuple;
let Serializable;
let ServerFnMod;
let ControlPromise;
let noInput;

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
  ({ toJSONAsync, fromJSON, fromCrossJSON } = await import(serovalPath));

  DataMaybe = await import(path.join(repoRoot, "output/Data.Maybe/index.js"));
  DataEither = await import(path.join(repoRoot, "output/Data.Either/index.js"));
  DataTuple = await import(path.join(repoRoot, "output/Data.Tuple/index.js"));
  Serializable = await import(path.join(repoRoot, "output/TanStack.Router.Serializable/index.js"));
  ServerFnMod = await import(path.join(repoRoot, "output/TanStack.Start.ServerFn/index.js"));
  noInput = ServerFnMod.serverFnInput(Serializable.wireUnit);
  ControlPromise = await import(path.join(repoRoot, "output/Control.Promise/index.js"));
});

const record = (fields) =>
  Serializable.wireRecord()(
    Object.entries(fields).reduceRight(
      (rest, [name, wire]) => Serializable.wireRowListCons({ reflectSymbol: () => name })(wire)(rest),
      Serializable.wireRowListNil
    )
  );

describe("Wire", () => {
  it("round-trips nested Maybe, Either and Tuple through JSON, and rejects input of the wrong type", () => {
    const mmDict = Serializable.wireMaybe(Serializable.wireMaybe(Serializable.wireInt));
    const cases = [
      DataMaybe.Nothing.value,
      new DataMaybe.Just(DataMaybe.Nothing.value),
      new DataMaybe.Just(new DataMaybe.Just(42)),
    ];

    for (const c of cases) {
      const wireJson = JSON.parse(JSON.stringify(mmDict.wire.toWire(c)));
      const decoded = mmDict.wire.fromWire(wireJson);
      const safeDecoded = mmDict.wire.safeFromWire(wireJson);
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
    expect(Serializable.wireInt.wire.safeFromWire("not-an-int") instanceof DataEither.Left).toBe(true);
    expect(Serializable.wireInt.wire.safeFromWire(3.14) instanceof DataEither.Left).toBe(true);

    for (const n of [-2147483648, 2147483647]) {
      expect(Serializable.wireInt.wire.safeFromWire(n)).toEqual(new DataEither.Right(n));
    }
    for (const n of [-2147483649, 2147483648, NaN, Infinity, null, true, "1"]) {
      expect(Serializable.wireInt.wire.safeFromWire(n)).toBeInstanceOf(DataEither.Left);
    }

    // Reject __proto__ key in untrusted objects
    const protoPayload = JSON.parse('{"__proto__": {"polluted": true}}');
    expect(Serializable.wireObject(Serializable.wireString).wire.safeFromWire(protoPayload)).toBeInstanceOf(
      DataEither.Left
    );

    // Built-in Wire instances for Char, JSDate, and Uint8Array
    expect(Serializable.wireChar.wire.fromWire(Serializable.wireChar.wire.toWire("Z"))).toBe("Z");
    expect(Serializable.wireChar.wire.safeFromWire("too-long")).toBeInstanceOf(DataEither.Left);
    const iso = "2026-12-22T12:34:56.000Z";
    const decodedDate = Serializable.wireJSDate.wire.fromWire(Serializable.wireJSDate.wire.toWire(new Date(iso)));
    expect(decodedDate.toISOString()).toBe(iso);
    expect(Serializable.wireJSDate.wire.safeFromWire("not-a-date")).toBeInstanceOf(DataEither.Left);
    // Reject non-ISO / local-timezone strings, calendar rollover dates, and invalid JSDate serialization
    expect(Serializable.wireJSDate.wire.safeFromWire("0")).toBeInstanceOf(DataEither.Left);
    expect(Serializable.wireJSDate.wire.safeFromWire("2026/01/01")).toBeInstanceOf(DataEither.Left);
    expect(Serializable.wireJSDate.wire.safeFromWire("2026-02-31T00:00:00Z")).toBeInstanceOf(DataEither.Left);
    expect(() => Serializable.wireJSDate.wire.toWire(new Date("invalid"))).toThrow(RangeError);
    // Year 0000 leap day is a valid ISO-8601 date (must not suffer JS Date.UTC 1900 offset)
    const y0Leap = Serializable.wireJSDate.wire.safeFromWire("0000-02-29T00:00:00.000Z");
    expect(y0Leap).toBeInstanceOf(DataEither.Right);
    expect(y0Leap.value0.toISOString()).toBe("0000-02-29T00:00:00.000Z");

    // Non-plain objects (Date, Map, RegExp) are rejected by Record/Object decoders; Unit rejects arbitrary values;
    // Maybe rejects `{ __ps: "J" }` with missing `v`
    expect(Serializable.wireObject(Serializable.wireString).wire.safeFromWire(new Date())).toBeInstanceOf(DataEither.Left);
    expect(record({}).wire.safeFromWire(new Map())).toBeInstanceOf(DataEither.Left);
    expect(Serializable.wireUnit.wire.safeFromWire("not-unit")).toBeInstanceOf(DataEither.Left);
    expect(Serializable.wireUnit.wire.safeFromWire(undefined)).toBeInstanceOf(DataEither.Right);
    expect(Serializable.wireUnit.wire.safeFromWire(null)).toBeInstanceOf(DataEither.Right);
    expect(mmDict.wire.safeFromWire({ __ps: "J" })).toBeInstanceOf(DataEither.Left);
    for (const invalid of [
      "1900-02-29T12:00:00Z", "2024-04-31T12:00:00Z", "2024-01-01T24:00:00Z",
      "2024-01-01T12:00:00+24:00", "2024-01-01T12:00:00+01:60",
    ]) {
      expect(Serializable.wireJSDate.wire.safeFromWire(invalid)).toBeInstanceOf(DataEither.Left);
    }
    for (const iso of ["2000-02-29T23:59:59.123+04:00", "-000001-03-01T00:00:00Z", "+010000-01-01T00:00:00Z"]) {
      expect(Serializable.wireJSDate.wire.safeFromWire(iso)).toEqual(new DataEither.Right(new Date(iso)));
    }
    const rawBytes = new Uint8Array([10, 20, 30, 255]);
    const encodedBytes = Serializable.wireUint8Array.wire.toWire(rawBytes);
    expect(typeof encodedBytes).toBe("string");
    const decodedBytes = Serializable.wireUint8Array.wire.fromWire(encodedBytes);
    expect(decodedBytes).toEqual(rawBytes);
    // Must not expose Node's shared 8KB Buffer slab pool via bytes.buffer
    expect(decodedBytes.buffer.byteLength).toBe(rawBytes.byteLength);
    expect(decodedBytes.byteOffset).toBe(0);
    expect(Serializable.wireUint8Array.wire.safeFromWire("%%%invalid%%%")).toBeInstanceOf(DataEither.Left);

    // Record safeFromWire ignores Object.prototype properties on omitted keys
    const protoFieldRec = record({ constructor: Serializable.wireMaybe(Serializable.wireString) });
    const decodedProtoField = protoFieldRec.wire.safeFromWire({});
    expect(decodedProtoField).toBeInstanceOf(DataEither.Right);
    expect(decodedProtoField.value0.constructor).toBeInstanceOf(DataMaybe.Nothing);

    const eitherDict = Serializable.wireEither(Serializable.wireString)(
      Serializable.wireTuple(Serializable.wireInt)(Serializable.wireBoolean)
    );
    const leftDecoded = eitherDict.wire.fromWire(
      JSON.parse(JSON.stringify(eitherDict.wire.toWire(new DataEither.Left("oops"))))
    );
    expect(leftDecoded instanceof DataEither.Left).toBe(true);
    expect(leftDecoded.value0).toBe("oops");

    const rightDecoded = eitherDict.wire.fromWire(
      JSON.parse(JSON.stringify(eitherDict.wire.toWire(new DataEither.Right(new DataTuple.Tuple(7, true)))))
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
    const none = Serializable.wireRecord()(Serializable.wireRowListNil);
    const unit = Serializable.wireUnit;
    const define = () => Route.defineClientOnlyRoute(none)(unit)(unit)(handle)({
      ...Route.defaultRoute,
      component: () => factory,
    });
    expect(define().component()()).toBeNull();
    expect(factory).not.toHaveBeenCalled();
    vi.stubGlobal("window", { localStorage: { getItem: vi.fn() } });
    try {
      const route = define();
      expect(route.component()).toBe(route.component());
      expect(factory).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // Every route module is imported on the server, so a factory that ran on import would
  // turn a `window` read in one route into a 500 on every page.
  it("does not run a component factory until its route renders", async () => {
    const Route = await import("../../../output/TanStack.Router.Route/index.js");
    const factory = vi.fn(() => window.innerWidth);
    const view = Route.defineRouteView({
      component: factory,
      pendingComponent: new DataMaybe.Just(factory),
      notFoundComponent: new DataMaybe.Just(factory),
      errorComponent: new DataMaybe.Just(factory),
    });
    expect(factory).not.toHaveBeenCalled();
    expect(view.component).toThrow("window is not defined");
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
      const result = await ControlPromise.fromAff(ServerFnMod.callServerFn(noInput)(Serializable.wireString)(fn)())();
      expect(result).toBeInstanceOf(DataEither.Left);
      expect(result.value0).toBeInstanceOf(type);
    }
  });

  // TanStack Start sends the message of an uncaught error, such as one from a database.
  it("logs an uncaught server error and hides its message from the browser", async () => {
    const mw = await import("../../../output/TanStack.Start.Middleware/index.js");
    const { monadThrowAff } = await import("../../../output/Effect.Aff/index.js");
    const error = new Error("postgres://admin:password@db");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("DEV", false);
    try {
      const handler = ServerFnMod.runServerMToWirePromise(Serializable.wireString)(monadThrowAff.throwError(error));
      await expect(mw.runMiddlewareServer(mw.continue(mw.awaitNext(handler)))()).rejects.toThrow(/^Server error\./);
      await expect(mw.runMiddlewareServer(monadThrowAff.throwError(error))()).rejects.toThrow(/^Server error\./);
      expect(log.mock.calls).toEqual([[error], [error]]);
      // Frozen Error instances must not throw TypeError when marked public in dev
      vi.stubEnv("DEV", true);
      const frozen = Object.freeze(new Error("frozen-dev-error"));
      const frozenHandler = ServerFnMod.runServerMToWirePromise(Serializable.wireString)(monadThrowAff.throwError(frozen));
      await expect(mw.runMiddlewareServer(mw.continue(mw.awaitNext(frozenHandler)))()).rejects.toBe(frozen);
    } finally {
      vi.unstubAllEnvs();
      log.mockRestore();
    }
  });

  it("rejects short-circuit HTTP responses before any Wire decoder can run and on RawServerFn", async () => {
    const mw = await import("../../../output/TanStack.Start.Middleware/index.js");
    const http = await import("../../../output/TanStack.Start.Http/index.js");
    const { applicativeAff } = await import("../../../output/Effect.Aff/index.js");
    const res = http.textResponse(http.StatusUnauthorized.value)("Denied");
    const action = mw.runMiddlewareOutcome(new mw.ShortCircuitResponse(res));
    const fn = ServerFnMod.runServerMToPromise(action);
    for (const wire of [Serializable.wireString, Serializable.wireMaybe(Serializable.wireString),
      Serializable.wireArray(Serializable.wireMaybe(Serializable.wireString))]) {
      const result = await ControlPromise.fromAff(ServerFnMod.callServerFn(noInput)(wire)(fn)())();
      expect(result).toBeInstanceOf(DataEither.Left);
      expect(result.value0).toBeInstanceOf(ServerFnMod.HttpError);
      expect(result.value0.value0).toBe(401);
      expect(result.value0.value1).toContain("401");
    }

    // FunctionMiddleware & lifted RequestMiddleware throw tagged x-tss-raw: thrown Responses
    // so RawServerFn returns Left (HttpError) rather than Right WebResponse (both SSR and RPC)
    const shortOutcome = applicativeAff.pure(new mw.ShortCircuitResponse(res));
    await expect(mw.runMiddlewareServer(shortOutcome)()).rejects.toSatisfy(
      (r) => r instanceof Response && r.status === 401 && r.headers.get("x-tss-raw") === "thrown"
    );
    await expect(mw.runLiftedRequestMiddlewareServer(shortOutcome)()).rejects.toSatisfy(
      (r) => r instanceof Response && r.status === 401 && r.headers.get("x-tss-raw") === "thrown"
    );
    const rawFromThrown = await ControlPromise.fromAff(
      ServerFnMod.callRawServerFn(noInput)(() => mw.runMiddlewareServer(shortOutcome)())()
    )();
    expect(rawFromThrown).toBeInstanceOf(DataEither.Left);
    expect(rawFromThrown.value0).toBeInstanceOf(ServerFnMod.HttpError);
    expect(rawFromThrown.value0.value0).toBe(401);

    // Even if an in-process SSR call returns a Response tagged x-tss-raw: thrown, callRawServerFn classifies it as HttpError
    const rawFromReturnedThrown = await ControlPromise.fromAff(
      ServerFnMod.callRawServerFn(noInput)(() =>
        mw.runRequestMiddlewareServer(true)(shortOutcome)()
      )()
    )();
    expect(rawFromReturnedThrown).toBeInstanceOf(DataEither.Left);
    expect(rawFromReturnedThrown.value0).toBeInstanceOf(ServerFnMod.HttpError);
    expect(rawFromReturnedThrown.value0.value0).toBe(401);
  });
});

describe("purescript-react-tanstack-start E2E (production build)", () => {
  it("supports TanStack.Start.Testing and vite-plugin-purescript-start/testing helpers", async () => {
    const Testing = await import("../../../output/TanStack.Start.Testing/index.js");
    const Server = await import("../../../output/TanStack.Start.Server/index.js");
    const Http = await import("../../../output/TanStack.Start.Http/index.js");

    const req = Testing.mkTestRequest({
      ...Testing.defaultTestRequest,
      headers: { cookie: "session=tok123", "x-custom": "hello" },
    });
    const cookieVal = await ControlPromise.fromAff(
      Testing.runTestServerMWithRequest(req)(Server.getCookie("session"))
    )();
    expect(cookieVal).toBeInstanceOf(DataMaybe.Just);
    expect(cookieVal.value0).toBe("tok123");

    const EffectAff = await import("../../../output/Effect.Aff/index.js");
    // Reconciles ServerM response helpers (setResponseHeader, setCookie, setResponseStatus)
    const apiRes = await ControlPromise.fromAff(
      Testing.runTestApiHandler((ctx) =>
        EffectAff.bindAff.bind(Server.setResponseHeader("x-helper-hdr")("applied"))(() =>
          EffectAff.bindAff.bind(Server.setCookie("sid")("tok-abc"))(() =>
            EffectAff.bindAff.bind(Server.setResponseStatus(Http.StatusAccepted.value))(() =>
              EffectAff.applicativeAff.pure(Http.textResponse(Http.StatusOK.value)(Http.apiRequestHeader("x-custom")(ctx.request).value0))
            )
          )
        )
      )({
        params: {},
        request: req,
        context: {},
      })
    )();
    expect(Http.webResponseStatus(apiRes)).toBe(202);
    expect(apiRes.headers.get("x-helper-hdr")).toBe("applied");
    expect(apiRes.headers.get("set-cookie")).toContain("sid=tok-abc");
    expect(await ControlPromise.fromAff(Http.readWebResponseText(apiRes))()).toBe("hello");

    // Thrown ServerM errors reject instead of resolving `undefined`
    await expect(
      ControlPromise.fromAff(
        Testing.runTestServerMWithRequest(req)(EffectAff.monadThrowAff.throwError(new Error("test-boom")))
      )()
    ).rejects.toThrow("test-boom");

    await expect(
      ControlPromise.fromAff(
        Testing.runTestApiHandler(() => EffectAff.monadThrowAff.throwError(new Error("handler-boom")))({
          params: {},
          request: req,
          context: {},
        })
      )()
    ).rejects.toThrow("handler-boom");

    const appRes = await fetchApp(serverHandler, "/robots.txt");
    expect(appRes.status).toBe(200);
    expect(await appRes.text()).toContain("User-agent: *");

    // Testing helpers: mkTestBytesRequest, withTestServerEnv, runTestPublicServerM, runTestApiRoute
    const rawBytes = new Uint8Array([1, 2, 3, 250, 255]);
    const bytesReq = Testing.mkTestBytesRequest({
      method: "POST",
      url: "http://localhost:3000/api/webhook",
      headers: { "content-type": "application/octet-stream" },
      body: rawBytes,
    });
    const echoedBytes = await ControlPromise.fromAff(
      Testing.runTestServerM(Server.readApiRequestBytes(bytesReq))
    )();
    expect(echoedBytes).toEqual(rawBytes);

    // withTestServerEnv sets/unsets env vars and restores on both success and failure
    const ServerM = await import("../../../output/TanStack.Start.ServerM/index.js");
    const prevEnvKey = "PS_TEST_SCOPED_ENV_DEMO";
    const existedBefore = Object.prototype.hasOwnProperty.call(process.env, prevEnvKey);
    const prevVal = process.env[prevEnvKey];
    process.env.PS_TEST_KEEP_ENV = "original";
    try {
      const envInside = await ControlPromise.fromAff(
        Testing.withTestServerEnv({
          [prevEnvKey]: new DataMaybe.Just("scoped-val"),
          PS_TEST_KEEP_ENV: DataMaybe.Nothing.value,
        })(
          Testing.runTestPublicServerM(
            EffectAff.bindAff.bind(Server.getServerEnv(ServerM.monadServerPublicServerM)(prevEnvKey))((a) =>
              EffectAff.bindAff.bind(Server.getServerEnv(ServerM.monadServerPublicServerM)("PS_TEST_KEEP_ENV"))((b) =>
                EffectAff.applicativeAff.pure({ a, b })
              )
            )
          )
        )
      )();
      expect(envInside.a).toBeInstanceOf(DataMaybe.Just);
      expect(envInside.a.value0).toBe("scoped-val");
      expect(envInside.b).toBeInstanceOf(DataMaybe.Nothing);
      expect(process.env[prevEnvKey]).toBe(existedBefore ? prevVal : undefined);
      expect(process.env.PS_TEST_KEEP_ENV).toBe("original");

      await expect(
        ControlPromise.fromAff(
          Testing.withTestServerEnv({ PS_TEST_KEEP_ENV: new DataMaybe.Just("transient") })(
            EffectAff.monadThrowAff.throwError(new Error("env-boom"))
          )
        )()
      ).rejects.toThrow("env-boom");
      expect(process.env.PS_TEST_KEEP_ENV).toBe("original");
    } finally {
      delete process.env.PS_TEST_KEEP_ENV;
    }

    // runTestApiRoute & runTestApiRouteWithContext dispatch CompiledApiRouteSpec, return 405+Allow, and run middleware
    const demoApiSpec = {
      middleware: [
        {
          options: {
            server: async ({ request, context, next }) => {
              if (request.headers.get("x-block") === "1") {
                return new Response("blocked", { status: 403 });
              }
              return next({ context: { fromMw: "mw-ok" } });
            },
          },
        },
      ],
      get: (ctx) => () =>
        ControlPromise.fromAff(
          EffectAff.bindAff.bind(Server.setResponseHeader("x-from-serverm")("yes"))(() =>
            EffectAff.monadEffectAff.liftEffect(
              Http.toWebResponse(
                Http.withCookie("c2")("v2")(
                  Http.withCookie("c1")("v1")(
                    Http.textResponse(Http.StatusOK.value)(`${ctx.params.id}:${ctx.context.fromMw}:${ctx.context.seeded}`)
                  )
                )
              )
            )
          )
        )(),
      post: null,
      put: null,
      patch: null,
      delete: null,
      head: null,
      options: null,
    };

    const routeGetRes = await ControlPromise.fromAff(
      Testing.runTestApiRouteWithContext(demoApiSpec)({
        params: { id: "42" },
        request: Testing.mkTestRequest(Testing.defaultTestRequest),
        context: { seeded: "init" },
      })
    )();
    expect(routeGetRes.status).toBe(200);
    expect(routeGetRes.headers.get("x-from-serverm")).toBe("yes");
    expect(Http.webResponseSetCookies(routeGetRes)).toHaveLength(2);
    expect(await routeGetRes.text()).toBe("42:mw-ok:init");

    const routeBlockedRes = await ControlPromise.fromAff(
      Testing.runTestApiRoute(demoApiSpec)({
        params: { id: "42" },
        request: Testing.mkTestRequest({
          ...Testing.defaultTestRequest,
          headers: { "x-block": "1" },
        }),
      })
    )();
    expect(routeBlockedRes.status).toBe(403);
    expect(await routeBlockedRes.text()).toBe("blocked");

    const route405Res = await ControlPromise.fromAff(
      Testing.runTestApiRoute(demoApiSpec)({
        params: {},
        request: Testing.mkTestRequest({ ...Testing.defaultTestRequest, method: "DELETE" }),
      })
    )();
    expect(route405Res.status).toBe(405);
    expect(route405Res.headers.get("allow")).toBe("GET");

    // runTestApiRoute parity: HEAD falls back to GET with empty body, middleware runs before 405,
    // and thrown redirect/notFound become HTTP 307/404 responses
    const routeHeadRes = await ControlPromise.fromAff(
      Testing.runTestApiRouteWithContext(demoApiSpec)({
        params: { id: "42" },
        request: Testing.mkTestRequest({ ...Testing.defaultTestRequest, method: "HEAD" }),
        context: { seeded: "init" },
      })
    )();
    expect(routeHeadRes.status).toBe(200);
    expect(await routeHeadRes.text()).toBe("");

    const routeBlocked405 = await ControlPromise.fromAff(
      Testing.runTestApiRoute(demoApiSpec)({
        params: {},
        request: Testing.mkTestRequest({
          ...Testing.defaultTestRequest,
          method: "DELETE",
          headers: { "x-block": "1" },
        }),
      })
    )();
    expect(routeBlocked405.status).toBe(403);

    const { redirect: tsRedirect, notFound: tsNotFound } = await import("@tanstack/react-router");
    const signalApiSpec = {
      middleware: [
        {
          options: {
            server: async ({ request, next }) => {
              if (request.headers.get("x-redir") === "1") throw tsRedirect({ href: "/login" });
              if (request.headers.get("x-nf") === "1") throw tsNotFound();
              return next();
            },
          },
        },
      ],
      get: () => () => Promise.resolve(new Response("ok")),
    };
    const sigRedirRes = await ControlPromise.fromAff(
      Testing.runTestApiRoute(signalApiSpec)({
        params: {},
        request: Testing.mkTestRequest({ ...Testing.defaultTestRequest, headers: { "x-redir": "1" } }),
      })
    )();
    expect(sigRedirRes.status).toBe(307);
    expect(sigRedirRes.headers.get("location")).toBe("/login");

    const sigNfRes = await ControlPromise.fromAff(
      Testing.runTestApiRoute(signalApiSpec)({
        params: {},
        request: Testing.mkTestRequest({ ...Testing.defaultTestRequest, headers: { "x-nf": "1" } }),
      })
    )();
    expect(sigNfRes.status).toBe(404);

    // Pure HTTP cookie helpers, RFC 6265 name validation, tryWithCookieOptions, apiRequestSearchParams & isSecureApiRequest
    const cookieReq = Testing.mkTestRequest({
      ...Testing.defaultTestRequest,
      url: "http://example.com/api/cart?tag=a&tag=b",
      headers: {
        cookie: 'a=hello%20world; b="quoted=val"; bad=%E0%A4%A; a=second; __proto__=safe',
        "x-forwarded-proto": "https, http",
      },
    });
    expect(Http.apiRequestSearchParams("tag")(cookieReq)).toEqual(["a", "b"]);
    expect(Http.tryWithCookie("bad(name)/@")("v")(Http.emptyResponse(Http.StatusNoContent.value))).toBeInstanceOf(DataEither.Left);
    expect(Http.tryWithCookieOptions("__Host-sid")("v")(Http.devCookieOptions)(Http.emptyResponse(Http.StatusNoContent.value))).toBeInstanceOf(DataEither.Left);
    expect(Http.tryWithCookie("good_sid")("v")(Http.emptyResponse(Http.StatusNoContent.value))).toBeInstanceOf(DataEither.Right);
    expect(Http.apiRequestCookie("a")(cookieReq)).toEqual(new DataMaybe.Just("hello world"));
    expect(Http.apiRequestCookie("b")(cookieReq)).toEqual(new DataMaybe.Just("quoted=val"));
    expect(Http.apiRequestCookie("bad")(cookieReq)).toEqual(new DataMaybe.Just("%E0%A4%A"));
    expect(Http.apiRequestCookie("missing")(cookieReq)).toBeInstanceOf(DataMaybe.Nothing);
    const parsedCookies = Http.apiRequestCookies(cookieReq);
    expect(parsedCookies.a).toBe("hello world");
    expect(Object.prototype.hasOwnProperty.call(parsedCookies, "__proto__")).toBe(true);
    expect(Http.isSecureApiRequest({ xForwardedProto: false })(cookieReq)).toBe(false);
    expect(Http.isSecureApiRequest({ xForwardedProto: true })(cookieReq)).toBe(true);
    const httpsReq = Testing.mkTestRequest({ ...Testing.defaultTestRequest, url: "https://example.com/" });
    expect(Http.isSecureApiRequest({ xForwardedProto: false })(httpsReq)).toBe(true);

    const multiCookieRes = Http.toWebResponse(
      Http.clearCookieWithOptions("session")({ ...Http.devCookieOptions, path: "/shop" })(
        Http.withCookieOptions("part")("p")({ ...Http.devCookieOptions, partitioned: true })(
          Http.withCookie("browser_id")("bid-1")(
            Http.emptyResponse(Http.StatusNoContent.value)
          )
        )
      )
    )();
    const setCookies = Http.webResponseSetCookies(multiCookieRes);
    expect(setCookies).toHaveLength(3);
    expect(setCookies[0]).toBe("browser_id=bid-1; Path=/; HttpOnly; Secure; SameSite=Lax");
    expect(setCookies[1]).toContain("part=p");
    expect(setCookies[1]).toContain("Partitioned");
    expect(setCookies[1]).toContain("Secure");
    expect(setCookies[2]).toBe("session=; Max-Age=0; Path=/shop; HttpOnly; SameSite=Lax");

    // createPublicGetFn E2E: dynamic cache headers attached ONLY on success, short-TTL on NotFound, NEVER on error
    const pubPostUrl = rpcHandlers.getPublicPostById_createServerFn_handler.url;
    const pubPayloadOk = await toJSONAsync({ data: { postId: "1" } });
    const pubOkRes = await fetchApp(
      serverHandler,
      `${pubPostUrl}?payload=${encodeURIComponent(JSON.stringify(pubPayloadOk))}`,
      { headers: { "x-tsr-serverfn": "true", accept: "application/json" } }
    );
    expect(pubOkRes.status).toBe(200);
    expect(pubOkRes.headers.get("cache-control")).toBe("public, max-age=60, s-maxage=300");
    expect(pubOkRes.headers.get("vercel-cdn-cache-control")).toBe(
      "public, s-maxage=300, stale-while-revalidate=600"
    );
    expect(pubOkRes.headers.get("vercel-cache-tag")).toBe("post:1,posts");

    const pubPayloadOk2 = await toJSONAsync({ data: { postId: "2" } });
    const pubOkRes2 = await fetchApp(
      serverHandler,
      `${pubPostUrl}?payload=${encodeURIComponent(JSON.stringify(pubPayloadOk2))}`,
      { headers: { "x-tsr-serverfn": "true", accept: "application/json" } }
    );
    expect(pubOkRes2.status).toBe(200);
    expect(pubOkRes2.headers.get("vercel-cache-tag")).toBe("post:2,posts");

    const pubPayloadNf = await toJSONAsync({ data: { postId: "999" } });
    const pubNfRes = await fetchApp(
      serverHandler,
      `${pubPostUrl}?payload=${encodeURIComponent(JSON.stringify(pubPayloadNf))}`,
      { headers: { "x-tsr-serverfn": "true", accept: "application/json" } }
    );
    expect(pubNfRes.status).toBe(404);
    expect(pubNfRes.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=30");
    expect(pubNfRes.headers.get("vercel-cache-tag")).toBe("posts");
    expect(pubNfRes.headers.get("vercel-cdn-cache-control")).toBeNull();

    // Verify client RPC decoding of createPublicGetFn NotFoundError via callServerFn
    const rpcPubPost = await createRpcTestClient(
      serverHandler,
      rpcHandlers.getPublicPostById_createServerFn_handler,
      "GET"
    );
    const postIdWire = record({ postId: Serializable.wireString });
    const postWireDict = record({ id: Serializable.wireString, title: Serializable.wireString, body: Serializable.wireString });
    const pubNfEither = await ControlPromise.fromAff(
      ServerFnMod.callServerFn(ServerFnMod.serverFnInput(postIdWire))(postWireDict)(rpcPubPost)({ postId: "999" })
    )();
    expect(pubNfEither).toBeInstanceOf(DataEither.Left);
    expect(pubNfEither.value0).toBeInstanceOf(ServerFnMod.NotFoundError);

    const pubFailUrl = rpcHandlers.getPublicFailingFn_createServerFn_handler.url;
    const pubPayloadEmpty = await toJSONAsync({ data: undefined });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const pubFailRes = await fetchApp(
        serverHandler,
        `${pubFailUrl}?payload=${encodeURIComponent(JSON.stringify(pubPayloadEmpty))}`,
        { headers: { "x-tsr-serverfn": "true", accept: "application/json" } }
      );
      expect(pubFailRes.status).toBe(500);
      expect(pubFailRes.headers.get("cache-control")).toBeNull();
      expect(pubFailRes.headers.get("vercel-cdn-cache-control")).toBeNull();

      // Rejects Set-Cookie in public cacheHeaders
      await expect(
        Server.runPublicServerMToWirePromise(Serializable.wireString)((val) => [
          new DataTuple.Tuple("Set-Cookie", `sid=${val}`),
        ])([])(EffectAff.applicativeAff.pure("ok"))()
      ).rejects.toThrow();

      // SSR isolation: calling a createPublicGetFn during a non-RPC SSR page request must NOT
      // pollute the SSR HTML document response with public Cache-Control headers.
      const { createServerEntry, getResponseHeaders, setCookie: tsSetCookie } = await import("@tanstack/react-start/server");
      const ssrRes = await createServerEntry({
        fetch: async () => {
          await Server.runPublicServerMToWirePromise(Serializable.wireString)(() => [
            new DataTuple.Tuple("Cache-Control", "public, s-maxage=3600"),
          ])([])(EffectAff.applicativeAff.pure("public-data"))();
          return new Response("<html>private</html>", { status: 200, headers: getResponseHeaders() });
        },
      }).fetch(new Request("http://localhost:3000/dashboard"));
      expect(ssrRes.headers.get("cache-control")).toBeNull();

      // RPC multi-value cacheHeaders preserve all entries of the same header name
      const multiTagRes = await createServerEntry({
        fetch: async () => {
          await Server.runPublicServerMToWirePromise(Serializable.wireString)(() => [
            new DataTuple.Tuple("Cache-Control", "public, s-maxage=60"),
            new DataTuple.Tuple("Vercel-Cache-Tag", "post:1"),
            new DataTuple.Tuple("Vercel-Cache-Tag", "posts"),
          ])([])(EffectAff.applicativeAff.pure("ok"))();
          return new Response("ok", { status: 200, headers: getResponseHeaders() });
        },
      }).fetch(new Request("http://localhost:3000/_serverFn/pub", { headers: { "x-tsr-serverfn": "true" } }));
      expect(multiTagRes.headers.get("vercel-cache-tag")).toBe("post:1, posts");

      // Refuses to attach public cache headers if global middleware already set Set-Cookie
      let setCookieErr;
      const setCookieGuardRes = await createServerEntry({
        fetch: async () => {
          tsSetCookie("sid", "secret", { httpOnly: true, secure: true, path: "/" });
          try {
            await Server.runPublicServerMToWirePromise(Serializable.wireString)(() => [
              new DataTuple.Tuple("Cache-Control", "public, s-maxage=60"),
            ])([])(EffectAff.applicativeAff.pure("ok"))();
          } catch (err) {
            setCookieErr = err;
            throw err;
          }
          return new Response("ok");
        },
      }).fetch(new Request("http://localhost:3000/_serverFn/pub", { headers: { "x-tsr-serverfn": "true" } }));
      expect(setCookieErr).toBeInstanceOf(Error);
      expect(setCookieGuardRes.status).toBe(500);
      expect(setCookieGuardRes.headers.get("cache-control")).toBeNull();
    } finally {
      errSpy.mockRestore();
    }

    const rpcGetPost = await createRpcTestClient(serverHandler, rpcHandlers.getPostById_createServerFn_handler, "GET");
    const postWire = await rpcGetPost({ data: { postId: "1" } });
    expect(postWire.__ps).toBe("J");
    expect(postWire.v.title).toBe("Type-Safe Full-Stack PureScript");

    // RawServerFn returning JSON must NOT be misparsed as seroval cross-JSON
    const rpcRawJson = await createRpcTestClient(serverHandler, rpcHandlers.exportNotesJsonRaw_createServerFn_handler, "GET");
    const rawJsonRes = await rpcRawJson();
    expect(rawJsonRes).toBeInstanceOf(Response);
    expect(rawJsonRes.status).toBe(200);
    expect(await rawJsonRes.json()).toMatchObject({ kind: "raw-json" });

    // RawServerFn with validated input returning CSV text
    const rpcRawCsv = await createRpcTestClient(serverHandler, rpcHandlers.exportNotesCsv_createServerFn_handler, "GET");
    const rawCsvRes = await rpcRawCsv({ data: { label: "notes" } });
    expect(rawCsvRes).toBeInstanceOf(Response);
    expect(await rawCsvRes.text()).toMatch(/^label,count\nnotes,\d+\n$/);

    // RawServerFn invoked through PureScript callRawServerFn
    const labelWire = record({ label: Serializable.wireString });
    const rawCallEither = await ControlPromise.fromAff(
      ServerFnMod.callRawServerFn(ServerFnMod.serverFnInput(labelWire))(rpcRawCsv)({ label: "ps" })
    )();
    expect(rawCallEither).toBeInstanceOf(DataEither.Right);
    expect(await ControlPromise.fromAff(Http.readWebResponseText(rawCallEither.value0))()).toMatch(/^label,count\nps,\d+\n$/);

    // Cross-site CSRF failure rejects cleanly in createRpcTestClient instead of returning 403 Response as data
    const badSiteClient = await createRpcTestClient(serverHandler, rpcHandlers.getPostById_createServerFn_handler, "GET", {
      headers: { "sec-fetch-site": "cross-site" },
    });
    await expect(badSiteClient({ data: { postId: "1" } })).rejects.toThrow(/403/);

    // createRpcTestClient preserves redirect and notFound signals, accepts Headers instances, and rejects truncated frames
    const rpcRedirect = await createRpcTestClient(serverHandler, rpcHandlers.redirectToAboutFn_createServerFn_handler, "GET");
    const redirectEither = await ControlPromise.fromAff(
      ServerFnMod.callServerFn(noInput)(Serializable.wireString)(rpcRedirect)()
    )();
    expect(redirectEither).toBeInstanceOf(DataEither.Left);
    expect(redirectEither.value0).toBeInstanceOf(ServerFnMod.RedirectError);

    const notFoundHandler = {
      fetch: async () => new Response(JSON.stringify({ isNotFound: true }), {
        status: 404,
        headers: { "content-type": "application/json" },
      }),
    };
    const rpcNotFound = await createRpcTestClient(notFoundHandler, "/_serverFn/nf", "GET");
    const nfEither = await ControlPromise.fromAff(
      ServerFnMod.callServerFn(noInput)(Serializable.wireString)(rpcNotFound)()
    )();
    expect(nfEither).toBeInstanceOf(DataEither.Left);
    expect(nfEither.value0).toBeInstanceOf(ServerFnMod.NotFoundError);

    let seenHeader;
    const hdrHandler = {
      fetch: async (r) => {
        seenHeader = r.headers.get("x-from-headers-obj");
        return new Response(JSON.stringify({ result: "ok" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    };
    const rpcHdr = await createRpcTestClient(hdrHandler, "/_serverFn/hdr", "GET");
    expect(await rpcHdr({ headers: new Headers({ "x-from-headers-obj": "yes" }) })).toBe("ok");
    expect(seenHeader).toBe("yes");

    const truncatedHandler = {
      fetch: async () => {
        const badFrame = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 50, 1, 2, 3]);
        return new Response(badFrame, {
          status: 200,
          headers: { "content-type": "application/x-tss-framed; v=1", "x-tss-serialized": "true" },
        });
      },
    };
    const rpcTrunc = await createRpcTestClient(truncatedHandler, "/_serverFn/trunc", "GET");
    await expect(rpcTrunc()).rejects.toThrow(/Incomplete frame|Truncated framed response/);

    // createRpcTestClient decodes framed RawStream responses incrementally (resolves before stream closes)
    let streamCtrl;
    const enc = new TextEncoder();
    const mkFrame = (type, streamId, payloadBytes) => {
      const out = new Uint8Array(9 + payloadBytes.byteLength);
      const dv = new DataView(out.buffer);
      dv.setUint8(0, type);
      dv.setUint32(1, streamId, false);
      dv.setUint32(5, payloadBytes.byteLength, false);
      out.set(payloadBytes, 9);
      return out;
    };
    // Grab TanStack Start's real frame-0 JSON header from streamNoteLines, then feed live stream chunks incrementally
    const realFramedRes = await fetchApp(
      serverHandler,
      `${rpcHandlers.streamNoteLines_createServerFn_handler.url}?payload=${encodeURIComponent(JSON.stringify(await toJSONAsync({ data: undefined })))}`,
      { headers: { "x-tsr-serverfn": "true", accept: "application/x-tss-framed, application/json" } }
    );
    const realFramedBuf = new Uint8Array(await realFramedRes.arrayBuffer());
    const frame0Len = new DataView(realFramedBuf.buffer, realFramedBuf.byteOffset, realFramedBuf.byteLength).getUint32(5, false);
    const realFrame0 = realFramedBuf.subarray(0, 9 + frame0Len);
    const realStreamId = new DataView(realFramedBuf.buffer, realFramedBuf.byteOffset, realFramedBuf.byteLength).getUint32(9 + frame0Len + 1, false);
    const streamingHandler = {
      fetch: async () =>
        new Response(
          new ReadableStream({
            start(c) {
              streamCtrl = c;
              // Enqueue frame-0 JSON + first chunk while leaving the underlying HTTP stream open
              c.enqueue(realFrame0);
              c.enqueue(mkFrame(1, realStreamId, enc.encode("live-chunk")));
            },
          }),
          {
            status: 200,
            headers: { "content-type": "application/x-tss-framed; v=1", "x-tss-serialized": "true" },
          }
        ),
    };
    const rpcLiveStream = await createRpcTestClient(streamingHandler, "/_serverFn/live", "GET");
    const liveStream = await rpcLiveStream();
    expect(liveStream).toBeInstanceOf(ReadableStream);
    const liveReader = liveStream.getReader();
    const firstChunk = await liveReader.read();
    expect(new TextDecoder().decode(firstChunk.value)).toBe("live-chunk");
    streamCtrl.enqueue(mkFrame(2, realStreamId, new Uint8Array(0)));
    streamCtrl.close();
    expect((await liveReader.read()).done).toBe(true);

    // runRequestMiddlewareServer marks short-circuit JSON responses on serverFn requests with x-tss-raw: thrown
    const Middleware = await import("../../../output/TanStack.Start.Middleware/index.js");
    const shortJson = new Middleware.ShortCircuitResponse(Http.jsonResponse(Serializable.plainJsonRecord()(Serializable.plainJsonRowListCons({ reflectSymbol: () => "err" })(Serializable.plainJsonString)(Serializable.plainJsonRowListNil)))(Http.StatusUnauthorized.value)({ err: "denied" }));
    const rpcShortRes = await Middleware.runRequestMiddlewareServer(true)(EffectAff.applicativeAff.pure(shortJson))();
    expect(rpcShortRes.headers.get("x-tss-raw")).toBe("thrown");
    const pageShortRes = await Middleware.runRequestMiddlewareServer(false)(EffectAff.applicativeAff.pure(shortJson))();
    expect(pageShortRes.headers.get("x-tss-raw")).toBeNull();

    // defaultRootRoute / defaultLayoutRoute omit unused beforeLoad to avoid per-navigation Aff overhead
    const RouteMod = await import("../../../output/TanStack.Router.Route/index.js");
    const { root } = await import("../../../output/Generated.Routes/index.js");
    const emptyRecWire = Serializable.wireRecord()(Serializable.wireRowListNil);
    const compiledRoot = RouteMod.defineRootRoute(emptyRecWire)(Serializable.wireUnit)(Serializable.wireUnit)(root)({
      ...RouteMod.defaultRootRoute,
      component: () => () => () => null,
    });
    expect(compiledRoot.beforeLoad).toBeNull();
    const compiledRootWithGuard = RouteMod.defineRootRoute(emptyRecWire)(Serializable.wireUnit)(Serializable.wireUnit)(root)({
      ...RouteMod.defaultRootRoute,
      beforeLoad: () => EffectAff.applicativeAff.pure(new RouteMod.Ok({})),
      component: () => () => () => null,
    });
    expect(typeof compiledRootWithGuard.beforeLoad).toBe("function");
  });

  it("handles RawStream unwrap on both server RawStream wrappers and client ReadableStreams, HttpStatus 200-599/205, SSE sanitization & stream cancellation, partitioned cookies, and immutable NextResult headers", async () => {
    const Http = await import("../../../output/TanStack.Start.Http/index.js");
    const Server = await import("../../../output/TanStack.Start.Server/index.js");
    const Middleware = await import("../../../output/TanStack.Start.Middleware/index.js");
    const EffectAff = await import("../../../output/Effect.Aff/index.js");

    // 1. unwrapRawStream works on both server RawStream wrapper AND client deserialized ReadableStream
    const byteStream = Serializable.createByteStream((ctrl) =>
      EffectAff.bindAff.bind(EffectAff.monadEffectAff.liftEffect(ctrl.enqueueText("hello-raw")))(() =>
        EffectAff.monadEffectAff.liftEffect(ctrl.close)
      )
    )();
    const wrapped = Http.rawTextStream(byteStream);
    expect(Http.unwrapRawStream(wrapped)).toBe(byteStream);
    expect(Http.unwrapRawStream(byteStream)).toBe(byteStream);
    expect(await ControlPromise.fromAff(Serializable.readByteStreamText(Http.unwrapRawStream(byteStream)))()).toBe("hello-raw");

    // 2. streamNoteLines RPC endpoint streams framed RawStream and createRpcTestClient decodes it to ReadableStream -> unwrapRawStream -> readByteStreamText
    const rpcStream = await createRpcTestClient(serverHandler, rpcHandlers.streamNoteLines_createServerFn_handler, "GET");
    const streamedFromClient = await rpcStream();
    expect(streamedFromClient).toBeInstanceOf(ReadableStream);
    const decodedStreamText = await ControlPromise.fromAff(
      Serializable.readByteStreamText(Http.unwrapRawStream(streamedFromClient))
    )();
    expect(decodedStreamText).toBe("chunk-1\nchunk-2\n");

    // 3. HttpStatus rejects < 200 and strips body for 205 Reset Content
    expect(Http.customStatus(100)).toBeInstanceOf(DataMaybe.Nothing);
    expect(Http.customStatus(199)).toBeInstanceOf(DataMaybe.Nothing);
    const s205 = Http.customStatus(205);
    expect(s205).toBeInstanceOf(DataMaybe.Just);
    const res205 = Http.toWebResponse(Http.textResponse(s205.value0)("ignored"))();
    expect(res205.status).toBe(205);
    expect(await res205.text()).toBe("");

    // 4. sseResponse omits HTTP/2-forbidden connection header; formatSseEvent sanitizes CR/LF/NUL
    const sse = Http.sseResponse(byteStream);
    expect(sse.headers.some((t) => t.value0.toLowerCase() === "connection")).toBe(false);
    const sanitizedSse = Serializable.createSseStream((ctrl) =>
      EffectAff.bindAff.bind(
        EffectAff.monadEffectAff.liftEffect(
          ctrl.send({
            event: new DataMaybe.Just("bad\nevent: injected"),
            id: new DataMaybe.Just("1\r\n\0id: 2"),
            data: "a\rb\nc",
          })
        )
      )(() => EffectAff.monadEffectAff.liftEffect(ctrl.close))
    )();
    expect(await ControlPromise.fromAff(Serializable.readByteStreamText(sanitizedSse))()).toBe(
      "event: badevent: injected\nid: 1id: 2\ndata: a\ndata: b\ndata: c\n\n"
    );

    // 5. Cancelling a ByteStream kills the producer Aff fiber and runs cleanup
    let cleanedUp = false;
    const cancellable = Serializable.createByteStream(() =>
      EffectAff.generalBracket(EffectAff.applicativeAff.pure(undefined))({
        killed: () => () => EffectAff.monadEffectAff.liftEffect(() => { cleanedUp = true; }),
        failed: () => () => EffectAff.applicativeAff.pure(undefined),
        completed: () => () => EffectAff.applicativeAff.pure(undefined),
      })(() => EffectAff.delay(60000))
    )();
    await cancellable.cancel("client-gone");
    await vi.waitFor(() => expect(cleanedUp).toBe(true), { timeout: 2000 });

    // 6. Partitioned cookies always enforce Secure=true (even from devCookieOptions)
    const Testing = await import("../../../output/TanStack.Start.Testing/index.js");
    const req = Testing.mkTestRequest(Testing.defaultTestRequest);
    const cookieRes = await ControlPromise.fromAff(
      Testing.runTestApiHandler(() =>
        EffectAff.bindAff.bind(
          Server.setCookieWithOptions("part")("v")({ ...Server.devCookieOptions, partitioned: true })
        )(() => EffectAff.applicativeAff.pure(Http.emptyResponse(Http.StatusNoContent.value)))
      )({ params: {}, request: req, context: {} })
    )();
    const setCookie = cookieRes.headers.get("set-cookie") || "";
    expect(setCookie).toMatch(/Partitioned/i);
    expect(setCookie).toMatch(/Secure/i);

    // 7. setNextResultHeader / appendNextResultHeader safely clone immutable Response.headers
    const immutableNext = { response: Response.redirect("https://example.com/", 302) };
    await ControlPromise.fromAff(Middleware.setNextResultHeader("x-mutated")("ok")(immutableNext))();
    await ControlPromise.fromAff(Middleware.appendNextResultHeader("x-multi")("a")(immutableNext))();
    expect((await ControlPromise.fromAff(Middleware.nextResultHeader("x-mutated")(immutableNext))()).value0).toBe("ok");
    expect(immutableNext.response.headers.get("x-multi")).toBe("a");

    // 8. defineRouterOptionsPerRequest produces isolated per-request nonces and dehydrate/hydrate state
    const RouteMod = await import("../../../output/TanStack.Router.Route/index.js");
    let seq = 0;
    const perReqFactory = RouteMod.defineRouterOptionsPerRequest(() => {
      const id = ++seq;
      return {
        ...RouteMod.defaultRouterOptions,
        ssrNonce: new DataMaybe.Just(() => `nonce-${id}`),
        dehydrate: new DataMaybe.Just(EffectAff.applicativeAff.pure({ reqId: id })),
      };
    });
    const opts1 = perReqFactory();
    const opts2 = perReqFactory();
    expect(opts1.ssrNonce()).toBe("nonce-1");
    expect(opts2.ssrNonce()).toBe("nonce-2");
    expect(await opts1.dehydrate()).toEqual({ reqId: 1 });
    expect(await opts2.dehydrate()).toEqual({ reqId: 2 });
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

  it("genuinely code-splits route UIs (including single-file routes with loader/beforeLoad/headers) into lazy chunks", () => {
    const clientAssetsDir = path.join(appRoot, "dist/client/assets");
    const files = fs.readdirSync(clientAssetsDir).filter((f) => f.endsWith(".js"));
    const mainFile = files.find((f) => f.startsWith("index-"));
    const aboutFile = files.find((f) => f.startsWith("about-"));
    const postFile = files.find((f) => f.startsWith("_postId-"));
    const widgetFile = files.find((f) => f.startsWith("client-widget-"));
    const indexRouteFile = files.find((f) => f.startsWith("routes-"));
    const authLayoutFile = files.find((f) => f.startsWith("_authenticated-"));
    const dashboardFile = files.find((f) => f.startsWith("dashboard-"));

    expect(mainFile).toBeTruthy();
    expect(aboutFile).toBeTruthy();
    expect(postFile).toBeTruthy();
    expect(widgetFile).toBeTruthy();
    expect(indexRouteFile).toBeTruthy();
    expect(authLayoutFile).toBeTruthy();
    expect(dashboardFile).toBeTruthy();

    const mainCode = fs.readFileSync(path.join(clientAssetsDir, mainFile), "utf8");
    const aboutCode = fs.readFileSync(path.join(clientAssetsDir, aboutFile), "utf8");
    const postCode = fs.readFileSync(path.join(clientAssetsDir, postFile), "utf8");
    const widgetCode = fs.readFileSync(path.join(clientAssetsDir, widgetFile), "utf8");
    const indexRouteCode = fs.readFileSync(path.join(clientAssetsDir, indexRouteFile), "utf8");
    const authLayoutCode = fs.readFileSync(path.join(clientAssetsDir, authLayoutFile), "utf8");
    const dashboardCode = fs.readFileSync(path.join(clientAssetsDir, dashboardFile), "utf8");

    expect(mainCode).not.toContain("About PureScript + TanStack Start");
    expect(mainCode).not.toContain("Route param postId:");
    expect(mainCode).not.toContain("Client-Only Selective SSR Route");
    expect(mainCode).not.toContain("New note title...");
    expect(mainCode).not.toContain("Pathless Layout Context");
    expect(mainCode).not.toContain("Dashboard for ");

    expect(aboutCode).toContain("About PureScript + TanStack Start");
    expect(postCode).toContain("Route param postId:");
    expect(widgetCode).toContain("Client-Only Selective SSR Route");
    expect(indexRouteCode).toContain("New note title...");
    expect(authLayoutCode).toContain("Pathless Layout Context");
    expect(dashboardCode).toContain("Dashboard for ");
  });

  it("tree-shakes unused server functions out of client bundles", () => {
    const clientAssetsDir = path.join(appRoot, "dist/client/assets");
    const clientCode = fs
      .readdirSync(clientAssetsDir)
      .filter((f) => f.endsWith(".js"))
      .map((f) => fs.readFileSync(path.join(clientAssetsDir, f), "utf8"))
      .join("\n");

    const serverAssetsDir = path.join(appRoot, "dist/server/assets");
    const fnChunk = fs
      .readdirSync(serverAssetsDir)
      .find((f) => f.startsWith("Functions.Notes-") && f.endsWith(".js"));
    const serverFnCode = fs.readFileSync(path.join(serverAssetsDir, fnChunk), "utf8");
    const idByName = new Map(
      [...serverFnCode.matchAll(/id:\s*"([^"]+)",\s*name:\s*"([^"]+)"/g)].map(([, id, name]) => [name, id])
    );

    // Unused server functions (never imported by any client route) must be tree-shaken
    for (const unused of [
      "streamNoteLines",
      "redirectToAboutFn",
      "readServerEnvDemo",
      "getPublicPostById",
      "getPublicFailingFn",
      "exportNotesJsonRaw",
      "exportNotesCsv",
      "addNote",
    ]) {
      const id = idByName.get(unused);
      expect(id, `expected serverFn ${unused} in server manifest`).toBeTruthy();
      expect(clientCode, `unused serverFn ${unused} should be tree-shaken from client`).not.toContain(id);
    }

    // Used server functions must remain present in client bundle
    for (const used of ["getNotes", "getPostById", "getCurrentSession", "setDemoSessionCookie", "addNoteForm"]) {
      const id = idByName.get(used);
      expect(id, `expected serverFn ${used} in server manifest`).toBeTruthy();
      expect(clientCode, `used serverFn ${used} should remain in client`).toContain(id);
    }

    // Separate cached framework vendor chunk (React + TanStack + Seroval) & stripped server-only headers
    const files = fs.readdirSync(clientAssetsDir).filter((f) => f.endsWith(".js"));
    expect(files.some((f) => f.startsWith("framework-"))).toBe(true);
    expect(clientCode).not.toContain("private, no-store");
    expect(clientCode).not.toContain("TypeMismatch");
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
      new Request("http://localhost:3000/?filter[nested]=1&unknown[]=broken")
    );
    expect(badRes.status).toBe(200);

    // Numeric string query params (e.g. searching for album "1999") canonicalize and survive as String
    const numericRedirect = await serverHandler.fetch(
      new Request("http://localhost:3000/?filter=1999")
    );
    expect(numericRedirect.status).toBe(307);
    expect(numericRedirect.headers.get("location")).toBe("/?filter=%221999%22");
    const numericRes = await serverHandler.fetch(
      new Request(`http://localhost:3000${numericRedirect.headers.get("location")}`)
    );
    expect(numericRes.status).toBe(200);
    expect(await numericRes.text()).toContain("Filter active: 1999");
  });

  it("SSR renders split /posts/$postId with dynamic head title, Open Graph override, canonical link, deferred script, ISR Cache-Control header, Either ADT, and streamed Deferred <Await>", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/posts/1"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(
      "public, s-maxage=60, stale-while-revalidate=300"
    );
    expect(html).toContain("<title>Type-Safe Full-Stack PureScript — Post #1</title>");
    const doc = new JSDOM(html).window.document;
    expect(doc.querySelector('meta[property="og:title"]')?.getAttribute("content")).toBe(
      "Type-Safe Full-Stack PureScript — Post #1"
    );
    // Child route `og:type="article"` overrides root `og:type="website"`.
    const ogTypes = [...doc.querySelectorAll('meta[property="og:type"]')].map((m) => m.getAttribute("content"));
    expect(ogTypes).toEqual(["article"]);
    expect(doc.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(
      "Built on React 19 + TanStack Start."
    );
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://example.com/posts/1");
    const analyticsScript = doc.querySelector('script[src="/analytics.js"]');
    expect(analyticsScript).toBeTruthy();
    expect(analyticsScript.hasAttribute("defer")).toBe(true);
    expect(analyticsScript.getAttribute("defer")).toBe("");
    expect(analyticsScript.getAttribute("crossorigin")).toBe("anonymous");
    expect(html).toContain("Route param postId: 1");
    expect(html).toContain("Verified: post-1");
    expect(html).toContain("Streamed summary for 1");
  });

  it("renders HeadMeta inlineStyle and ScriptOnce on the server", async () => {
    const Head = await import("../../../output/TanStack.Router.Head/index.js");
    const Components = await import("../../../output/TanStack.Router.Components/index.js");
    const formatted = Head.formatHeadMeta({
      ...Head.emptyHeadMeta,
      meta: [
        Head.metaCharSet("utf-8"),
        Head.metaProperty("og:image")("https://example.com/og.png"),
      ],
      links: [
        Head.preloadLink()({ href: "/inter.woff2", as: "font", crossOrigin: "anonymous" }),
      ],
      styles: [
        Head.inlineStyle()("body { margin: 0; }")({ media: "screen" }),
      ],
      scripts: [
        Head.externalScript()("/sdk.js")({ async: true, defer: true }),
      ],
    });
    expect(formatted.meta).toEqual([
      { charSet: "utf-8" },
      { property: "og:image", content: "https://example.com/og.png" },
    ]);
    expect(formatted.links).toEqual([
      { rel: "preload", href: "/inter.woff2", as: "font", crossOrigin: "anonymous" },
    ]);
    expect(formatted.styles).toEqual([
      { children: "body { margin: 0; }", media: "screen" },
    ]);
    expect(formatted.scripts).toEqual([
      { src: "/sdk.js", async: true, defer: true },
    ]);

    const root = createRootRoute({
      head: () => formatted,
      shellComponent: ({ children }) => createElement("html", { "data-shell": "ok" },
        createElement("head", null, Components.headContent),
        createElement("body", null, children, Components.scriptOnce("window.__theme='dark'"))
      ),
      component: () => createElement("main", null, "shell-child"),
    });
    const routeTree = root.addChildren([createRoute({ getParentRoute: () => root, path: "/" })]);
    const router = createRouter({ routeTree, isServer: true, history: createMemoryHistory({ initialEntries: ["/"] }) });
    await router.load();
    const ssrHtml = renderToString(createElement(RouterProvider, { router }));
    expect(ssrHtml).toContain('data-shell="ok"');
    expect(ssrHtml).toContain("shell-child");
    expect(ssrHtml).toContain('<style media="screen">body { margin: 0; }</style>');
    expect(ssrHtml).toContain("window.__theme='dark';document.currentScript.remove()");

    // Verify inlineScript also renders inside <HeadContent>
    const inlineHead = Head.formatHeadMeta({
      ...Head.emptyHeadMeta,
      scripts: [Head.inlineScript()("window.__inline=1;")({ type: "text/javascript" })],
    });
    const inlineRoot = createRootRoute({
      head: () => inlineHead,
      component: () => createElement("html", null, createElement("head", null, Components.headContent), createElement("body", null)),
    });
    const inlineRouter = createRouter({
      routeTree: inlineRoot.addChildren([createRoute({ getParentRoute: () => inlineRoot, path: "/" })]),
      isServer: true,
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    await inlineRouter.load();
    expect(renderToString(createElement(RouterProvider, { router: inlineRouter }))).toContain("window.__inline=1;");
  });

  // Text that could end the tag would let the author of a post run a script on the page.
  it("escapes </script> in JSON-LD made from loader data", async () => {
    const html = await (await serverHandler.fetch(new Request("http://localhost:3000/posts/2"))).text();
    const script = new JSDOM(html).window.document.querySelector('script[type="application/ld+json"]');
    expect(JSON.parse(script.textContent).articleBody).toContain("text such as </script> stays text");
  });

  it("does not accept TrustedHtml from the browser", async () => {
    const decoded = Serializable.wireTrustedHtml.wire.safeFromWire("<img onerror=alert(1)>");
    expect(decoded).toBeInstanceOf(DataEither.Left);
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
    expect(authRes.headers.get("x-dashboard-mw")).toBe("active");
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

  it("streams SSE events, preserves multi-value headers, and echoes binary bytes on /api/stream", async () => {
    const sseRes = await serverHandler.fetch(new Request("http://localhost:3000/api/stream"));
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    expect(sseRes.headers.get("x-tag")).toBe("first, second");
    expect(await sseRes.text()).toBe("event: greeting\nid: 1\ndata: hello\n\nid: 2\ndata: line1\ndata: line2\n\n");

    const payload = new Uint8Array([0, 1, 2, 255, 128]);
    const binRes = await serverHandler.fetch(
      new Request("http://localhost:3000/api/stream", {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: payload,
      })
    );
    expect(binRes.status).toBe(200);
    expect(binRes.headers.get("content-type")).toBe("application/octet-stream");
    expect(new Uint8Array(await binRes.arrayBuffer())).toEqual(payload);
  });

  it("serves dotted literal API route /robots.txt and dotted inline-param /og/{$slug}.png via routePattern without localizing them", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/robots.txt"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(await res.text()).toBe("User-agent: *\nAllow: /\n");

    const localized = await serverHandler.fetch(new Request("http://localhost:3000/fr/robots.txt"));
    expect(localized.status).toBe(404);

    // Braced param /og/{$slug}.png extracts params.slug cleanly and rejects non-.png extensions
    const ogRes = await serverHandler.fetch(new Request("http://localhost:3000/og/hello-world.png"));
    expect(ogRes.status).toBe(200);
    expect(await ogRes.text()).toBe("og-image:hello-world");

    const ogBadExt = await serverHandler.fetch(new Request("http://localhost:3000/og/hello-world.jpg"));
    expect(ogBadExt.status).toBe(404);

    const ogLocalized = await serverHandler.fetch(new Request("http://localhost:3000/fr/og/hello-world.png"));
    expect(ogLocalized.status).toBe(404);
  });

  it("serves tag-free PlainJson on /api/health (Maybe Nothing -> null, zero __ps tags)", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/api/health"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = await res.json();
    expect(body).toEqual({
      ok: true,
      framework: "purescript-react-tanstack-start",
      globalMw: true,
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

    // Follow-up RPC sending the cookie back reads the session cleanly
    const sessionUrl = `http://localhost:3000${rpcHandlers.getCurrentSession_createServerFn_handler.url}`;
    const sessionRes = await serverHandler.fetch(
      new Request(sessionUrl, {
        method: "GET",
        headers: {
          "x-tsr-serverfn": "true",
          accept: "application/json",
          cookie: "ps_demo_user=Bob",
          "sec-fetch-site": "same-origin",
        },
      })
    );
    expect(sessionRes.status).toBe(200);
    const sessionDecoded = fromCrossJSON(await sessionRes.json(), { plugins: defaultSerovalDeserializerPlugins });
    expect(sessionDecoded.result).toEqual({ __ps: "J", v: { name: "Bob", role: { __ps: "J", v: "member" } } });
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
      ServerFnMod.callServerFn(noInput)(Serializable.wireString)(fakeRedirectFn)()
    )();
    expect(outcome instanceof DataEither.Left).toBe(true);
    expect(outcome.value0 instanceof ServerFnMod.RedirectError).toBe(true);
  });

  it("reads an empty file input as no file", async () => {
    const { readFormFile, readFormField, snapshotFormData } = await import("../../../output/TanStack.Start.FormData/index.js");
    const { Nothing } = await import("../../../output/Data.Maybe/index.js");
    const fields = new FormData();
    fields.append("empty", new File([], ""));
    fields.append("photo", new File(["x"], "photo.png"));
    const snapshot = snapshotFormData(fields)();
    fields.delete("photo");
    expect(readFormFile("empty")(snapshot)).toBeInstanceOf(Nothing);
    expect(readFormFile("photo")(snapshot).value0.name).toBe("photo.png");
    expect(readFormField("photo")(snapshot)).toBeInstanceOf(Nothing);
  });

  // src/Start.purs replaces TanStack Start's default middleware, which includes this check.
  it.each(["GET", "POST"])("refuses a %s server function call from another site", async (method) => {
    const { getNotes_createServerFn_handler, addNote_createServerFn_handler } = rpcHandlers;
    const fn = method === "GET" ? getNotes_createServerFn_handler : addNote_createServerFn_handler;
    const status = async (site) => {
      const headers = { "x-tsr-serverfn": "true", "sec-fetch-site": site, "content-type": "application/json" };
      const body = method === "GET" ? undefined : JSON.stringify(await toJSONAsync({ data: { title: "" } }));
      return (await serverHandler.fetch(new Request(`http://localhost:3000${fn.url}`, { method, headers, body }))).status;
    };
    expect(await status("cross-site")).toBe(403);
    expect(await status("same-origin")).not.toBe(403);
  });

  it("executes real HTTP POST RPC for addNote & POST-only FormData addNoteForm", async () => {
    const clientAddNote = await createRpcTestClient(serverHandler, rpcHandlers.addNote_createServerFn_handler, "POST");
    const noteWire = record({ id: Serializable.wireInt, title: Serializable.wireString });
    const titleInWire = record({ title: Serializable.wireString });

    // Validation error via safeFromWire + domain check
    const badEither = await ControlPromise.fromAff(
      ServerFnMod.callServerFn(ServerFnMod.serverFnInput(titleInWire))(noteWire)(clientAddNote)({ title: "   " })
    )();
    expect(badEither instanceof DataEither.Left).toBe(true);
    expect(badEither.value0 instanceof ServerFnMod.ValidationError).toBe(true);
    expect(badEither.value0.value0).toBe("Title cannot be empty");

    // Valid JSON POST RPC
    const okEither = await ControlPromise.fromAff(
      ServerFnMod.callServerFn(ServerFnMod.serverFnInput(titleInWire))(noteWire)(clientAddNote)({
        title: "Created over HTTP POST RPC",
      })
    )();
    expect(okEither instanceof DataEither.Right).toBe(true);
    expect(okEither.value0.title).toBe("Created over HTTP POST RPC");
    expect(okEither.value0.id).toBe(3);

    // POST-only FormData RPC (addNoteForm)
    const clientFormNote = await createRpcTestClient(
      serverHandler,
      rpcHandlers.addNoteForm_createServerFn_handler,
      "POST"
    );
    const badFd = new FormData();
    badFd.append("title", "  ");
    const badFormRes = await ControlPromise.fromAff(
      ServerFnMod.callServerFn(ServerFnMod.serverFnInputFormData)(noteWire)(clientFormNote)(badFd)
    )();
    expect(badFormRes instanceof DataEither.Left).toBe(true);
    expect(badFormRes.value0 instanceof ServerFnMod.ValidationError).toBe(true);

    const goodFd = new FormData();
    goodFd.append("title", "Created via FormData POST");
    const goodFormRes = await ControlPromise.fromAff(
      ServerFnMod.callServerFn(ServerFnMod.serverFnInputFormData)(noteWire)(clientFormNote)(goodFd)
    )();
    expect(goodFormRes instanceof DataEither.Right).toBe(true);
    expect(goodFormRes.value0.title).toBe("Created via FormData POST");
    expect(goodFormRes.value0.id).toBe(4);
  });

  it("returns only the presence of the server setting over RPC", async () => {
    const original = process.env.PS_DEMO_SERVER_SECRET;
    const clientEnvFn = await createRpcTestClient(
      serverHandler,
      rpcHandlers.readServerEnvDemo_createServerFn_handler,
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
    const clientGetPost = await createRpcTestClient(serverHandler, rpcHandlers.getPostById_createServerFn_handler, "GET");
    const postIdInWire = record({ postId: Serializable.wireString });
    const maybePostWire = Serializable.wireMaybe(
      record({ id: Serializable.wireString, title: Serializable.wireString, body: Serializable.wireString })
    );

    const foundEither = await ControlPromise.fromAff(
      ServerFnMod.callServerFn(ServerFnMod.serverFnInput(postIdInWire))(maybePostWire)(clientGetPost)({ postId: "1" })
    )();
    expect(foundEither instanceof DataEither.Right).toBe(true);
    expect(foundEither.value0 instanceof DataMaybe.Just).toBe(true);
    expect(foundEither.value0.value0.title).toBe("Type-Safe Full-Stack PureScript");

    const missingEither = await ControlPromise.fromAff(
      ServerFnMod.callServerFn(ServerFnMod.serverFnInput(postIdInWire))(maybePostWire)(clientGetPost)({ postId: "999" })
    )();
    expect(missingEither instanceof DataEither.Right).toBe(true);
    expect(missingEither.value0 instanceof DataMaybe.Nothing).toBe(true);
  });
});

const get = async (url, headers) => {
  const res = await serverHandler.fetch(new Request(`http://localhost:3000${url}`, { headers }));
  return { status: res.status, location: res.headers.get("location"), html: await res.text() };
};
const hrefs = (html) => [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]);
const lang = (html) => html.match(/<html[^>]* lang="([^"]*)"/)?.[1];

describe("one set of route files in several languages", () => {
  it("renders the same route file in each language, with html lang, head, loader data, and alternate links", async () => {
    const english = await get("/posts/1");
    const french = await get("/fr/posts/1");
    expect([english.status, french.status]).toEqual([200, 200]);
    expect([lang(english.html), lang(french.html)]).toEqual(["en", "fr"]);
    expect(french.html).toContain("<title>Type-Safe Full-Stack PureScript — Article #1</title>");
    expect(french.html).toContain("Résumé diffusé pour 1");
    for (const { html } of [english, french]) {
      expect([...html.matchAll(/<link rel="alternate" hrefLang="([^"]*)" href="([^"]*)"/g)].map((m) => m.slice(1))).toEqual([
        ["en", "https://example.com/posts/1"],
        ["fr", "https://example.com/fr/posts/1"],
        ["x-default", "https://example.com/posts/1"],
      ]);
    }
  });

  it("keeps links in the current language and links to the same page in the other one", async () => {
    const { html } = await get("/fr?filter=Zero");
    expect(hrefs(html)).toEqual(expect.arrayContaining(["/fr", "/fr?filter=SSR", "/fr/about", "/fr/posts/1", "/?filter=Zero"]));
    expect(hrefs((await get("/posts/1")).html)).toEqual(expect.arrayContaining(["/", "/about", "/posts/2", "/fr/posts/1"]));
  });

  it("keeps redirects in the current language", async () => {
    expect(await get("/fr/dashboard")).toMatchObject({ status: 307, location: "/fr/about" });
    expect(await get("/dashboard")).toMatchObject({ status: 307, location: "/about" });
    expect(await get("/fr/")).toMatchObject({ status: 307, location: "/fr" });
  });

  it("answers 404 for a prefix that is not a language, and for the prefix of the default language", async () => {
    for (const url of ["/xx/posts/1", "/xx", "/en/posts/1", "/FR/posts/1", "/fr/fr/posts/1", "/frposts/1"]) {
      expect((await get(url)).status, url).toBe(404);
    }
    const unknown = await get("/xx/posts/1");
    expect(lang(unknown.html)).toBe("en");
    expect(unknown.html).toContain("404 — Not Found");

    const french = await get("/fr/posts/999");
    expect(french.status).toBe(404);
    expect(lang(french.html)).toBe("fr");
    expect(french.html).toContain("404 — Page introuvable");
    expect(french.html).not.toContain('rel="alternate"');
  });

  it("does not localize API routes and server function addresses", async () => {
    expect((await get("/api/health")).status).toBe(200);
    expect((await get("/fr/api/health")).status).toBe(404);
    expect((await get(`/fr${rpcHandlers.getNotes_createServerFn_handler.url}`)).status).toBe(404);
  });

  it("keeps concurrent requests in their own language", async () => {
    const urls = Array.from({ length: 20 }, (_, i) => (i % 2 ? "/fr/posts/1" : "/posts/1"));
    const pages = await Promise.all(urls.map((url) => get(url)));
    expect(pages.map(({ html }) => lang(html))).toEqual(urls.map((url) => (url.startsWith("/fr") ? "fr" : "en")));
  });

  it("hydrates a localized page without a mismatch, then navigates in the same language", async () => {
    const clientDir = path.join(appRoot, "dist/client");
    const { html } = await get("/fr/posts/1");
    const problems = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on("jsdomError", (error) => problems.push(error.message));
    // Runs the inline hydration scripts. The entry module is imported below.
    const dom = new JSDOM(html, {
      url: "http://localhost:3000/fr/posts/1",
      runScripts: "dangerously",
      pretendToBeVisual: true,
      virtualConsole,
      beforeParse: (w) => { w.scrollTo = () => {}; },
    });
    const { window } = dom;
    const serverBody = window.document.querySelector("main").innerHTML;
    const names = ["window", "self", "document", "location", "history", "navigator", "sessionStorage",
      "HTMLElement", "HTMLIFrameElement", "Element", "Node", "MouseEvent", "$_TSR"];
    for (const name of names) vi.stubGlobal(name, name === "window" || name === "self" ? window : window[name]);
    vi.stubGlobal("scrollTo", window.scrollTo);
    vi.stubGlobal("addEventListener", window.addEventListener.bind(window));
    vi.stubGlobal("requestAnimationFrame", window.requestAnimationFrame.bind(window));
    vi.stubGlobal("reportError", (error) => problems.push(String(error)));
    vi.stubGlobal("fetch", (url, init) => serverHandler.fetch(new Request(new URL(url, window.location.href), {
      ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), "sec-fetch-site": "same-origin" },
    })));
    const consoleError = vi.spyOn(console, "error").mockImplementation((...args) => problems.push(args.join(" ")));
    try {
      const entry = html.match(/import\("([^"]+)"\)|<script[^>]+type="module"[^>]+src="([^"]+)"/);
      await import(path.join(clientDir, entry[1] ?? entry[2]));
      const link = () => [...window.document.querySelectorAll("a")].find((a) => a.textContent === "Lire l'article n° 2");
      await vi.waitFor(() => expect(Object.keys(link()).some((k) => k.startsWith("__reactProps"))).toBe(true));
      expect(window.document.documentElement.lang).toBe("fr");
      expect(window.document.querySelector("main").innerHTML).toBe(serverBody);

      link().dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
      await vi.waitFor(() => expect(window.document.body.textContent).toContain("Résumé diffusé pour 2"));
      expect(window.location.pathname).toBe("/fr/posts/2");
      expect(window.document.title).toContain("Article #2");
      const alternates = [...window.document.querySelectorAll('link[rel="alternate"]')].map((l) => l.href);
      expect(alternates).toContain("https://example.com/fr/posts/2");
      // Start leaves API routes out of the browser's route tree.
      expect(window.__TSR_ROUTER__.buildLocation({ to: "/api/health" }).publicHref).toBe("/api/health");
      expect(problems).toEqual([]);
    } finally {
      consoleError.mockRestore();
      vi.unstubAllGlobals();
      window.close();
    }
  });
});

describe("hooks", () => {
  // A new value on every render would run an effect that depends on it every time.
  it("return the same search, optional params, and localization values across re-renders", async () => {
    const Hooks = await import("../../../output/TanStack.Router.Hooks/index.js");
    const { index, postsPostId } = await import("../../../output/Generated.Routes/index.js");
    const seenSearch = [];
    const seenParams = [];
    const seenLoc = [];
    const component = () => {
      const [renders, setRenders] = useState(1);
      seenSearch.push(Hooks.useOptionalSearchFrom(index)());
      seenParams.push(Hooks.useOptionalParamsFrom(postsPostId)());
      seenLoc.push(Hooks.useLocalization());
      if (renders < 2) setRenders(2);
      return null;
    };
    const root = createRootRoute();
    const routeTree = root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/posts/$postId", component }),
    ]);
    const router = createRouter({ routeTree, isServer: true, history: createMemoryHistory({ initialEntries: ["/posts/7"] }) });
    await router.load();
    renderToString(createElement(RouterProvider, { router }));
    expect(seenSearch).toHaveLength(2);
    expect(seenSearch[1]).toBe(seenSearch[0]);
    expect(seenParams[1]).toBe(seenParams[0]);
    expect(seenParams[0]).toBeInstanceOf(DataMaybe.Just);
    expect(seenParams[0].value0.postId).toBe("7");
    expect(seenLoc[1]).toBe(seenLoc[0]);
  });

  it("encodes Link _aria, _data, activeProps, and functional updateSearch, and parses recordSearchCodec", async () => {
    const Components = await import("../../../output/TanStack.Router.Components/index.js");
    const Search = await import("../../../output/TanStack.Router.Search/index.js");
    const Hooks = await import("../../../output/TanStack.Router.Hooks/index.js");
    const { index, about } = await import("../../../output/Generated.Routes/index.js");

    // Link props transformation (_aria, _data, activeProps, updateSearch) via public linkWith
    const linkEl = Components.linkWith()()()(index)({})({
      _aria: { label: "Next page" },
      _data: { testid: "next-btn" },
      activeProps: { className: "active", _aria: { current: "page" } },
      activeOptions: { exact: true },
      updateSearch: (prev) => ({ filter: new DataMaybe.Just((prev.filter instanceof DataMaybe.Just ? prev.filter.value0 : "all") + "-next") }),
    })([]);
    expect(linkEl.props["aria-label"]).toBe("Next page");
    expect(linkEl.props["data-testid"]).toBe("next-btn");
    expect(linkEl.props.activeProps["aria-current"]).toBe("page");
    expect(linkEl.props.activeOptions).toEqual({ exact: true });
    expect(typeof linkEl.props.search).toBe("function");
    expect(linkEl.props.search({ filter: "SSR" })).toEqual({ filter: "SSR-next" });

    // Search parameter parsers & serializers
    expect(Search.intParam.parse("42").value0).toBe(42);
    expect(Search.intParam.parse(" 42 ").value0).toBe(42);
    expect(Search.intParam.parse(7).value0).toBe(7);
    expect(Search.intParam.parse("nope")).toBeInstanceOf(DataMaybe.Nothing);
    expect(Search.numberParam.parse("3.5").value0).toBe(3.5);
    expect(Search.numberParam.parse("12px")).toBeInstanceOf(DataMaybe.Nothing);
    expect(Search.numberParam.parse("Infinity")).toBeInstanceOf(DataMaybe.Nothing);
    expect(Search.numberParam.serialize(Number.NaN)).toBeInstanceOf(DataMaybe.Nothing);
    expect(Search.numberParam.serialize(Number.POSITIVE_INFINITY)).toBeInstanceOf(DataMaybe.Nothing);
    expect(Search.numberParam.serialize(3.5)).toEqual(new DataMaybe.Just(3.5));
    expect(Search.optionalParam(Search.trimmedStringParam).serialize(new DataMaybe.Just("   "))).toBeInstanceOf(DataMaybe.Nothing);
    expect(Search.trimmedStringParam.parse(1999)).toEqual(new DataMaybe.Just("1999"));
    expect(Search.trimmedStringParam.parse(true)).toEqual(new DataMaybe.Just("true"));
    expect(Search.trimmedStringParam.parse(NaN)).toBeInstanceOf(DataMaybe.Nothing);
    expect(Search.trimmedStringParam.parse({})).toBeInstanceOf(DataMaybe.Nothing);
    expect(Search.stringParam.parse(2001)).toEqual(new DataMaybe.Just("2001"));
    expect(Search.booleanParam.parse("true").value0).toBe(true);
    expect(Search.booleanParam.parse("false").value0).toBe(false);
    expect(Search.stringArrayParam.parse("one").value0).toEqual(["one"]);
    expect(Search.stringArrayParam.parse(1999).value0).toEqual(["1999"]);
    expect(Search.stringArrayParam.parse(["a", "b"]).value0).toEqual(["a", "b"]);
    expect(Search.stringArrayParam.parse([1999, "jazz"]).value0).toEqual(["1999", "jazz"]);
    expect(Search.stringArrayParam.parse([{}])).toBeInstanceOf(DataMaybe.Nothing);

    // useRouterState, useServerFn referential stability, and matchRouteAny
    const { postsPostId } = await import("../../../output/Generated.Routes/index.js");
    const snaps = [];
    const fnRefs = [];
    let matchedHome;
    let matchedAbout;
    let matchedPostAny;
    const dummyFn = async () => "ok";
    const Probe = () => {
      const [renders, setRenders] = useState(1);
      snaps.push(Hooks.useRouterState());
      fnRefs.push(ServerFnMod.useServerFn(noInput)(Serializable.wireString)(dummyFn)());
      const matcher = Hooks.useMatchRoute();
      matchedHome = Hooks.matchRoute(matcher)(index)({});
      matchedAbout = Hooks.matchRoute(matcher)(about)({});
      matchedPostAny = Hooks.matchRouteAny(matcher)(postsPostId);
      if (renders < 2) setRenders(2);
      return null;
    };
    const root = createRootRoute();
    const routeTree = root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/", component: Probe }),
      createRoute({ getParentRoute: () => root, path: "/about" }),
      createRoute({ getParentRoute: () => root, path: "/posts/$postId", component: Probe }),
    ]);
    const router = createRouter({ routeTree, isServer: true, history: createMemoryHistory({ initialEntries: ["/"] }) });
    await router.load();
    renderToString(createElement(RouterProvider, { router }));
    expect(snaps).toHaveLength(2);
    expect(snaps[1]).toBe(snaps[0]);
    expect(fnRefs[1]).toBe(fnRefs[0]);
    expect(snaps[0].status).toBe(Hooks.RouterIdle.value);
    expect(snaps[0].isLoading).toBe(false);
    expect(snaps[0].location.pathname).toBe("/");
    expect(matchedHome).toBeInstanceOf(DataMaybe.Just);
    expect(matchedAbout).toBeInstanceOf(DataMaybe.Nothing);
    expect(matchedPostAny).toBeInstanceOf(DataMaybe.Nothing);

    const postRouter = createRouter({ routeTree, isServer: true, history: createMemoryHistory({ initialEntries: ["/posts/42"] }) });
    await postRouter.load();
    renderToString(createElement(RouterProvider, { router: postRouter }));
    expect(matchedPostAny).toBeInstanceOf(DataMaybe.Just);
    expect(matchedPostAny.value0.postId).toBe("42");
  });

  it("keeps useBlocker history.block subscription stable across component re-renders", async () => {
    const Hooks = await import("../../../output/TanStack.Router.Hooks/index.js");
    const { createRoot } = await import("react-dom/client");
    const { act } = await import("react");
    const { RouterContextProvider } = await import("@tanstack/react-router");
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: "http://localhost/" });
    let reactRoot;
    try {
      vi.stubGlobal("window", dom.window);
      vi.stubGlobal("self", dom.window);
      vi.stubGlobal("document", dom.window.document);
      vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      let blockRegs = 0;
      let setCount;
      const Probe = () => {
        const [c, sc] = useState(0);
        setCount = sc;
        Hooks.useBlocker({ shouldBlock: () => () => c > 0, enableBeforeUnload: true, disabled: false })();
        return createElement("div", null, String(c));
      };
      const root = createRootRoute();
      const routeTree = root.addChildren([createRoute({ getParentRoute: () => root, path: "/" })]);
      const history = createMemoryHistory({ initialEntries: ["/"] });
      const origBlock = history.block.bind(history);
      history.block = (...args) => {
        blockRegs++;
        return origBlock(...args);
      };
      const router = createRouter({ routeTree, history, isServer: false });
      reactRoot = createRoot(dom.window.document.getElementById("root"));
      await act(async () => {
        reactRoot.render(createElement(RouterContextProvider, { router }, createElement(Probe)));
      });
      expect(blockRegs).toBe(1);
      await act(async () => { setCount(1); });
      await act(async () => { setCount(2); });
      await act(async () => { setCount(3); });
      expect(blockRegs).toBe(1);
    } finally {
      if (reactRoot) {
        await act(async () => {
          reactRoot.unmount();
        });
      }
      vi.unstubAllGlobals();
      dom.window.close();
    }
  });
});

describe("locale rewrite", () => {
  async function localizedRouter({ prefixed = ["fr", "pt-BR"], href, basepath, routePaths = [] }) {
    const Locale = await import("../../../output/TanStack.Router.Locale/index.js");
    const locales = Locale.defineLocales({ code: (code) => code, default: "en", prefixed });
    const root = createRootRoute();
    const routeTree = root.addChildren(
      ["/", "/about"].map((routePath) => createRoute({ getParentRoute: () => root, path: routePath }))
    );
    const router = createRouter({ routeTree, basepath, history: createMemoryHistory({ initialEntries: [href] }) });
    Locale.installLocales(Locale.localeRouting(locales))(router, routePaths);
    const localization = Locale.localizationFromRaw({ location: router.latestLocation, context: router.options.context });
    return { router, Locale, locales, localization };
  }

  it("puts the language after the base path", async () => {
    const { router, Locale, locales, localization } = await localizedRouter({ href: "/app/fr/about?a=1", basepath: "/app" });
    expect(router.latestLocation.pathname).toBe("/about");
    expect(router.buildLocation({ to: "/" }).publicHref).toBe("/app/fr");
    expect(Locale.localeOf(locales)(localization)).toBe("fr");
    expect(Locale.localizedHref(locales)("en")(localization)).toBe("/app/about?a=1");
    expect(Locale.localizedHref(locales)("pt-BR")(localization)).toBe("/app/pt-BR/about?a=1");
  });

  it("prefixes a page that is more specific than an API route, and not the API route", async () => {
    const { router } = await localizedRouter({
      href: "/fr/about",
      routePaths: [["/api/docs", false], ["/api/$", true]],
    });
    expect(router.buildLocation({ to: "/api/docs" }).publicHref).toBe("/fr/api/docs");
    expect(router.buildLocation({ to: "/api/files/a" }).publicHref).toBe("/api/files/a");
  });

  it("redirects to another language with a new document", async () => {
    const Route = await import("../../../output/TanStack.Router.Route/index.js");
    const { locales, localization } = await localizedRouter({ href: "/fr/about" });
    const target = Route.redirectToLocale(locales)("en")(localization).value0;
    expect(target.options).toMatchObject({ href: "/about", reloadDocument: true });
  });

  it("rejects repeated and malformed codes and prevents protocol-relative open redirects", async () => {
    await expect(localizedRouter({ href: "/", prefixed: ["en"] })).rejects.toThrow(/must be unique/);
    await expect(localizedRouter({ href: "/", prefixed: ["fr/ca"] })).rejects.toThrow(/Invalid locale code/);

    const Locale = await import("../../../output/TanStack.Router.Locale/index.js");
    const locales = Locale.defineLocales({ code: (c) => c, default: "en", prefixed: ["fr"] });
    const evilLoc = Locale.localizationFromRaw({ location: { pathname: "//evil.com", searchStr: "" }, context: {} });
    expect(Locale.localizedHref(locales)("en")(evilLoc)).toBe("/evil.com");
    expect(Locale.localizedHref(locales)("fr")(evilLoc)).toBe("/fr/evil.com");

    const pctLoc = Locale.localizationFromRaw({ location: { pathname: "/posts/100%", searchStr: "" }, context: {} });
    expect(Locale.localizedHref(locales)("en")(pctLoc)).toBe("/posts/100%25");

    const altLinks = Locale.alternateLinks(locales)({ origin: "https://example.com/" })(pctLoc);
    expect(altLinks[0].href).toBe("https://example.com/posts/100%25");
  });

  it("handles multi-param search/category filters with locale prefixes across useSearch, navigateWith, linkWith, and localizedHref", async () => {
    const Locale = await import("../../../output/TanStack.Router.Locale/index.js");
    const Search = await import("../../../output/TanStack.Router.Search/index.js");
    const Route = await import("../../../output/TanStack.Router.Route/index.js");
    const Hooks = await import("../../../output/TanStack.Router.Hooks/index.js");
    const Components = await import("../../../output/TanStack.Router.Components/index.js");

    const codec = Search.recordSearchCodec()(
      Search.searchRecordConsFieldCode({ reflectSymbol: () => "q" })()(
        Search.searchRecordConsFieldCode({ reflectSymbol: () => "category" })()(Search.searchRecordNilRow)
      )
    )({
      q: Search.optionalParam(Search.trimmedStringParam),
      category: Search.optionalParam(Search.trimmedStringParam),
    });

    const handle = Route.unsafeRouteHandleWithSearch("/")("/")(codec);
    const locales = Locale.defineLocales({ code: (c) => c, default: "ka", prefixed: ["en"] });
    const root = createRootRoute();
    const indexRoute = createRoute({
      getParentRoute: () => root,
      path: "/",
      validateSearch: (raw) => codec.serialize(codec.parse(raw)),
    });
    const routeTree = root.addChildren([indexRoute]);
    const router = createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: ["/en?q=bjork&category=electronic"] }),
    });
    Locale.installLocales(Locale.localeRouting(locales))(router, []);
    await router.load();

    // Initial parsed search and localization
    expect(router.latestLocation.pathname).toBe("/");
    expect(router.latestLocation.search).toEqual({ q: "bjork", category: "electronic" });
    const loc1 = Locale.localizationFromRaw({ location: router.latestLocation, context: router.options.context });
    expect(Locale.localeOf(locales)(loc1)).toBe("en");
    expect(Locale.localizedHref(locales)("ka")(loc1)).toBe("/?q=bjork&category=electronic");
    expect(Locale.localizedHref(locales)("en")(loc1)).toBe("/en?q=bjork&category=electronic");

    // linkWith with explicit search & updateSearch builds locale-prefixed URLs
    const linkEl = Components.linkWith()()()(handle)({})({
      updateSearch: (prev) => ({ ...prev, category: new DataMaybe.Just("jazz") }),
    })([]);
    expect(linkEl.props.search(router.latestLocation.search)).toEqual({ q: "bjork", category: "jazz" });
    expect(
      router.buildLocation({ to: linkEl.props.to, search: linkEl.props.search(router.latestLocation.search) }).publicHref
    ).toBe("/en?q=bjork&category=jazz");

    // navigateWith preserves /en prefix and updates query params (including numeric album title "1999")
    let builtLoc;
    await ControlPromise.fromAff(
      Hooks.navigateWith()()()(async (opts) => {
        builtLoc = router.buildLocation(opts);
        router.history.push(builtLoc.publicHref);
        await router.load();
      })(handle)({})({
        updateSearch: (prev) => ({ ...prev, q: new DataMaybe.Just("1999") }),
      })
    )();
    expect(builtLoc.publicHref).toBe("/en?q=%221999%22&category=electronic");
    expect(router.history.location.pathname).toBe("/en");
    expect(router.latestLocation.search).toEqual({ q: "1999", category: "electronic" });
    const locAfterNav = Locale.localizationFromRaw({
      location: router.latestLocation,
      context: router.options.context,
    });
    expect(Locale.localizedHref(locales)("ka")(locAfterNav)).toBe("/?q=%221999%22&category=electronic");

    // Direct SSR request to a localized unquoted numeric query param `/fr?filter=1999`
    // canonicalizes under `/fr` and renders with `Filter active: 1999`
    const frNumRedirect = await get("/fr?filter=1999");
    expect(frNumRedirect).toMatchObject({ status: 307, location: "/fr?filter=%221999%22" });
    const frNumPage = await get(frNumRedirect.location);
    expect(frNumPage.status).toBe(200);
    expect(lang(frNumPage.html)).toBe("fr");
    expect(frNumPage.html).toContain("Filter active: 1999");

    // Direct load of `/en?q=%221999%22&category=electronic` validates as String "1999"
    const canonicalRouter = createRouter({
      routeTree,
      isServer: true,
      history: createMemoryHistory({ initialEntries: ["/en?q=%221999%22&category=electronic"] }),
    });
    Locale.installLocales(Locale.localeRouting(locales))(canonicalRouter, []);
    await canonicalRouter.load();
    const matchedSearch = canonicalRouter.state.matches.at(-1).search;
    expect(matchedSearch).toEqual({ q: "1999", category: "electronic" });
    expect(codec.parse(matchedSearch)).toEqual({
      q: new DataMaybe.Just("1999"),
      category: new DataMaybe.Just("electronic"),
    });
    const loc2 = Locale.localizationFromRaw({
      location: canonicalRouter.latestLocation,
      context: canonicalRouter.options.context,
    });
    expect(Locale.localizedHref(locales)("ka")(loc2)).toBe("/?q=%221999%22&category=electronic");
  });
});
describe("FFI contracts", () => {
  const run = (action) => ControlPromise.fromAff(action)();

  it("validates all public headers before writing any, including the 404 path", async () => {
    const Server = await import("../../../output/TanStack.Start.Server/index.js");
    const Aff = await import("../../../output/Effect.Aff/index.js");
    const { createServerEntry } = await import("@tanstack/react-start/server");
    const { notFound } = await import("@tanstack/react-router");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const missing of [false, true]) {
        for (const bad of [new DataTuple.Tuple("Bad Header", "v"), new DataTuple.Tuple("X-Tag", "a\nb")]) {
          const headers = [new DataTuple.Tuple("Cache-Control", "public, s-maxage=60"), bad];
          const res = await createServerEntry({
            fetch: async () => {
              const action = missing
                ? Aff.monadEffectAff.liftEffect(() => { throw notFound(); })
                : Aff.applicativeAff.pure("ok");
              await Server.runPublicServerMToWirePromise(Serializable.wireString)(
                () => missing ? [] : headers
              )(missing ? headers : [])(action)();
              return new Response("ok");
            },
          }).fetch(new Request("http://localhost/_serverFn/test", { headers: { "x-tsr-serverfn": "true" } }));
          expect(res.status).toBe(500);
          expect(res.headers.has("cache-control")).toBe(false);
        }
      }
    } finally {
      spy.mockRestore();
    }
  });

  it("releases pending readers on fiber cancellation and callback failure", async () => {
    const Aff = await import("../../../output/Effect.Aff/index.js");
    for (const text of [false, true]) {
      const cancel = vi.fn();
      const onChunk = vi.fn(() => () => {});
      const stream = new ReadableStream({ cancel });
      const fiber = Aff.launchAff(text ? Serializable.readByteStreamText(stream)
        : Serializable.readByteStreamChunks(stream)(onChunk))();
      expect(stream.locked).toBe(true);
      await run(Aff.killFiber(new Error("stop"))(fiber));
      expect(stream.locked).toBe(false);
      expect(cancel).toHaveBeenCalledOnce();
      expect(onChunk).not.toHaveBeenCalled();
    }
    const cancel = vi.fn();
    const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1])); }, cancel });
    await expect(run(Serializable.readByteStreamChunks(stream)(() => () => { throw new Error("callback"); })))
      .rejects.toThrow("callback");
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
    const utf = new ReadableStream({ start(c) {
      c.enqueue(new Uint8Array([0xc3]));
      c.enqueue(new Uint8Array([0xa9]));
      c.close();
    } });
    expect(await run(Serializable.readByteStreamText(utf))).toBe("é");
    expect(utf.locked).toBe(false);
  });

  it("distinguishes missing tagged payloads from Unit, including JSON round trips", async () => {
    const maybe = Serializable.wireMaybe(Serializable.wireUnit).wire;
    const eitherDict = Serializable.wireEither(Serializable.wireUnit)(Serializable.wireMaybe(Serializable.wireString));
    const either = eitherDict.wire;
    for (const tag of ["L", "R"]) {
      expect(either.safeFromWire({ __ps: tag })).toBeInstanceOf(DataEither.Left);
      expect(either.safeFromWire({ __ps: tag, v: undefined })).toBeInstanceOf(DataEither.Right);
    }
    const nested = record({ items: Serializable.wireArray(eitherDict) });
    expect(nested.wire.safeFromWire({ items: [{ __ps: "L", v: null }, { __ps: "R" }] }).value0)
      .toContain(".items: [1]: Right: missing");
    for (const [codec, val] of [[maybe, new DataMaybe.Just(undefined)], [either, new DataEither.Left(undefined)]]) {
      const encoded = codec.toWire(val);
      for (const raw of [encoded, JSON.parse(JSON.stringify(encoded)), fromJSON(await toJSONAsync(encoded))]) {
        expect(codec.safeFromWire(raw)).toEqual(new DataEither.Right(val));
        expect(codec.fromWire(raw)).toEqual(val);
      }
    }
  });

  it("defers stream cancellation to response creation and rejects unsupported JSON", async () => {
    const H = await import("../../../output/TanStack.Start.Http/index.js");
    const cancel = vi.fn();
    const create = H.toWebResponse(H.streamResponse(H.StatusNoContent.value)("text/plain")(new ReadableStream({ cancel })));
    expect(cancel).not.toHaveBeenCalled();
    expect(create().body).toBeNull();
    expect(cancel).toHaveBeenCalledOnce();
    expect(H.tryJsonRawResponse(H.StatusOK.value)({ ok: true })).toEqual(
      new DataEither.Right(H.jsonRawResponse(H.StatusOK.value)({ ok: true }))
    );
    const cyclic = {};
    cyclic.self = cyclic;
    for (const value of [undefined, 1n, cyclic]) {
      expect(H.tryJsonRawResponse(H.StatusOK.value)(value)).toBeInstanceOf(DataEither.Left);
      expect(() => H.jsonRawResponse(H.StatusOK.value)(value)).toThrow();
    }
  });

  it("uses the same cookie rules for API requests and Start helpers", async () => {
    const H = await import("../../../output/TanStack.Start.Http/index.js");
    const Server = await import("../../../output/TanStack.Start.Server/index.js");
    const Testing = await import("../../../output/TanStack.Start.Testing/index.js");
    const req = Testing.mkTestRequest({ ...Testing.defaultTestRequest, headers: {
      cookie: 'a="quoted=val"; a=second; b=%22encoded%22; bad=%E0%A4%A; __proto__=ok',
    } });
    const scoped = (action) => run(Testing.runTestServerMWithRequest(req)(action));
    expect(await scoped(Server.getCookies)).toEqual(H.apiRequestCookies(req));
    for (const [key, value] of [["a", "quoted=val"], ["b", '"encoded"'], ["bad", "%E0%A4%A"], ["__proto__", "ok"]]) {
      expect(await scoped(Server.getCookie(key))).toEqual(new DataMaybe.Just(value));
      expect(H.apiRequestCookie(key)(req)).toEqual(new DataMaybe.Just(value));
    }
    for (const extra of [
      { path: "/bad;path" }, { domain: new DataMaybe.Just("bad domain") },
      { expires: new DataMaybe.Just(new Date("invalid")) },
    ]) {
      const options = { ...H.defaultSecureCookieOptions, ...extra };
      expect(H.tryWithCookieOptions("sid")("v")(options)(H.emptyResponse(H.StatusOK.value)))
        .toBeInstanceOf(DataEither.Left);
      await expect(scoped(Server.setCookieWithOptions("sid")("v")(options))).rejects.toThrow();
    }
    await expect(scoped(Server.setCookie("bad(name)/@")("v"))).rejects.toThrow(/Invalid cookie name/);
    await expect(scoped(Server.deleteCookie("bad(name)/@"))).rejects.toThrow(/Invalid cookie name/);
  });
});
