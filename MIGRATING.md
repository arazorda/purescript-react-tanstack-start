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
| `defineLocalizedRootRoute` | `defineRootRoute defaultRootRoute { ... }`, whose `head` takes the `Localization` |
| `defineLayoutRoute handle { ... }` | `defineLayoutRoute handle defaultLayoutRoute { ... }` |
| `defineRouteWithContext` | a layout, or do the work in the loader |
| `StaticRouteApi`, `LoadedRouteApi` | `RouteApi`. A route without a loader has `Unit` loader data |
| `createValidatedServerFn`, `create...WithMiddleware` | `createServerFn` or `createFormServerFn` |
| `handler: action` | `handler: \_ -> action` |
| `callServerFn fn`, `useServerFn0` | `callServerFn fn unit`, `useServerFn` |
| `callServerFnWith`, `callFormServerFn`, `useFormServerFn` | `callServerFn`, `useServerFn` |
| `call...Abortable` | `callServerFnWithSignal` |
| `linkWithProps`, `linkWithSearch`, `linkWithSearchAndProps` | `linkWith` |
| `emptyApiRouteSpec`, `defineApiRouteWithMiddleware` | `defineApiRoute handle defaultApiRoute { middleware = ..., get = ... }` |

## HTML, scripts and structured data

- `dangerouslySetInnerHTML` and `srcDoc` take `TrustedHtml`. Use `unsafeTrustedHtml` from `React.Basic.DOM` on HTML that you trust.
- `scripts` in `HeadMeta` takes `externalScript` or `inlineScript`. Move structured data to `jsonLd: [ jsonLd { ... } ]`.

## Forms

- `FormData` is the type from `Web.XHR.FormData`.
- `readAllFormFields` is now `readFormFields`.
- Instead of `newFormData`, `appendFormField`, `setFormField` and `hasFormField`, use `new`, `append`, `set` and `has` from `Web.XHR.FormData`.

## Errors and security

- In production, `ServerError` no longer holds the message of the thrown error. Return failures that the user should see as data, for example as an `Either`.
- `CsrfAllRequests` is gone. It also blocked links from other sites to your pages.

## Your own `Wire` types

- Write `wire = wireVia encode decode`, or derive the instance for a newtype. `Serializable` is now `Wire`.
- `createIsomorphicFn` takes `ServerM` for the server and `ClientM` for the browser, and returns an `Aff`.
- `TanStack.Router` no longer exports `toWire`, `fromWire`, the `unsafe...Handle` functions, `rawRedirect`, `routeApiId`, `routeApiPath` or the `...ToRaw` functions. `TanStack.Start` no longer exports `methodString`, `csrfProtectionToRaw` or `getGlobalStartContextRaw`.
