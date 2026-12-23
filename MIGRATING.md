# Breaking changes

## API routing and generated handles

Upgrade the Vite plugin and `tanstack-start` together, regenerate routes and rebuild. The internal `CompiledApiRouteSpec` now supplies a single dispatcher to the plugin and the test helpers. Existing `defineApiRoute` configurations keep their syntax.

- Unhandled API methods return HTTP 405 after middleware runs. A route with `get` now includes `HEAD` in `Allow`. Add an explicit `options` handler if you need a preflight response.
- Generated handles for reserved words gain a trailing underscore, such as `Routes.class_`. Custom parameters beginning with an uppercase letter keep their original spelling as quoted row labels. Rename repeated parameters in conventional paths so each one has a distinct name.

## Forms, middleware and HTTP

Upgrade the Vite plugin and PureScript packages together and rebuild the app. The plugin now takes a form snapshot before running a validator.

- `FormValidator a` receives a `FormSnapshot`. Calls to `readFormField`, `readFormFields`, `readFormFile` and `readFormFiles` inside validators keep the same syntax. Outside a validator, bind `snapshot <- snapshotFormData form` in `Effect` and pass `snapshot` to the readers. Take another snapshot after editing the live form. Keep passing `FormData` to the server function.
- In request middleware, use `value <- nextResultHeader "name" result` in `ServerM` so reads observe prior header changes.
- `TanStack.Start.Http.toWebResponse` now returns `Effect WebResponse`. Bind the result in `Effect` or use `liftEffect`. API handlers still return `ApiResponse` and the framework runs the conversion.
- Both cookie interfaces now strip surrounding quotes before percent decoding and keep the first duplicate. Server helpers enforce the same name and prefix checks as `withCookie`. Use `tryWithCookieOptions` to handle invalid inputs explicitly.
- `tryJsonRawResponse` returns `Either String ApiResponse`. Use it with dynamic payloads. `jsonRawResponse` throws if serialization fails or produces no JSON.
- Tagged `Just`, `Left` and `Right` values require an own `v` property in `safeFromWire`. Encoders use `null` for a tagged `Unit` payload so JSON preserves the property. Untagged `Unit` inputs still accept `undefined` and `null`.
- Canceling the fiber running `readByteStreamChunks` or `readByteStreamText` now cancels the underlying reader and releases its lock.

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
