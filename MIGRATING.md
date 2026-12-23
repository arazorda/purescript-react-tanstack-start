# Breaking changes

## Vite config

- Remove `tanstackStart()` from `vite.config.ts`. `purescriptTanStackStart()` adds it. Pass its options as `purescriptTanStackStart({ tanstackStart: { ... } })`.
- `buildCommand` only applies to `vite build`. `vite dev` always compiles with `purs`.
- `pursOutputDir` is `output` in the spago workspace by default. `buildCommand` runs in the workspace folder. `spagoCwd`, `shimRoutesDir`, `generatedPursFile`, `generatedRouterFile` and `generatedStartFile` are gone.

## Modules

- Import `TanStack.Router` and `TanStack.Start`, not the modules under them.
- A module under `src` with `foreign import` or an `unsafe` function stops the build. Allow it with `strict: { allow: ["My.Module"] }`.
- Every module under `src/Routes` must be a page, an API route, or belong to a page. Move other modules out.

## Routes, server functions and links

| Before | Now |
| --- | --- |
| `defineStaticRoute`, `defineStaticRouteWithSearch`, `defineRouteWithSearch` | `defineRoute handle defaultRoute { ... }` |
| `lifecycle: defaultLifecycle { head = ... }` | the same fields, next to `component` |
| `loader: load` | `loader = Just load` |
| `defineSplitStaticRoute`, `defineSplitRouteWithSearch` | `defineSplitRoute handle defaultSplitRoute { ... }` |
| `defineLocalizedRootRoute` / `defineRootRoute defaultRootRoute` | `defineRootRoute Routes.root defaultRootRoute { component = \_ -> ..., head = Just \{ localization } -> ... }` |
| `defineLayoutRoute handle { ... }` | `defineLayoutRoute handle defaultLayoutRoute { ... }` |
| `defineRouteWithContext` | a layout (`defineLayoutRoute`) or path-bearing parent route (`defineParentRoute`) with `*Context.purs` |
| `StaticRouteApi`, `LoadedRouteApi` | `RouteApi`. A route without a loader has `Unit` loader data |
| `createValidatedServerFn`, `create...WithMiddleware` | `createServerFn`, `createFormServerFn`, or `createRawServerFn` |
| `createPublicGetFn { cacheHeaders: [ ... ], ... }` | `createPublicGetFn { cacheHeaders: \_ -> [ ... ], ... }` (or `\res -> [ ... ]` for per-result tags) |
| `handler: action` | `handler: \_ -> action` |
| `callServerFn fn`, `useServerFn0` | `callServerFn fn unit`, `useServerFn` |
| `callServerFnWith`, `callFormServerFn`, `useFormServerFn` | `callServerFn`, `callServerFnWith`, `useServerFn`, `useServerFnWith` |
| `call...Abortable` | `callServerFnWithSignal` or `callServerFnWith { signal }` |
| `linkWithProps`, `linkWithSearch`, `linkWithSearchAndProps` | `linkWith` (with `activeLinkProps`, `activeOptions`, `updateSearch`) |
| `navigateToWithSearch` / `redirectToWithSearch` | `navigateWith` / `redirectWith` |
| `StartOptions.requestMiddleware = Just chain` | `requestMiddleware = chain` (defaults to `noRequestMiddleware`; use `defineStart` for typed `StartContext`) |
| `NextResult` / `MiddlewareOutcome` (unparameterized) | `NextResult RequestPhase` / `NextResult FunctionPhase` (`RequestNextResult`, `FunctionNextResult`) and `MiddlewareOutcome phase`; response-header helpers on `NextResult` now statically require `RequestPhase` |
| `emptyApiRouteSpec`, `defineApiRouteWithMiddleware` | `defineApiRoute handle defaultApiRoute { middleware = ..., get = ... }` |
| `ApiResponse.headers :: Object String`, `body :: String` | `headers :: Array (Tuple String String)`, `body :: ApiResponseBody` (`textResponse`, `bytesResponse`, `streamResponse`, `sseResponse`, `htmlResponse`, `redirectResponse`, `appendApiResponseHeader`) |

## HTML, head tags, scripts and structured data

- `dangerouslySetInnerHTML` and `srcDoc` take `TrustedHtml`. Use `unsafeTrustedHtml` from `React.Basic.DOM` on HTML that you trust.
- `HeadMeta` uses typed tags instead of `Object String`:
  - `meta :: Array MetaTag` — use `metaCharSet`, `metaName`, `metaProperty`, `metaHttpEquiv`, or `meta { ... }`
  - `links :: Array LinkTag` — use `canonicalLink`, `iconLink`, `stylesheetLink`, `preconnectLink`, `preloadLink`, `alternateLinks`, or `linkTag { ... }`
  - `styles :: Array HeadStyle` — use `inlineStyle trustedCss { ... }`
  - `scripts :: Array HeadScript` — `externalScript url { defer: true }` and `inlineScript trustedCode {}` take typed records instead of `Object String`
  - `jsonLd :: Array JsonLd` — use `jsonLd { ... }`

## Forms

- `FormData` is the type from `Web.XHR.FormData`.
- `readAllFormFields` is now `readFormFields`.
- Convenience helpers `newFormData`, `appendFormField`, `appendFormFile`, `setFormField`, and `hasFormField` are re-exported alongside `Web.XHR.FormData`.

## Errors and security

- In production, `ServerError` no longer holds the message of the thrown error. Return failures that the user should see as data, for example as an `Either`.
- `CsrfAllRequests` is gone. It also blocked links from other sites to your pages.

## Your own `Wire` types

- Write `wire = wireVia encode decode`, or derive the instance for a newtype. `Serializable` is now `Wire`.
- `createIsomorphicFn` takes `ServerM` for the server and `ClientAffM` for the browser (lift synchronous `ClientM` with `liftClientM`), and returns an `Aff`.
- `TanStack.Router` no longer exports `toWire`, `fromWire`, the `unsafe...Handle` functions, `rawRedirect`, `routeApiId`, `routeApiPath` or the `...ToRaw` functions. `TanStack.Start` no longer exports `methodString`, `csrfProtectionToRaw` or `getGlobalStartContextRaw`.
