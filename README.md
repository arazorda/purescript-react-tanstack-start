# purescript-react-tanstack-start

Full-stack, compile-time-safe **TanStack Start + TanStack Router** for **PureScript** and **React 19** — with **zero JS/TS files in app `src/`**.

## Safety & Performance Guarantees

- **Minification-safe, zero-copy fast-path `Wire` codec (`TanStack.Router.Serializable`):**
  - Primitives, `Array`, `Nullable`, `Object`, `Deferred`, and plain `Record`s use an **O(1) reference-identity fast path** (zero allocation, zero copy).
  - PureScript ADTs (`Maybe`, `Either`, `Tuple`, including nested `Maybe (Maybe a)`) are pattern-matched in PureScript (never inspecting `constructor.name`), remaining 100% safe under Vite/Rolldown minification and `purs-backend-es`.
  - `safeFromWire :: Foreign -> Either String a` provides a total, untrusted-input-safe decoder for `ServerFn` validators; `PlainJson` encodes tag-free standard JSON (`Nothing -> null`) for external REST APIs.
  - Non-serializable types (functions, `Effect`, `Aff`, `Ref`, DOM nodes) have no `Wire` instance and fail at compile time.
- **True lazy route code-splitting (`autoCodeSplitting`):**
  - Pure static routes (`defineStaticRoute` with `defaultStaticLifecycle`) and split routes paired with sibling `*View.purs` (`defineSplitRoute` + `defineRouteView`) move 100% of React UI code into on-demand lazy chunks — zero route UI bytes in the main client entry bundle.
- **Selective SSR narrowing & hydration safety (`TanStack.Router.Route` & `Components`):**
  - `restrictSSR` / `restrictLayoutSSR` enforce TanStack Start's top-down SSR inheritance (`SSRFull -> SSRDataOnly -> SSRClientOnly`) at **compile time** via `CanRestrictSSR` (widening a parent's SSR mode is a compile error).
  - `defineClientOnlyRoute` and `clientOnly` (`<ClientOnly fallback={...}>`) run strictly in `ClientM`, preventing SSR crashes and React hydration mismatches from `window`, `localStorage`, or local timezones.
- **Strict server/client isolation, import protection, and compile-time env safety:**
  - Server-only capabilities (`ServerM`) cannot be executed in client components; `ClientM` cannot be executed inside `ServerM`.
  - `getServerEnv` / `requireServerEnv` are restricted to `ServerM`; `getPublicEnv` requires `Prim.Symbol.Append "VITE_" rest name` so reading non-`VITE_` secrets on the client is a **compile error**.
  - `vite-plugin-purescript-start` rewrites `createServerFn*`, `createFormServerFn*`, `createMiddleware*`, `createServerOnlyFn`, `createClientOnlyFn`, and `createIsomorphicFn` (including PureScript compiler-hoisted dictionary partials) into canonical `@tanstack/react-start` AST chains before `@tanstack/start-plugin-core` runs, **failing loudly** on any aliased/non-rewriteable reference or any `TanStack.Start.Server`, user `Server.*` / `*.Server`, `@tanstack/react-start/server`, or `node:*` module in a client chunk.
- **CSRF-safe `Start.purs`, secure cookies, and short-circuiting row-typed middleware:**
  - Optional `src/Start.purs` auto-generates `.tanstack-purs/start.js` with `CsrfProtection` defaulting to `CsrfServerFunctions` (closing TanStack Start's footgun where adding `src/start.ts` silently disables built-in CSRF protection unless manually re-added).
  - `setCookie` defaults to `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`; `SameSitePolicy` (`SameSiteStrict | SameSiteLax | SameSiteNoneSecure`) makes browser-invalid `SameSite=None` without `Secure` unrepresentable.
  - `FunctionMiddleware` and `RequestMiddleware` compose context rows statically via `Union` + `Nub` and return exhaustive `MiddlewareOutcome` (`Continue NextResult | ShortCircuitRedirect | ShortCircuitNotFound | ShortCircuitResponse`).
- **Crash-free `ServerFn`, POST-only `FormData`, precision `loaderDeps`, and streaming SSR:**
  - Non-`Unit` `ServerFn` inputs require `InputValidator` / `FormValidator`; `createFormServerFn*` is locked to `POST` (`FormData` on `GET` is a compile error).
  - Redirects and `notFound()` from server functions or middleware are never swallowed into `ServerError` or passed as `undefined` to `fromWire` (`RedirectError` / `NotFoundError` + `serverFnToRouteOutcome` + safe `useServerFn*`).
  - `defineRouteWithSearch` requires `loaderDeps :: search -> deps` and passes **only** `deps` to `loader` (preventing cache thrashing and undeclared-search-dep bugs).
  - Pathless layouts (`Layout<Name>.purs` + `Layout<Name>Context.purs`) force `beforeLoad` to return `Record ownCtx` and automatically propagate ancestor context rows & SSR modes into child `RouteHandle`s.
  - Supports React 19 streaming SSR (`Deferred a` + `await`), dynamic `head` & ISR `headers` with `Maybe loaderData`, `errorComponent` with `reset :: Effect Unit`, `AbortSignal` cancellation, and full REST/webhook `defineApiRoute*` with raw body reading and per-route middleware.

## Convention-Based Routing (`src/Routes/**/*.purs`)

| PureScript File | Route / Purpose | Generated Artifact / Handle |
| :--- | :--- | :--- |
| `src/Start.purs` *(optional)* | Global `createStart` options & CSRF-safe middleware | `.tanstack-purs/start.js` |
| `src/Router.purs` *(optional)* | Router options (`defaultPreload`, `notFoundMode`, etc.) | `.tanstack-purs/router.js` |
| `src/styles.css` / `src/app.css` *(optional)* | Global CSS auto-imported via Vite `?url` for zero-FOUC SSR | Injected into `__root.tsx` `head().links` |
| `src/Routes/Root.purs` | Root layout (`__root`) | `.tanstack-purs/routes/__root.tsx` |
| `src/Routes/Index.purs` + `IndexSearch.purs` | `/` with total `SearchCodec` & precision `loaderDeps` | `index :: RouteHandle "/" () SearchIndex.Search () SSRFull` |
| `src/Routes/About.purs` | Pure static `/about` (auto lazy code-split) | `about :: RouteHandle "/about" () Unit () SSRFull` |
| `src/Routes/Posts/ParamPostId.purs` + `ParamPostIdView.purs` | Code-split `/posts/$postId` (`loader` + lazy `*View.purs`) | `postsPostId :: RouteHandle "/posts/$postId" ( postId :: String ) Unit () SSRFull` |
| `src/Routes/LayoutAuthenticated.purs` + `LayoutAuthenticatedContext.purs` | Pathless layout `_authenticated` providing context row | `layoutAuthenticated :: LayoutHandle "/_authenticated" ...` |
| `src/Routes/LayoutAuthenticated/Dashboard.purs` | Protected `/dashboard` inheriting ancestor `Context` | `layoutAuthenticatedDashboard :: RouteHandle "/dashboard" () Unit (CtxLayoutAuthenticated.Context ()) SSRFull` |
| `src/Routes/ClientWidget.purs` | Selective SSR `ssr: false` (`restrictSSR SSRClientOnly`) | `clientWidget :: RouteHandle "/client-widget" () Unit () SSRFull` |
| `src/Routes/Api/Webhook.purs` (`apiRoute`) | REST / webhook route with `RequestMiddleware` & raw body | `apiWebhook :: RouteHandle "/api/webhook" () Unit () SSRFull` |

## Quickstart

```bash
pnpm install
pnpm test          # plugin, compile-time, pedantic Spago, and production tests on both backends
pnpm run dev:example
```

## Route and middleware contracts

- Use the generated handle directly in a parent route definition. To narrow SSR, write `defineLayoutRoute (restrictLayoutSSR SSRClientOnly Routes.layoutPrivate)` or the corresponding `restrictSSR` call on an ordinary route. The generator passes the mode to descendants and rejects ambiguous parent definitions.
- Keep handwritten files separate from generated shims. The plugin identifies files it owns by the generated header and refuses to overwrite a handwritten file.
- Layout and route contexts must have `Wire` instances. The router stores encoded fields for SSR and decodes them for PureScript hooks and callbacks. Give each stage of a middleware or layout chain distinct field names.
- A function middleware that returns a raw HTTP response short-circuits the RPC with `Left (ServerError ...)` including its status. Request middleware can return an HTTP response directly. Redirect and not-found signals retain their distinct outcomes.
- Use `ClientM` through `clientOnly`, `defineClientOnlyRoute`, or `createClientOnlyFn`. The public `runClientM` runner has been removed. A client-only route initializes its component factory when React first renders it in the browser.

### Migrating split routes

`defineSplitRoute` and `defineSplitRouteWithSearch` now return both the compiled route and the API inferred from its loader. Export the two fields from the route module. Import `api` from that module in the view. The old standalone `loadedRouteApi` constructor is private.

```purescript
postRoute = defineSplitRoute Routes.postsPostId
  { loader: loadPost, lifecycle: defaultSplitLifecycle }

route = postRoute.route
api = postRoute.api
```

Run `pnpm run test:types` for the compiler fixtures. The full `pnpm test` command also builds and tests the example with the standard compiler and `purs-backend-es`.
