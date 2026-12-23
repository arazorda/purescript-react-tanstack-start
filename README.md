# purescript-react-tanstack-start

[TanStack Start](https://tanstack.com/start) and [TanStack Router](https://tanstack.com/router) for PureScript and React 19. You write the whole app in PureScript: pages, loaders, server functions, forms, middleware and API routes.

These are bindings. TanStack's own docs explain how routing, loading and rendering work, and this page explains what is different in PureScript.

## Set up an app

You need Node and [pnpm](https://pnpm.io). `package.json`:

```json
{
  "name": "notes",
  "private": true,
  "type": "module",
  "scripts": { "dev": "vite dev", "build": "vite build" },
  "dependencies": {
    "@tanstack/react-router": "^1.171.0",
    "@tanstack/react-start": "^1.170.1",
    "react": "^19.3.1",
    "react-dom": "^19.3.1"
  },
  "devDependencies": {
    "@vitejs/plugin-react": "^6.3.1",
    "purescript": "^0.15.17",
    "spago": "^1.0.6",
    "vite": "^8.4.5",
    "vite-plugin-purescript-start": "github:arazorda/purescript-react-tanstack-start#main&path:/packages/vite-plugin-purescript-start"
  },
  "pnpm": { "onlyBuiltDependencies": ["purescript", "spago"] }
}
```

`spago.yaml`. It needs [this fork](https://github.com/arazorda/purescript-react-basic-dom) of `react-basic-dom`:

```yaml
package:
  name: notes
  dependencies:
    - aff
    - arrays
    - effect
    - either
    - maybe
    - prelude
    - react-basic
    - react-basic-dom
    - react-basic-hooks
    - tanstack-router
    - tanstack-start
    - tuples
workspace:
  extraPackages:
    tanstack-router:
      git: https://github.com/arazorda/purescript-react-tanstack-start.git
      ref: main
      subdir: packages/purescript-tanstack-router
    tanstack-start:
      git: https://github.com/arazorda/purescript-react-tanstack-start.git
      ref: main
      subdir: packages/purescript-tanstack-start
    react-basic-dom:
      git: https://github.com/arazorda/purescript-react-basic-dom.git
      ref: d2b190a4c50bf013790750830b5cccf3a0a0fa7f
```

`vite.config.ts`. The plugin adds `tanstackStart()` itself. Pass its options as `tanstackStart: { ... }`:

```ts
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { purescriptTanStackStart } from "vite-plugin-purescript-start";

export default defineConfig({
  plugins: [purescriptTanStackStart(), viteReact()],
});
```

Add the four files below, then run `pnpm install` and `pnpm dev`. If your pnpm settings turn off install scripts, also run `pnpm rebuild purescript`.

## A small app

`src/Routes/Root.purs` is the document around every page:

```purescript
module Routes.Root (route) where

import Prelude

import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.Hooks (reactComponent)
import TanStack.Router (CompiledRouteSpec, defaultRootRoute, defineRootRoute, headContent, outlet, scripts)

route :: CompiledRouteSpec
route = defineRootRoute Routes.root defaultRootRoute
  { component = \_ -> reactComponent "Root" \_ -> pure $
      R.html
        { lang: "en"
        , children: [ R.head_ [ headContent ], R.body_ [ outlet, scripts ] ]
        }
  }
```

`src/Server/Notes.purs` keeps the notes. The build stops if code for the browser needs a module named `Server`, `Server.*` or `*.Server`:

```purescript
module Server.Notes (add, all) where

import Prelude

import Data.Array (snoc)
import TanStack.Start (ServerM, ServerRef, createServerRef, modifyServerRef, readServerRef)

notes :: ServerRef (Array String)
notes = createServerRef [ "Read the README" ]

all :: ServerM (Array String)
all = readServerRef notes

add :: String -> ServerM Unit
add note = void $ modifyServerRef (_ `snoc` note) notes
```

`src/Notes.purs` has the server functions. The browser calls them over HTTP, and their bodies stay on the server:

```purescript
module Notes (addNote, getNotes) where

import Prelude

import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Server.Notes as Server
import TanStack.Start (FormData, GET(..), POST, ServerFn, createFormServerFn, createServerFn, readFormField)

getNotes :: ServerFn GET Unit (Array String)
getNotes = createServerFn GET { handler: \_ -> Server.all }

addNote :: ServerFn POST FormData Unit
addNote = createFormServerFn
  { formValidator: \form -> case readFormField "note" form of
      Just text | text /= "" -> Right text
      _ -> Left "Write something first."
  , handler: \{ data: text } -> Server.add text
  }
```

`src/Routes/Index.purs` is the page at `/`:

```purescript
module Routes.Index (route) where

import Prelude

import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Data.Tuple.Nested ((/\))
import Effect.Aff (launchAff_)
import Effect.Class (liftEffect)
import Generated.Routes as Routes
import Notes (addNote, getNotes)
import React.Basic.DOM as R
import React.Basic.Hooks (reactComponent, useState')
import React.Basic.Hooks as React
import TanStack.Router (CompiledRouteSpec, RouteOutcome(..), defaultRoute, defineRoute, invalidateRouter, useLoaderData, useRouter)
import TanStack.Start (ServerFnError(..), callServerFn, formSubmit, useServerFn)

route :: CompiledRouteSpec
route = defineRoute Routes.index defaultRoute
  { loader = Just \_ -> callServerFn getNotes unit <#> case _ of
      Right notes -> Ok notes
      Left _ -> NotFound
  , component = \api -> reactComponent "Notes" \_ -> React.do
      notes <- useLoaderData api
      router <- useRouter
      add <- useServerFn addNote
      message /\ setMessage <- useState' ""
      let
        onSubmit = formSubmit \form -> launchAff_ $ add form >>= case _ of
          Right _ -> do
            liftEffect $ setMessage ""
            invalidateRouter router
          Left (ValidationError text) -> liftEffect $ setMessage text
          Left _ -> liftEffect $ setMessage "That didn't work. Try again."
      pure $ R.main_
        [ R.ul_ (notes <#> \note -> R.li_ [ R.text note ])
        , R.form
            { onSubmit
            , children:
                [ R.input { name: "note" }
                , R.button { type: "submit", children: [ R.text "Add" ] }
                , R.text message
                ]
            }
        ]
  }
```

[`examples/basic-app`](examples/basic-app) shows more: search params, a login layout, middleware, streaming, API routes and two languages.

## Files and addresses

Each module under `src/Routes` is a page or an API route. The plugin writes `Generated.Routes` with a handle for each one. Links, redirects and definitions take the handle, so a wrong address or a missing param doesn't compile.

| File | What it is |
| :--- | :--- |
| `Routes/Root.purs` | The document around every page (`Routes.root`; supports `shellComponent`, `beforeLoad`, `loader`, `RootContext.purs`) |
| `Routes/Index.purs` | `/` |
| `Routes/AboutUs.purs` | `/about-us`, `Routes.aboutUs` |
| `Routes/Posts/ParamPostId.purs` | `/posts/$postId`, `Routes.postsPostId` |
| `Routes/Files/Splat.purs` | `/files/$`, any path under `/files` |
| `Routes/Robots.purs` | Dotted/special URLs via `routePattern = "/robots.txt"` (also `/.well-known/*`, `/og/$slug.png`, layout breakout `/posts_/new`) |
| `Routes/LayoutPrivate.purs` | A pathless layout for the pages in `Routes/LayoutPrivate/`, not part of the address |
| `Routes/LayoutPrivateContext.purs` | `type Context r = ( user :: User \| r )`, what that layout (or any path-bearing parent route using `defineParentRoute`) gives its pages |
| `Routes/IndexSearch.purs` | `type Search` and `searchCodec` (build with `recordSearchCodec`), the search params of a route or layout |
| `Routes/Posts/ParamPostIdView.purs` | `view`, the components of that page, loaded when it is first shown |
| `Routes/Api/Health.purs` | An API route, if it has `apiRoute` instead of `route` |
| `Router.purs` | Optional `routerOptions` |
| `Start.purs` | Optional `startOptions`: middleware for every request or server function |
| `styles.css` or `app.css` | Optional styles for every page (or set `stylesheets: [...]` in the Vite plugin) |

**Handle naming in `Generated.Routes`:** handles concatenate the module segments under `Routes/` in camelCase, with the `Param` prefix stripped from `Param<Name>` segments (`Layout<Name>`, `Index`, and `Splat` keep their names):

- `Routes/Index.purs` → `Routes.index`
- `Routes/Posts/ParamPostId.purs` → `Routes.postsPostId`
- `Routes/Api/Admin/Drafts/ParamId.purs` → `Routes.apiAdminDraftsId`
- `Routes/LayoutPrivate/Dashboard.purs` → `Routes.layoutPrivateDashboard`
- `Routes/Files/Splat.purs` → `Routes.filesSplat`
- `Routes/Class.purs` → `Routes.class_` (the compiler appends `_` for PureScript keywords)

Parameter names must be unique within a path. Custom patterns preserve case, so `/blog/$Slug` generates the row `( "Slug" :: String )`.

API routes run request middleware before choosing a handler. An explicit `head` handler takes precedence over `get`. Unsupported methods return HTTP 405 with an `Allow` header that includes `HEAD` whenever `GET` is available. Define `options` explicitly when your route needs it.

## Routes

`defineRoute` takes a handle and `defaultRoute` with the fields you set: `component`, `loader`, `loaderDeps`, `beforeLoad`, `head`, `headers`, `pendingComponent`, `errorComponent`, `notFoundComponent` and the timing options.

- **Search:** build total `SearchCodec`s with `recordSearchCodec` (`optionalParam`, `defaultedParam`, `trimmedStringParam`, `intParam`, `booleanParam`, `stringArrayParam`, `viaParam`). The loader doesn't get the search params directly: `loaderDeps` picks what it uses and passes it on as `deps`.
- **Links, navigation & hooks:** `linkWith`, `navigateWith`, and `redirectWith` support `search` and functional `updateSearch` (mutually exclusive at compile time), `replace`, `hash`, and `reloadDocument`; `linkWith` also supports `activeOptions`, `activeProps`, `_aria`/`_data`, and `viewTransition` (`navigateWith` also supports `viewTransition`, and `redirectWith` supports `statusCode`/`headers`). `useRouterState`, `useBlocker`, `useMatchRoute` (`matchRoute`, `matchRouteFuzzy`, `matchRouteAny`, `matchRouteFuzzyAny`), `useOptionalSearchFromLayout`/`Root`, `useOptionalRouteContextFromLayout`/`Root`, and `historyBack`/`preloadRoute` on `RouterInstance` are included.
- **Loaders run in the browser too**, when the user follows a link. Anything secret belongs in a server function.
- **Lazy loading:** a page with only a `component` is loaded when it is first shown. For a page with a loader, put the components in a `*View.purs` module and use `defineSplitRoute`. It returns `route` and `api`; export both, and pass `api` to the hooks in the view.
- **Layouts & parent routes:** a pathless layout (`defineLayoutRoute`), path-bearing parent route (`defineParentRoute`), or root route (`defineRootRoute`) returns the record declared in its `*Context.purs` module from `beforeLoad`. Descendant pages read it with `useRouteContext`. The router sends this record to the browser, so don't put secrets in it.
- **Providers & SSR hydration:** `RouterOptions` supports `wrap`, `innerWrap`, `dehydrate`, `hydrate`, `basepath`, `trailingSlash`, per-request `ssrNonce :: Maybe (Effect String)`, and default error/pending/not-found components. For stateful per-request providers (such as a TanStack Query client shared between `wrap` and `dehydrate`), use `defineRouterOptionsPerRequest` so each SSR request gets its own isolated instance.
- **Less server rendering:** `restrictSSR SSRDataOnly Routes.x` or `restrictSSR SSRClientOnly Routes.x`. As in TanStack Start, a page can't render more on the server than its layout does. For a layout, use `restrictLayoutSSR` (or `restrictRootSSR`).
- **Head tags:** `HeadMeta` has typed `meta` (`metaCharSet`, `metaName`, `metaProperty`, `metaHttpEquiv`, `meta`), `links` (`canonicalLink`, `iconLink`, `preloadLink`, `stylesheetLink`, `preconnectLink`, `linkTag`), `styles` (`inlineStyle`), `scripts` (`externalScript`, `inlineScript`), and `jsonLd`. A child route's `metaName` or `metaProperty` overrides the root route's tag of the same name/property. For SSR-only bootstrap scripts (such as theme initialization), use `scriptOnce`.
- **Browser-only code:** `clientOnly`, `defineClientOnlyRoute`, `createClientOnlyFn`, and `createIsomorphicFn` run `ClientM` / `ClientAffM`. Server code can't run them. A plain `Effect` can still read `window`, and fails on the server.

## Server functions

Form server functions accept `FormData`. The validator reads an immutable `FormSnapshot`. To inspect a live form outside a validator, run `snapshot <- snapshotFormData form` in `Effect` and use `readFormField "note" snapshot`.

- **Input:** without `inputValidator` a server function takes `Unit`. `safeFromWire` checks that the input has the right type. Anyone can call a server function with any input, so check permissions in the function itself.
- **`GET` or `POST`:** the types can't tell whether a function writes. A `GET` can run without a click, for example when a link is preloaded, and browsers can repeat it. Use `POST` for anything that changes data.
- **Errors:** a call returns `Left` with a `ValidationError`, `HttpError`, `ServerError`, `RedirectError` or `NotFoundError`. An uncaught error is logged on the server, and in production the browser only gets a general message. Return failures that the user should see as data.
- **Headers, cancel & raw HTTP:** `callServerFnWith` / `useServerFnWith` pass custom `headers` and `signal` (`callServerFnWithSignal` is a shorthand). Use `createRawServerFn` to return a binary, streaming, SSE, or custom `ApiResponse` (`bytesResponse`, `streamResponse`, `sseResponse`, `htmlResponse`, `redirectResponse`, `appendApiResponseHeader`, `withCookie`, `withCookieOptions`, `tryWithCookie`, `tryWithCookieOptions`, `clearCookie`, `clearCookieWithOptions`, `apiRequestCookie`, `apiRequestCookies`, `apiRequestSearchParam`, `apiRequestSearchParams`, `isSecureApiRequest`), or return `RawStream` for binary/text streaming.
- **Public CDN-cacheable `GET` server functions:** `createPublicGetFn` runs its handler in `PublicServerM` (which allows `getServerEnv`, `ServerRef` access, `getRequestSignal`, `throwServerNotFound`, and `MonadAff`, while statically forbidding cookies, request headers, response-header mutation, and per-function `middleware`). `cacheHeaders :: output -> Array (Tuple String String)` computes response cache headers from the handler result (use `\_ -> [...]` for static headers, or `\rec -> [...]` for per-record tags such as `Vercel-Cache-Tag`, preserving multiple entries of the same header name) and is attached only on HTTP RPC responses after the handler succeeds (never mutating an SSR HTML page response when called from a route loader); optional `notFoundCacheHeaders` are attached only on RPC `throwServerNotFound`, and errors never receive cache headers. Note that global `Start.purs` `requestMiddleware` and `functionMiddleware` still execute for every server function—avoid setting `Set-Cookie` in global middleware (public cache header attachment refuses responses that already carry `Set-Cookie`). Use `liftPublicServerM` to call a `PublicServerM` helper from `ServerM`.
- **Middleware & global context:** `createFunctionMiddleware` and `createRequestMiddleware` add typed fields to `context`. `NextResult` is phase-typed (`NextResult RequestPhase` vs `NextResult FunctionPhase`), so `nextResultStatus`, `nextResultHeader`, `setNextResultHeader`, and `appendNextResultHeader` are statically restricted to request middleware. Use `defineStart` (or `defineStartWith` when global `functionMiddleware` depends on global `requestMiddleware` context) in `src/Start.purs` to export an unforgeable `StartContext` token for `getGlobalRequestContext`, `globalRequestMiddleware`, and `globalFunctionMiddleware`. Attach per-route server middleware to page, layout, or root routes with `withServerMiddleware`.
- **Other sites** can't call your server functions. This check does not cover API routes.

## What stays on the server

`ServerM` is for code that reads headers, cookies, secrets or a database. Only server functions, middleware, API routes, `createServerOnlyFn` and `createIsomorphicFn` run it. TanStack Start removes their bodies from the browser's code.

That doesn't cover a plain value. A password in a module such as `Config`, used in a loader, is sent to the browser. Keep secrets in `Server.*` modules, or read them with `getServerEnv`. `getPublicEnv` only takes names that start with `VITE_`.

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
routerOptions :: CompiledRouterOptions
routerOptions = defineRouterOptions defaultRouterOptions { locales = Just (localeRouting locales) }
```

Route files, handles, and params do not change. `link`, `navigateTo` and `redirectTo` keep the current language.

| Where | How to read the language |
| :--- | :--- |
| Components, `<html lang>` | `locale <- useLocale locales` |
| `beforeLoad`, `loader`, `head`, `headers` | `localeOf locales ctx.localization` |
| Root `head` | `head = Just \{ localization } -> ...` |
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

`vite dev` compiles with `purs` into `output` when you save, and updates the page once the whole build has finished. It reuses unchanged route definitions and publishes affected shims after a successful compile. A compile error shows over the page, including when the first build fails.

An edit keeps the state of the components on the page. Adding, removing or moving a hook resets the components that use it. This is React's [Fast Refresh](https://github.com/vitejs/vite-plugin-react/tree/main/packages/plugin-react), so it needs `viteReact()`.

`vite build` runs `spago build` once for the client and server together. To use `purs-backend-es` output, set `buildCommand` as shown below.

```ts
purescriptTanStackStart({
  pursOutputDir: "output-es",
  buildCommand: "spago build && pnpm exec purs-backend-es build",
}),
```

- The command runs in a shell, in the folder of the spago workspace. `spagoPackage` does not apply to it — pass `-p <pkg>` inside `buildCommand` if you only need one package.
- `vite dev` does not run it, so development always uses the output of `purs`.
- `autoBuild: false` turns off all builds.
- In monorepo or CI scripts that compile PureScript before `vite build`, run `pnpm exec purs-start sync --purs-only` to generate `Generated/Routes.purs` first, `pnpm exec purs-start check` to run `strict` source checks standalone, and `PURS_START_SKIP_BUILD=1 vite build` to skip re-running `spago build` / `buildCommand` while still syncing shims and running `strict` checks.
- **Deployment runtimes:** `getServerEnv` / `requireServerEnv` read from `process.env`. On Node, Nitro, and Vercel this works out of the box; on edge runtimes such as Cloudflare Workers, enable `nodejs_compat` so `process.env` is populated.

## Code that the types can't check

The plugin stops the build, and shows an error in development, when a module under `src` contains:

- `foreign import` of a value
- a function whose name starts with `unsafe`, such as `unsafeCoerce` or `R.unsafeTrustedHtml` (qualified or unqualified)
- `defineStart` / `defineStartWith` outside `src/Start.purs`
- a module under `TanStack.Router` or `TanStack.Start`, such as `TanStack.Start.ServerM`. Import `TanStack.Router` and `TanStack.Start`

Once you have reviewed a module, allow it with `strict: { allow: ["My.Module", "Interop.*"] }`. `strict: false` turns the check off. Your dependencies and `test/` modules aren't checked.

## Testing

- **PureScript unit tests (`test/`):** import `TanStack.Start.Testing` for `mkTestRequest`, `mkTestBytesRequest`, `withTestServerEnv`, `runTestServerM`, `runTestPublicServerM`, `runTestServerMWithRequest`, `runTestApiHandler`, `runTestApiRoute`, and `runTestApiRouteWithContext` (executes inside a real TanStack Start request scope so `getCookie`/`getRequestHeader`/`setResponseHeader` work).
- **Vitest integration tests:** import `{ fetchApp, createRpcTestClient } from "vite-plugin-purescript-start/testing"` to exercise built SSR pages, API routes, and server functions.

## Your own types in loader data and server functions

```purescript
data Theme = Light | Dark

instance Wire Theme where
  wire = wireVia themeName parseTheme

themeName :: Theme -> String
parseTheme :: String -> Either String Theme

newtype UserId = UserId Int
derive newtype instance Wire UserId
```

`parseTheme` also checks a server function's input, and its `Left` text is the `ValidationError`. For a type that contains itself, write `wire = Control.Lazy.defer \_ -> wireVia ...`.

For dynamic `Foreign` payloads, `tryJsonRawResponse status value` returns `Left` if the value cannot be serialized.

A `Maybe`, `Either` or `Tuple` keeps its type on the way to the browser. For other programs, `jsonResponse` in an API route writes plain JSON (`PlainJson`): `Nothing` is `null`, `Just x` is `x`, `JSDate` is an ISO-8601 string, `Instant`/`DateTime` are numeric epoch milliseconds, `Uint8Array` is base64, and `Map k v` is `[[k, v], ...]`.

## Upgrading

[MIGRATING.md](MIGRATING.md) lists every breaking change with its replacement.

## Working on this repo

```bash
pnpm install
pnpm test
pnpm dev:example
```

`pnpm test` builds the example and runs the typed behavior and RPC tests with both `purs` and `purs-backend-es`. The Vitest suite also checks the built server, browser behavior and JavaScript interop. Tests that inspect the standard compiler's JavaScript representation use `output/` on both runs.

`pnpm test:types` compiles two batches of independent modules. It discovers passing fixtures in `test/fixtures/compile/pass` automatically. For each module in `test/fixtures/compile/fail`, register the expected diagnostic in `test/compile.mjs`. The runner checks errors by file. Keep both directories outside Spago's source directories.

The Vite plugin needs the route compiler before it can build an app. After changing `packages/route-compiler`, run `pnpm build:routes` and include the generated plugin bundle with the change. `pnpm test` checks that the shipped bundle matches the PureScript source.

### Performance measurements

Run `pnpm bench` from the workspace root for a quick sample or `BENCH_RUNS=3 pnpm bench` for median build times. The command warms Spago, runs the type fixtures in a fresh output directory, and builds the example with both backends. It replaces the example build output, so run it separately from `pnpm test`.

The JSON report also measures route generation with and without the dev cache for 1,000 synthetic pages, rewrites of 100 localized links, and the gzip size of JavaScript preloaded by the homepage. Edit timings cover route generation only and exclude compilation and browser refresh. Server timings use the ES build and include reading the response body in process, with 30 warmups and 200 samples per URL. Compare runs on the same machine with the same Node version.
