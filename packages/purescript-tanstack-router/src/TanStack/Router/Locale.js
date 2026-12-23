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

// Cache compiled route-path regexes across per-request `getRouter()` calls.
const compiledRoutePathsCache = new WeakMap();

function getCompiledRoutePaths(routePaths) {
  let cached = compiledRoutePathsCache.get(routePaths);
  if (cached) return cached;
  let lastApiIndex = -1;
  const patterns = new Array(routePaths.length);
  for (let i = 0; i < routePaths.length; i++) {
    const [routePath, api] = routePaths[i];
    patterns[i] = { pattern: pathPattern(routePath), api };
    if (api) lastApiIndex = i;
  }
  cached = { patterns, lastApiIndex };
  compiledRoutePathsCache.set(routePaths, cached);
  return cached;
}

export function installLocales_({ default: defaultCode, prefixed }) {
  const codes = [defaultCode, ...prefixed];
  for (const code of codes) {
    if (!/^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/.test(code)) {
      throw new Error(`Invalid locale code ${JSON.stringify(code)}. Use a language tag such as "en" or "pt-BR".`);
    }
  }
  if (new Set(codes).size !== codes.length) {
    throw new Error(`Locale codes must be unique: ${codes.join(", ")}`);
  }

  const split = (pathname) => {
    if (pathname.charCodeAt(0) !== 47) return null;
    for (let i = 0; i < prefixed.length; i++) {
      const c = prefixed[i];
      const end = c.length + 1;
      if (pathname.startsWith(c, 1) && (pathname.length === end || pathname.charCodeAt(end) === 47)) {
        return { code: c, rest: pathname.length === end ? "/" : pathname.slice(end) };
      }
    }
    return null;
  };

  return (router, routePaths) => {
    const { patterns, lastApiIndex } = getCompiledRoutePaths(routePaths);
    // An API route has one address in every language.
    const isApi = (pathname) => {
      for (let i = 0; i <= lastApiIndex; i++) {
        if (patterns[i].pattern.test(pathname)) return patterns[i].api;
      }
      return false;
    };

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

export function localizationCode_(l) {
  return l.code;
}

export function localizationSearch_(l) {
  return l.search;
}

export function localizationFound_(l) {
  return l.found;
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
