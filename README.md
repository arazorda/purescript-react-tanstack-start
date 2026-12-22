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
| `src/Router.purs` *(optional)* | Router options (`defaultPreload`, `notFoundMode`, `locales`, etc.) | `.tanstack-purs/router.js` |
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

## Several languages from one set of route files

The default language is served at `/` and every other language under its code. `src/Routes/Posts/ParamPostId.purs` answers both `/posts/1` and `/fr/posts/1`. Define the languages once:

```purescript
module I18n where

import TanStack.Router (Locales, defineLocales)

data Locale = English | French

locales :: Locales Locale
locales = defineLocales
  { code: case _ of
      English -> "en"
      French -> "fr"
  , default: English
  , prefixed: [ French ]
  }
```

Then turn them on in `src/Router.purs`:

```purescript
routerOptions = defineRouterOptions
  (defaultRouterOptions { locales = Just (localeRouting locales) })
```

Route files, handles, and params do not change. `link`, `navigateTo`, and `redirectTo` keep the current language.

| Where | How to read the language |
| :--- | :--- |
| Components, `<html lang>` | `locale <- useLocale locales` |
| `beforeLoad`, `loader`, `head`, `headers` | `localeOf locales ctx.localization` |
| Root `head` | `defineLocalizedRootRoute`, whose `head` receives the `Localization` |
| Server functions | Pass `localeCode locales locale` as input. Their address has no language. |

```purescript
-- <link rel="alternate" hreflang> for each language and x-default
head = Just \{ localization } -> pure emptyHeadMeta
  { links = alternateLinks locales { origin: "https://example.com" } localization }

-- The same page in another language
localization <- useLocalization
pure $ R.a { href: localizedHref locales French localization, children: [ R.text "Français" ] }
```

- Use a plain `<a>` to change the language, or `redirectToLocale` in `beforeLoad` and `loader`. Both load a new document, so data loaded in one language is not shown in the other. `redirectExternal` with an address of the same site keeps the current language in the browser.
- The server and the browser both read the language from the URL, so hydration agrees with the server.
- A prefix that is not in `prefixed` is not a language: `/xx/posts/1` is a 404, and so is the code of the default language (`/en/posts/1`). Codes are case-sensitive.
- API routes and server functions keep one address. `/fr/api/health` is a 404, and a link to an API route gets no prefix.
- `location.pathname` in hooks and `useLocation` has no language prefix.

This uses TanStack Router's [`rewrite`](https://tanstack.com/router/latest/docs/guide/url-rewrites) option.

## Development and builds

`vite dev` compiles with `purs` into `output` when you save, and updates the page once the whole build has finished. A compile error shows over the page, also when the first build fails.

An edit keeps the state of the components on the page. Adding, removing or moving a hook resets the components that use it. This is React's [Fast Refresh](https://github.com/vitejs/vite-plugin-react/tree/main/packages/plugin-react), so it needs `viteReact()`.

`vite build` runs `spago build`. Set `buildCommand` to run something else, for example to use `purs-backend-es` output:

```ts
purescriptTanStackStart({
  pursOutputDir: "output-es",
  buildCommand: "spago build && purs-backend-es build && node scripts/copy-js.mjs",
}),
```

- The command runs in a shell, in the folder of the spago workspace. `spagoPackage` does not apply to it.
- `vite dev` does not run it, so development always uses the output of `purs`.
- `autoBuild: false` turns off all builds.

## Code that the types can't check

The plugin stops the build, and shows an error in development, when a module under `src` contains:

- `foreign import` of a value
- a function whose name starts with `unsafe`, such as `unsafeCoerce` or `unsafeTrustedHtml`
- a module under `TanStack.Router` or `TanStack.Start`, such as `TanStack.Start.ServerM`. Import `TanStack.Router` and `TanStack.Start`

Once you have reviewed a module, allow it with `strict: { allow: ["My.Module"] }`. `strict: false` turns the check off. Your dependencies aren't checked.

## Your own types in loader data and server functions

```purs
data Theme = Light | Dark

instance Wire Theme where
  wire = wireVia themeName parseTheme

themeName :: Theme -> String
parseTheme :: String -> Either String Theme

newtype UserId = UserId Int
derive newtype instance Wire UserId
```

`parseTheme` also checks a server function's input, and its `Left` text is the `ValidationError`. For a type that contains itself, write `wire = Control.Lazy.defer \_ -> wireVia ...`.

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
