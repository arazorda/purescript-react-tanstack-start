import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  useParams,
  useSearch,
  useRouteContext,
  useLoaderData,
  useMatch,
  useMatchRoute,
  useNavigate,
  useLocation,
  useRouterState,
  useBlocker,
  useCanGoBack,
  useHydrated,
  useRouter,
} from "@tanstack/react-router";

// Decoding gives a new object. Give components the same one until the data changes.
const useDecoded = (decode, from, raw) => useMemo(() => decode(raw), [from, raw]);

function encodeNavOpts(encoders, opts) {
  const out = { ...opts };
  if ("search" in opts && "updateSearch" in opts) {
    throw new Error("navigateWith: pass either `search` or `updateSearch`, not both.");
  }
  if ("search" in opts) {
    out.search = encoders.serializeSearch(opts.search);
  } else if ("updateSearch" in opts) {
    const updater = opts.updateSearch;
    delete out.updateSearch;
    out.search = (prev) => encoders.serializeSearch(updater(encoders.parseSearch(prev)));
  }
  return out;
}

export function useParams_(from) {
  return useParams({ from });
}

export function useOptionalParams_(nothing, just, from) {
  const match = useMatch({ from, shouldThrow: false });
  const params = match ? match.params : null;
  return useMemo(() => (params === null ? nothing : just(params)), [nothing, just, params]);
}

export function useSearch_(decode, from) {
  return useDecoded(decode, from, useSearch({ from }));
}

export function useOptionalSearch_(decode, from) {
  const match = useMatch({ from, shouldThrow: false });
  return useDecoded(decode, from, match ? match.search : null);
}

export function useRouteContext_(decode, from) {
  return useDecoded(decode, from, useRouteContext({ from }));
}

export function useOptionalRouteContext_(decode, from) {
  const match = useMatch({ from, shouldThrow: false });
  return useDecoded(decode, from, match ? match.context : null);
}

export function useLoaderData_(decode, from) {
  return useDecoded(decode, from, useLoaderData({ from }));
}

export function useNavigate_() {
  return useNavigate();
}

export function navigateWith_(encoders, nav, opts) {
  return nav(encodeNavOpts(encoders, opts));
}

export function useLocation_() {
  return useLocation();
}

export function useRouterState_(idle, pending) {
  const state = useRouterState({
    select: (s) => ({
      status: s.status,
      isLoading: s.isLoading,
      location: s.location,
    }),
    structuralSharing: true,
  });
  return useMemo(
    () => ({
      status: state.status === "pending" ? pending : idle,
      isLoading: Boolean(state.isLoading),
      location: state.location,
    }),
    [state.status, state.isLoading, state.location, idle, pending]
  );
}

export function useBlocker_(idle, mkBlocked, cfg) {
  const shouldBlockRef = useRef(cfg.shouldBlock);
  useEffect(() => {
    shouldBlockRef.current = cfg.shouldBlock;
  }, [cfg.shouldBlock]);
  const shouldBlockFn = useCallback(
    ({ current, next, action }) =>
      shouldBlockRef.current({
        currentPathname: current?.pathname ?? "",
        nextPathname: next?.pathname ?? "",
        action: String(action ?? ""),
      })(),
    []
  );
  const blocker = useBlocker({
    shouldBlockFn,
    enableBeforeUnload: cfg.enableBeforeUnload,
    disabled: cfg.disabled,
    withResolver: true,
  });
  const status = blocker.status;
  const currentPathname = blocker.current?.pathname ?? "";
  const nextPathname = blocker.next?.pathname ?? "";
  const action = String(blocker.action ?? "");
  const proceed = blocker.proceed;
  const reset = blocker.reset;
  return useMemo(() => {
    if (status === "blocked") {
      return mkBlocked({
        currentPathname,
        nextPathname,
        action,
        proceed: () => proceed?.(),
        reset: () => reset?.(),
      });
    }
    return idle;
  }, [status, currentPathname, nextPathname, action, proceed, reset, idle, mkBlocked]);
}

export function useMatchRoute_() {
  return useMatchRoute();
}

export function matchRoute_(matcher, opts) {
  const res = matcher(opts);
  return res === false ? null : res;
}

export function useLocalization_(fromRaw) {
  const location = useLocation();
  const router = useRouter();
  const context = router.options.context;
  const pathname = location.pathname;
  const searchStr = location.searchStr ?? "";
  const locales = context?.__psLocales;
  const code = locales?.currentCode() ?? null;
  const basepath = locales?.basepath() ?? "";
  return useMemo(
    () => fromRaw({ location: { pathname, searchStr }, context }),
    [fromRaw, pathname, searchStr, code, basepath, context]
  );
}

export function useCanGoBack_() {
  return useCanGoBack();
}

export function useHydrated_() {
  return useHydrated();
}

export function useRouter_() {
  return useRouter();
}

export function invalidateRouter_(router) {
  return router.invalidate();
}

export function invalidateRouterWith_(router, opts) {
  return router.invalidate(opts);
}

export function historyBack_(router) {
  router.history.back();
}

export function historyForward_(router) {
  router.history.forward();
}

export function historyGo_(router, n) {
  router.history.go(n);
}

export function preloadRouteWith_(encoders, router, opts) {
  return router.preloadRoute(encodeNavOpts(encoders, opts)).then(() => undefined);
}

export function clearCache_(router) {
  router.clearCache();
}
