// Compile against the actual library sources. Keep deliberately invalid
// modules out of the Spago workspace and verify the compiler's diagnostics.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { syncPureScriptRoutes, transformPureScriptStart } from "../packages/vite-plugin-purescript-start/src/index.js";
import { refreshModule, refreshShim } from "../packages/vite-plugin-purescript-start/src/refresh.js";

// Inside `node_modules`, so that compiled modules can import the library's packages.
const tmp = fs.mkdtempSync(path.resolve("node_modules/.purs-start-compile-"));
const out = path.join(tmp, "output");
const src = path.join(tmp, "src");
const sources = execFileSync("spago", ["sources"], { encoding: "utf8" })
  .trim().split(/\r?\n/).filter((s) => !s.startsWith("examples/") && !s.startsWith("packages/route-compiler/"));

// Compile independent modules together, but check diagnostics per file. A failure
// elsewhere in the batch must never satisfy a negative test.
function compileBatch(suite, expected = null) {
  const dir = path.resolve("test/fixtures/compile", suite);
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".purs")).sort();
  assert.ok(files.length, "No fixtures in " + dir);
  if (expected) assert.deepEqual(files, Object.keys(expected).map(name => name + ".purs").sort());
  const result = spawnSync("purs", ["compile", "--json-errors", "--codegen", "js,corefn", "--output", out,
    ...sources, path.join(src, "Generated/Routes.purs"), path.join(dir, "*.purs")],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  const { errors } = JSON.parse(result.stdout);
  assert.equal(result.status, expected ? 1 : 0, result.stderr || JSON.stringify(errors));
  const byFile = Map.groupBy(errors, e => path.resolve(e.filename));
  assert.deepEqual([...byFile.keys()].sort(), expected ? files.map(file => path.join(dir, file)) : []);
  for (const file of files) {
    const name = path.basename(file, ".purs");
    if (expected) {
      const failures = byFile.get(path.join(dir, file));
      assert.ok(failures.some(e => expected[name].test(e.message)), name + ": " + JSON.stringify(failures));
    }
    console.log("✓", name);
  }
}

try {
  const routes = path.join(src, "Routes");
  fs.mkdirSync(path.join(routes, "LayoutPrivate"), { recursive: true });
  fs.writeFileSync(path.join(routes, "LayoutPrivate.purs"),
    "route = defineLayoutRoute (restrictLayoutSSR SSRClientOnly Routes.layoutPrivate) defaultLayoutRoute {}");
  fs.writeFileSync(path.join(routes, "LayoutPrivate/Home.purs"),
    "route = defineRoute Routes.layoutPrivateHome defaultRoute {}");
  fs.writeFileSync(path.join(routes, "Class.purs"), "route = defineRoute Routes.class_ defaultRoute {}");
  fs.writeFileSync(path.join(routes, "Blog.purs"), 'routePattern = "/blog/$Slug"\nroute = defineRoute Routes.blog defaultRoute {}');
  syncPureScriptRoutes({ pursSrcDir: src, pursOutputDir: out, shimRoutesDir: path.join(tmp, "routes") });

  compileBatch("pass");

  // Every server/client primitive, compiled by purs and by purs-backend-es, must reach the
  // forms that TanStack Start can split.
  const esOut = path.join(tmp, "output-es");
  execFileSync("purs-backend-es", ["build", "--corefn-dir", out, "--output-dir", esOut], { stdio: "ignore" });
  for (const dir of [out, esOut]) {
    const hoistedFile = path.join(dir, "Hoisted/index.js");
    const hoistedTransformed = transformPureScriptStart(fs.readFileSync(hoistedFile, "utf8"), hoistedFile);
    assert.equal(hoistedTransformed.code.match(/createServerFn\(\{ method: "GET" \}\)/g)?.length, 6);
    assert.equal(hoistedTransformed.code.match(/runPublicServerMToWirePromise/g)?.length, 2);

    const file = path.join(dir, "Primitives/index.js");
    const { code } = transformPureScriptStart(fs.readFileSync(file, "utf8"), file);
    const count = (re) => code.match(re)?.length ?? 0;
    assert.equal(count(/createServerFn\(\{ method: "GET" \}\)/g), 6);
    assert.equal(count(/createServerFn\(\{ method: "POST" \}\)/g), 4);
    assert.equal(count(/runServerMToWebResponse/g), 2);
    assert.equal(count(/runPublicServerMToWirePromise/g), 2);
    assert.equal(count(/\.validator\(/g), 6);
    assert.equal(count(/\.middleware\(/g), 4);
    assert.equal(count(/createMiddleware\(\{ type: "(function|request)" \}\)/g), 2);
    assert.equal(count(/createServerOnlyFn\(\(a\)/g), 1);
    assert.equal(count(/createClientOnlyFn\(\(a\)/g), 1);
    assert.equal(count(/createIsomorphicFn\(\)\.server\(/g), 1);
    console.log("✓ transformed", path.basename(dir));
  }

  // Fast Refresh finds these by the way `purs` and the route generator write them. If one
  // is missed, an edit silently resets the page or breaks pattern matches.
  const refreshed = refreshModule(fs.readFileSync(path.join(out, "Refreshed/index.js"), "utf8"), "Refreshed").code;
  assert.match(refreshed, /var Light = \$refresh\.keep\("Refreshed\.Light:/);
  assert.match(refreshed, /var Dark = \$refresh\.keep\("Refreshed\.Dark:/);
  assert.match(refreshed, /const React_Basic_Hooks = \$refresh\.track\("Refreshed", \$hooks\)/);
  assert.match(refreshed, /setHooks\("Refreshed", "[^"]*component[^"]*useState[^"]*", \["React\.Basic\.Hooks"\]\)/);
  const shim = refreshShim(fs.readFileSync(path.join(tmp, "routes/_private/home.tsx"), "utf8"), "home.tsx").code;
  assert.match(shim, /createElement\(\$refresh\.own\("home\.tsx:component", __ps(?:Route|View)\.component\)/);
  console.log("✓ refreshed");

  const { wireTheme, wireTree, wireUserId, Tree, Dark } = await import(path.join(out, "OwnTypes/index.js"));
  const { toWire, fromWire, safeFromWire } = await import(path.join(out, "TanStack.Router.Serializable/index.js"));
  const sent = JSON.parse(JSON.stringify(toWire(wireTree)(new Tree(1, [new Tree(2, [])]))));
  assert.deepEqual(fromWire(wireTree)(sent), new Tree(1, [new Tree(2, [])]));
  assert.equal(fromWire(wireTheme)(toWire(wireTheme)(Dark.value)), Dark.value);
  assert.equal(safeFromWire(wireTheme)("blue").value0, "Unknown theme");
  assert.equal(safeFromWire(wireUserId)(7).value0, 7);
  console.log("✓ own types round-trip");
  compileBatch("fail", {
    ForgedValue: /fromWire/,
    CoercedParams: /Could not match|Coercible/,
    CoercedMiddleware: /Could not match|Coercible/,
    CoercedStartContext: /Could not match|Coercible/,
    DefineStartWithDropsReqCtx: /reqId|Union/,
    DefineStartWithCollision: /reqId|Int|String|Union/,
    FormServerFnRejectsInputValidator: /only optional field/,
    LiveFormRejectsPureRead: /FormSnapshot/,
    PublicGetRejectsCookieRead: /PublicServerM|ServerM/,
    PublicGetRejectsSetCookie: /PublicServerM|ServerM/,
    PublicGetRejectsSetResponseHeader: /PublicServerM|ServerM/,
    PublicGetRejectsRequestHeader: /PublicServerM|ServerM/,
    PublicGetRejectsMiddleware: /do not accept/,
    PublicGetCannotBePost: /GET|POST/,
    PublicGetRejectsInvalidCacheHeaders: /Could not match|Function|String/,
    PublicGetRejectsMismatchedDynamicCacheHeaders: /Int|String/,
    CannotForgeMonadServer: /ServerToken|Unit|serverToken_|Could not match/,
    ServerEnvDisallowedInPlainAff: /MonadServer/,
    StartContextCollision: /tag|Nub/,
    FunctionMiddlewareRejectsNextResultStatus: /RequestPhase|FunctionPhase/,
    FunctionMiddlewareRejectsSetNextResultHeader: /RequestPhase|FunctionPhase/,
    BothSearchAndUpdateSearchRedirect: /Pass either/,
    BothSearchAndUpdateSearchLink: /Pass either/,
    BothSearchAndUpdateSearchNav: /Pass either/,
    WidenParent: /CanRestrictSSR/,
    FakeLoader: /routeApi/,
    WrongLoaderType: /Boolean|String/,
    ClientOnServer: /runClientM/,
    StringAsHtml: /TrustedHtml/,
    StringAsHtmlResponse: /TrustedHtml/,
    StringAsScript: /TrustedHtml/,
    StringAsStyle: /TrustedHtml/,
    StringAsScriptOnce: /TrustedHtml/,
    BadScriptAttr: /Boolean|String/,
    BadMetaAttr: /charset|Union/,
    BadLinkAttr: /hreflang|Union/,
    BadLinkActiveOption: /Boolean|String/,
    NoComponent: /Unit/,
    LayoutContext: /user/,
    RootContextMissing: /theme/,
    UnknownOption: /inputValidator/,
    PrivateEnv: /Append/,
    FormGet: /POST/,
    MissingValidator: /Unit/,
    EffectInContext: /Wire/,
    FunctionCollision: /tag|Nub/,
    RequestCollision: /tag|Nub/,
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
