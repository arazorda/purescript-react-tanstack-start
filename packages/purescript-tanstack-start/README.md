# purescript-tanstack-start

PureScript bindings for [TanStack Start](https://tanstack.com/start) and React 19, part of [`purescript-react-tanstack-start`](../../README.md).

Import `TanStack.Start` for RPC server functions (`createServerFn`, `createPublicGetFn`, `createFormServerFn`, `createRawServerFn`), typed function and request middleware, global `StartContext`, `ServerM` / `PublicServerM` / `ClientM` isolation, pure `ApiRequest`/`ApiResponse` cookie and header helpers, and streaming SSE and binary API routes.

For PureScript unit tests under `test/`, import `TanStack.Start.Testing` to run `ServerM`, `PublicServerM`, `ApiHandler`s, and `CompiledApiRouteSpec`s inside a real TanStack Start request scope with scoped env overrides and binary test requests.
