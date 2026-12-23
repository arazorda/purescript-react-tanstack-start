export interface ServerEntryLike {
  fetch: (request: Request) => Promise<Response> | Response;
}

export interface FetchAppInit extends RequestInit {
  origin?: string;
}

export interface RpcClientOptions {
  origin?: string;
  headers?: HeadersInit;
}

/**
 * Fetch an SSR page or API route against a built TanStack Start server handler.
 * Defaults `origin` to `init.origin ?? "http://localhost:3000"` and sets `origin`
 * and `sec-fetch-site: same-origin` headers unless explicitly provided in `init.headers`.
 */
export function fetchApp(
  serverHandler: ServerEntryLike,
  pathname: string,
  init?: FetchAppInit
): Promise<Response>;

export interface RpcCallOptions {
  data?: unknown;
  headers?: HeadersInit;
  signal?: AbortSignal;
}

export function createRpcTestClient(
  serverHandler: ServerEntryLike,
  rpcHandlerOrPath: string | { url: string; method?: "GET" | "POST" },
  methodOrOpts?: "GET" | "POST" | RpcClientOptions,
  opts?: RpcClientOptions
): Promise<(callOpts?: RpcCallOptions) => Promise<unknown>>;
