// Router context key. Route callbacks receive the router context, but no router.
const contextKey = "__psLocales";

function withPathname(url, pathname) {
  // Return a copy: the router still reads the URL it passed in.
  const next = new URL(url);
  next.pathname = pathname;
  return next;
}

// The router ignores case and a trailing slash.
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pathPattern(path) {
  const source = path
    .split("/")
    .filter(Boolean)
    .map((s) => {
      if (s === "$") return "(?:/.*)?";
      if (s.includes("$")) {
        return (
          "/" +
          s.replace(/\{\$[A-Za-z0-9_]+\}|\$[A-Za-z0-9_]+|[^${]+|./g, (part) =>
            part.startsWith("$") || part.startsWith("{$") ? "[^/]+" : escapeRegex(part)
          )
        );
      }
      return `/${escapeRegex(s)}`;
    })
    .join("");
  return new RegExp(`^${source}/?$`, "i");
}

// Share the matcher across per-request routers, never request state. Keep
// dynamic patterns in rank order. An exact match only has to compete with
// patterns ranked before it, including more specific mixed segments.
const compiledRoutePathsCache = new WeakMap();
const nonAscii = /[^\x00-\x7f]/;
const literalKey = (path) => path.toLowerCase().replace(/\/$/, "");

function getApiMatcher(routePaths) {
  const cached = compiledRoutePathsCache.get(routePaths);
  if (cached) return cached;
  const exact = new Map();
  const patterns = [];
  const lastApi = routePaths.findLastIndex(([, api]) => api);
  for (let i = 0; i <= lastApi; i++) {
    const [path, api] = routePaths[i];
    // JS /i and Unicode lowercasing differ. Preserve the regex for non-ASCII paths.
    if (path.includes("$") || nonAscii.test(path)) {
      patterns.push({ pattern: pathPattern(path), api });
    } else {
      const key = literalKey(path);
      if (!exact.has(key)) exact.set(key, { api, before: patterns.length });
    }
  }
  const isApi = (pathname) => {
    const hit = nonAscii.test(pathname) ? undefined : exact.get(literalKey(pathname));
    const end = hit?.before ?? patterns.length;
    for (let i = 0; i < end; i++) {
      if (patterns[i].pattern.test(pathname)) return patterns[i].api;
    }
    return hit?.api ?? false;
  };
  compiledRoutePathsCache.set(routePaths, isApi);
  return isApi;
}

export function installLocales_(split) {
  return (router, routePaths) => {
    const isApi = getApiMatcher(routePaths);

    let cachedRawBase = null;
    let cachedBase = "";
    let cachedLowerBase = "";
    const basepath = () => {
      const raw = router.basepath ?? "";
      if (raw !== cachedRawBase) {
        cachedRawBase = raw;
        const trimmed = raw.replace(/^\/+|\/+$/g, "");
        cachedBase = trimmed ? `/${trimmed}` : "";
        cachedLowerBase = cachedBase.toLowerCase();
      }
      return cachedBase;
    };

    // Read the language from the address itself. It is the same on the server and in the
    // browser, and each server request has its own router.
    const currentCode = () => {
      const base = basepath();
      const pathname = router.history.location.pathname;
      let inBase = pathname;
      if (base) {
        const lowerPath = pathname.toLowerCase();
        if (lowerPath === cachedLowerBase) {
          inBase = "/";
        } else if (lowerPath.startsWith(cachedLowerBase) && lowerPath.charCodeAt(cachedLowerBase.length) === 47) {
          inBase = pathname.slice(base.length);
        }
      }
      return split(inBase)?.code ?? null;
    };

    router.update({
      context: { ...router.options.context, [contextKey]: { currentCode, basepath } },
      rewrite: {
        input: ({ url }) => {
          const hit = split(url.pathname);
          return hit && !isApi(hit.rest) ? withPathname(url, hit.rest) : undefined;
        },
        output: ({ url }) => {
          const code = currentCode();
          const { pathname } = url;
          if (!code || isApi(pathname)) return undefined;
          // `/fr/api/x` keeps its prefix on input, so do not add another one here.
          const hit = split(pathname);
          if (hit && isApi(hit.rest)) return undefined;
          return withPathname(url, `/${code}${pathname === "/" ? "" : pathname}`);
        },
      },
    });
    return router;
  };
}

function localization(context, pathname, search, found) {
  const locales = context?.[contextKey];
  return {
    code: locales?.currentCode() ?? null,
    basepath: locales?.basepath() ?? "",
    pathname,
    search,
    found,
  };
}

// `beforeLoad` and `loader` receive a location. `head` and `headers` receive matches.
export function localizationFromRaw(raw) {
  if (raw?.location) {
    return localization(raw.context, raw.location.pathname, raw.location.searchStr ?? "", true);
  }
  const matches = raw?.matches ?? [];
  return localization(
    raw?.match?.context,
    matches.at(-1)?.pathname ?? "/",
    "",
    matches.every((m) => !m._notFound && m.status !== "notFound")
  );
}

export function localizedPath_(prefix, l) {
  // Router pathnames are decoded. Re-encode literal `%` and collapse leading slashes
  // so `//evil.com` can never become a protocol-relative open redirect.
  const safePath = String(l.pathname || "/").replace(/^\/+/, "/").replace(/%/g, "%25");
  const url = withPathname("http://localhost", safePath);
  const pathname = url.pathname.replace(/\/+$/, "");
  const out = `${l.basepath}${prefix}${pathname}` || "/";
  return out.replace(/^\/+/, "/");
}
