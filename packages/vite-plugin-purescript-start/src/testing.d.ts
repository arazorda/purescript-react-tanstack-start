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
