import { describe, it, expect, beforeAll } from "vitest";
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
});

function makeHttpRpcClient(rpcPath, method) {
  return async (opts) => {
    const payload = await toJSONAsync({ data: opts.data });
    const headers = {
      accept: "application/json",
      origin: "http://localhost:3000",
      "sec-fetch-site": "same-origin",
    };
    let req;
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

describe("Wire codec (lossless ADTs + O(1) identity fast path)", () => {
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
    });
    const arrDict = Serializable.wireArray(plainRecDict);
    const items = [{ id: 1, title: "Fast" }];
    // Reference equality proves zero allocation / zero copy!
    expect(arrDict.toWire(items)).toBe(items);
    expect(arrDict.fromWire(items)).toBe(items);
  });

  it("round-trips nested Maybe (Maybe Int), Either, and Tuple through JSON without breaking instanceof", () => {
    const mmDict = Serializable.wireMaybe(Serializable.wireMaybe(Serializable.wireInt));

    const cases = [
      DataMaybe.Nothing.value,
      new DataMaybe.Just(DataMaybe.Nothing.value),
      new DataMaybe.Just(new DataMaybe.Just(42)),
    ];

    for (const c of cases) {
      const wireJson = JSON.parse(JSON.stringify(mmDict.toWire(c)));
      const decoded = mmDict.fromWire(wireJson);
      if (c instanceof DataMaybe.Nothing) {
        expect(decoded instanceof DataMaybe.Nothing).toBe(true);
      } else {
        expect(decoded instanceof DataMaybe.Just).toBe(true);
        if (c.value0 instanceof DataMaybe.Nothing) {
          expect(decoded.value0 instanceof DataMaybe.Nothing).toBe(true);
        } else {
          expect(decoded.value0 instanceof DataMaybe.Just).toBe(true);
          expect(decoded.value0.value0).toBe(42);
        }
      }
    }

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

describe("purescript-react-tanstack-start E2E (production build)", () => {
  it("contains ZERO .js/.ts/.jsx/.tsx files inside examples/basic-app/src (100% PureScript)", () => {
    const srcFiles = fs.globSync(path.join(appRoot, "src/**/*.{js,ts,jsx,tsx,mjs,cjs}"));
    expect(srcFiles).toEqual([]);
  });

  it("strips all server-only secrets, Node built-ins, and TanStack.Start.Server from the client bundle", () => {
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

  it("SSR renders / with chained middleware (composeMiddleware), response header, and Maybe Note ADT", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("x-purescript-start")).toBe("1");
    expect(html).toContain("<h1>PureScript + TanStack Start</h1>");
    expect(html).toContain("Middleware tag: ps-mw-ok | Audit: audit:ps-mw-ok");
    expect(html).toContain("Featured: PureScript + TanStack Start SSR works!");
    expect(html).toContain("Zero server code leaked to client bundle");
  });

  it("filters / using convention-based total IndexSearch and never crashes on bad query params", async () => {
    const filteredRes = await serverHandler.fetch(
      new Request("http://localhost:3000/?filter=Zero")
    );
    const filteredHtml = await filteredRes.text();
    expect(filteredRes.status).toBe(200);
    expect(filteredHtml).toContain("Filter active: Zero");
    expect(filteredHtml).toContain("Zero server code leaked to client bundle");
    expect(filteredHtml).not.toContain("<li>PureScript + TanStack Start SSR works!</li>");

    // Malformed / unexpected search params must never crash the route
    const badRes = await serverHandler.fetch(
      new Request("http://localhost:3000/?filter=123&unknown[]=broken")
    );
    expect(badRes.status).toBe(200);
  });

  it("SSR renders static /about route with custom head title", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/about"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("<title>About — PureScript + TanStack Start</title>");
    expect(html).toContain("About PureScript + TanStack Start");
  });

  it("SSR renders dynamic /posts/$postId route with Either ADT loader payload", async () => {
    const res = await serverHandler.fetch(new Request("http://localhost:3000/posts/1"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("Type-Safe Full-Stack PureScript");
    expect(html).toContain("Route param postId: 1");
    expect(html).toContain("Verified: post-1");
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
    expect(body).toEqual({ ok: true, framework: "purescript-react-tanstack-start" });
  });

  it("executes real client-to-server HTTP POST RPC for addNote (CSRF guard, validation error, persistence)", async () => {
    const rpcUrl = `http://localhost:3000${rpcHandlers.addNote_createServerFn_handler.url}`;

    // 0. Cross-origin / missing CSRF headers rejected by TanStack Start CSRF protection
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
    });
    const titleInWire = Serializable.wireRecord()({
      wireRowListEncoders: () => [{ key: "title", fn: Serializable.wireString.toWire }],
      wireRowListDecoders: () => [{ key: "title", fn: Serializable.wireString.fromWire }],
    });

    const ControlPromise = await import(path.join(repoRoot, "output/Control.Promise/index.js"));

    // 1. Invalid input rejected by PureScript InputValidator -> Left (ValidationError "Title cannot be empty")
    const badEither = await ControlPromise.fromAff(
      ServerFnMod.callServerFnWith(titleInWire)(noteWire)(clientAddNote)({ title: "   " })
    )();
    expect(badEither instanceof DataEither.Left).toBe(true);
    expect(badEither.value0 instanceof ServerFnMod.ValidationError).toBe(true);
    expect(badEither.value0.value0).toBe("Title cannot be empty");

    // 2. Valid input succeeds -> Right { id, title }
    const okEither = await ControlPromise.fromAff(
      ServerFnMod.callServerFnWith(titleInWire)(noteWire)(clientAddNote)({
        title: "Created over HTTP POST RPC",
      })
    )();
    expect(okEither instanceof DataEither.Right).toBe(true);
    expect(okEither.value0.title).toBe("Created over HTTP POST RPC");
    expect(okEither.value0.id).toBe(3);

    // 3. Subsequent SSR GET / includes the newly persisted note
    const afterRes = await serverHandler.fetch(new Request("http://localhost:3000/"));
    const afterHtml = await afterRes.text();
    expect(afterHtml).toContain("Created over HTTP POST RPC");
  });

  it("executes real client-to-server HTTP GET RPC for getPostById round-tripping Maybe Post via Wire", async () => {
    const clientGetPost = makeHttpRpcClient(rpcHandlers.getPostById_createServerFn_handler.url, "GET");

    const postIdInWire = Serializable.wireRecord()({
      wireRowListEncoders: () => [{ key: "postId", fn: Serializable.wireString.toWire }],
      wireRowListDecoders: () => [{ key: "postId", fn: Serializable.wireString.fromWire }],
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
      })
    );

    const ControlPromise = await import(path.join(repoRoot, "output/Control.Promise/index.js"));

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
