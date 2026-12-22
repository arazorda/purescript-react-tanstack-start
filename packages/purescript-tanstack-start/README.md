# purescript-tanstack-start

PureScript bindings for [TanStack Start](https://tanstack.com/start) and React 19, part of [`purescript-react-tanstack-start`](../../README.md).

Import `TanStack.Start` for RPC server functions (`createServerFn`, `createFormServerFn`, `createRawServerFn`), typed function and request middleware, global `StartContext`, cookies, headers, streaming SSE and binary API routes, and `ServerM` / `ClientM` isolation.

For PureScript unit tests under `test/`, import `TanStack.Start.Testing` to run `ServerM` computations and `ApiHandler`s inside a real TanStack Start request scope.
