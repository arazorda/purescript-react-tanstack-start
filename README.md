# purescript-tanstack-start

Full-stack, compile-time-safe **TanStack Start + TanStack Router** for **PureScript** and **React 19**.

## Why PureScript + TanStack Start?

- **Impossible to leak server code into client bundles:** Server operations live in the zero-cost `ServerM` newtype monad (cannot be executed in client components). `vite-plugin-purescript-start` rewrites PureScript `createServerFn`, `createMiddleware`, `createServerOnlyFn`, `createClientOnlyFn`, and `createIsomorphicFn` calls into canonical `@tanstack/react-start` AST chains before `@tanstack/start-plugin-core` runs, giving you native RPC code-splitting and dead-code elimination.
- **Impossible to forget input validation or return non-serializable values:**
  - Any `ServerFn` taking non-`Unit` input requires a library-agnostic `InputValidator input` (`Foreign -> Either String input`).
  - Both `ServerFn` outputs and route `loader` return types require a zero-cost `Serializable` compile-time proof (functions, `Effect`s, DOM nodes fail at compile time).
  - Call sites return `Aff (Either ServerFnError output)` rather than untyped rejections.
- **Impossible to write broken links, missing params, or mismatched `useLoaderData`:**
  - Convention-based routes under `src/Routes/**/*.purs` automatically generate phantom-typed `RouteHandle` values in `src/Generated/Routes.purs` and thin TanStack Router shims.
  - `defineRoute` passes a route-bound `RouteApi path params search loaderData` to the route component, statically locking `useParams`, `useSearch`, and `useLoaderData` to the route's own types.
  - `defineStaticRoute` separates loader-less routes so `useLoaderData` cannot return `undefined`.
  - Loaders and `beforeLoad` return exhaustive `RouteOutcome a` (`Ok a | Redirect RedirectTarget | NotFound`) instead of untyped thrown objects.
- **Composable row-typed middleware:** `composeMiddleware` statically checks that downstream middleware requirements are satisfied by upstream context rows.
- **Performance first:** Built on Vite 8 (Rolldown), React 19.3, zero-cost `newtype`/marker classes, uncurried FFI hot paths, and TanStack Start's native per-route code-splitting and streaming SSR.

## Convention-Based Routing (`src/Routes/**/*.purs`)

| PureScript File | Route Path | Generated Handle (`Generated.Routes`) |
| :--- | :--- | :--- |
| `src/Routes/Root.purs` | Root layout (`__root`) | — |
| `src/Routes/Index.purs` | `/` | `index :: RouteHandle "/" () Unit` |
| `src/Routes/About.purs` | `/about` | `about :: RouteHandle "/about" () Unit` |
| `src/Routes/Posts/ParamPostId.purs` | `/posts/$postId` | `postsPostId :: RouteHandle "/posts/$postId" ( postId :: String ) Unit` |
| `src/Routes/Posts/Splat.purs` | `/posts/$` | `postsSplat :: RouteHandle "/posts/$" ( _splat :: String ) Unit` |
| `src/Routes/Api/Health.purs` (`apiRoute`) | `/api/health` (API route) | `apiHealth :: RouteHandle "/api/health" () Unit` |

## Monorepo Layout

- `packages/purescript-tanstack-router` — Type-safe TanStack Router bindings (`Serializable`, `RouteHandle`, `RouteApi`, `RouteOutcome`, `Link`, `Outlet`, `HeadContent`, `Scripts`, hooks).
- `packages/purescript-tanstack-start` — Type-safe TanStack Start bindings (`ServerM`, `ServerFn`, `Middleware`, `Server` headers/cookies/API routes).
- `packages/vite-plugin-purescript-start` — Vite `enforce: "pre"` plugin handling convention route generation, PureScript `ServerFn`/`Middleware` AST rewriting, and `.purs` dev watch/HMR.
- `examples/basic-app` — Full-stack PureScript + TanStack Start SSR demo app with E2E & zero-client-leakage tests.

## Quickstart

```bash
pnpm install
pnpm test          # pedantic Spago build + plugin unit tests + full Vite 8 build + E2E SSR & leak tests
pnpm run dev:example
```
