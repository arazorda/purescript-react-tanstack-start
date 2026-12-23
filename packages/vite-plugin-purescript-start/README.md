# vite-plugin-purescript-start

Vite plugin powering [`purescript-react-tanstack-start`](../../README.md): convention-based PureScript route generation (`Generated.Routes`), TanStack Start server/client code splitting for `createServerFn` / `createPublicGetFn` / `createRawServerFn` / `createMiddleware`, React Fast Refresh, `purs` dev rebuilds with error overlay, import protection, and `strict` mode checks.

Provides the `purs-start sync` (with `--purs-only`, `--stylesheet`) and `purs-start check` (with `--allow`) CLI commands for CI workflows, honors `PURS_START_SKIP_BUILD=1` to avoid duplicate PureScript builds, and exports `vite-plugin-purescript-start/testing` (`fetchApp`, `createRpcTestClient`) for Vitest integration tests.
