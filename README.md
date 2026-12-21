# purescript-react-tanstack-start

Full-stack, compile-time-safe **TanStack Start + TanStack Router** for **PureScript** and **React 19**.

## Safety & Performance Guarantees

- **Zero-copy fast-path `Wire` codec for ADTs & Records (`TanStack.Router.Serializable`):**
  - Primitives, `Array`, `Nullable`, `Object`, and plain `Record`s use an **O(1) reference-identity fast path** (zero allocation, zero copy).
  - PureScript ADTs (`Maybe`, `Either`, `Tuple`, including nested `Maybe (Maybe a)` and records containing ADTs) are losslessly encoded across SSR dehydration (`seroval`) and HTTP RPC, reconstructing real PureScript class instances on the client so pattern matching never fails and `seroval` never throws.
  - Functions, `Effect`s, `Aff`s, `Ref`s, and DOM nodes have no `Wire` instance and fail at compile time.
- **Strict server/client environment isolation (`ServerM` & `ClientM` + Build Guards):**
  - Server-only capabilities (`getRequestHeader`, `setResponseHeader`, `setResponseStatus`, cookies, DB stores) run in zero-cost `newtype ServerM a = ServerM (Aff a)` and cannot be invoked in client components.
  - Client-only functions (`createClientOnlyFn`) run in zero-cost `newtype ClientM a = ClientM (Effect a)` and cannot be invoked inside `ServerM`.
  - `vite-plugin-purescript-start` rewrites `createServerFn*`, `createMiddleware*`, `createServerOnlyFn`, `createClientOnlyFn`, and `createIsomorphicFn` into canonical `@tanstack/react-start` AST chains before `@tanstack/start-plugin-core` runs, **failing the build loudly** on any non-rewriteable/aliased call or any server-only module (`TanStack.Start.Server`, `@tanstack/react-start/server`, `node:*`) surviving into a client bundle.
- **Mandatory input validation & total error handling:**
  - Non-`Unit` `ServerFn` inputs require a library-agnostic `InputValidator input` (`Foreign -> Either String input`) at compile time.
  - Callers receive `Aff (Either ServerFnError output)` instead of untyped JS rejections.
- **Convention-based, phantom-typed routing (`src/Routes/**/*.purs`):**
  - Auto-generates phantom-typed `RouteHandle` values in `src/Generated/Routes.purs` (pairing sibling `*Search.purs` schemas automatically without circular imports) plus thin TanStack Router shims.
  - Build-time + runtime checks guarantee every route file binds its own `RouteHandle` (impossible to copy-paste the wrong handle).
  - `defineStaticRoute` passes `StaticRouteApi` (calling `useLoaderData` is a **compile error**); `defineRoute` passes `LoadedRouteApi` (statically locking `useLoaderData` to the loader's `Wire` return type).
  - Cross-route hooks (`useOptionalParamsFrom`, `useOptionalSearchFrom`) return `Maybe` via `shouldThrow: false` and can never crash if a route isn't mounted.
  - `SearchParser search = Foreign -> search` is total so untrusted browser query strings never crash a route.
  - Loaders and `beforeLoad` return exhaustive `RouteOutcome a` (`Ok a | Redirect RedirectTarget | NotFound`).
  - `PreloadStrategy` and `HttpStatus` ADTs replace error-prone raw strings/integers, and route components take `Effect (ReactComponent {})` so user code never touches `unsafePerformEffect`.
- **Composable row-typed middleware:** `composeMiddleware` statically checks upstream context requirements via `Union` + `Nub`.

## Convention-Based Routing (`src/Routes/**/*.purs`)

| PureScript File | Route Path | Generated Handle (`Generated.Routes`) |
| :--- | :--- | :--- |
| `src/Router.purs` *(optional)* | Router options (`defaultPreload`, `scrollRestoration`) | Auto-wired into `.tanstack-purs/router.js` |
| `src/Routes/Root.purs` | Root layout (`__root`) | — |
| `src/Routes/Index.purs` + `IndexSearch.purs` | `/` | `index :: RouteHandle "/" () SearchIndex.Search` |
| `src/Routes/About.purs` | `/about` | `about :: RouteHandle "/about" () Unit` |
| `src/Routes/Posts/ParamPostId.purs` | `/posts/$postId` | `postsPostId :: RouteHandle "/posts/$postId" ( postId :: String ) Unit` |
| `src/Routes/Posts/Splat.purs` | `/posts/$` | `postsSplat :: RouteHandle "/posts/$" ( _splat :: String ) Unit` |
| `src/Routes/Api/Health.purs` (`apiRoute`) | `/api/health` (API route) | `apiHealth :: RouteHandle "/api/health" () Unit` |

## Quickstart

```bash
pnpm install
pnpm test          # pedantic Spago build + plugin & guard tests + Vite 8 build + E2E SSR/RPC/Wire tests
pnpm run dev:example
```
