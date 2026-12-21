import {
  useParams,
  useSearch,
  useLoaderData,
  useNavigate,
  useLocation,
  useCanGoBack,
  useHydrated,
  useRouter,
} from "@tanstack/react-router";

export function useParams_(from) {
  return useParams({ from });
}

export function useSearch_(from) {
  return useSearch({ from });
}

export function useLoaderData_(from) {
  return useLoaderData({ from });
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
