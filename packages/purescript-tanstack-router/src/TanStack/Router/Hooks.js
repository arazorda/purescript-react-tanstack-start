import { useMemo } from "react";
import {
  useParams,
  useSearch,
  useRouteContext,
  useLoaderData,
  useMatch,
  useNavigate,
  useLocation,
  useCanGoBack,
  useHydrated,
  useRouter,
} from "@tanstack/react-router";

// Decoding gives a new object. Give components the same one until the data changes.
const useDecoded = (decode, from, raw) => useMemo(() => decode(raw), [from, raw]);

export function useParams_(from) {
  return useParams({ from });
}

export function useOptionalParams_(from) {
  const match = useMatch({ from, shouldThrow: false });
  return match ? match.params : null;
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

export function navigate_(nav, opts) {
  return nav(opts);
}

export function useLocation_() {
  return useLocation();
}

export function useLocalization_() {
  const location = useLocation();
  const router = useRouter();
  return { location, context: router.options.context };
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
