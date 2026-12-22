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
          s.replace(/\{\$[A-Za-z0-9_]+\}|\$[A-Za-z0-9_]+|[^${]+/g, (part) =>
            part.startsWith("$") || part.startsWith("{$") ? "[^/]+" : escapeRegex(part)
          )
        );
      }
      return `/${escapeRegex(s)}`;
    })
    .join("");
  return new RegExp(`^${source}/?$`, "i");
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
    const code = prefixed.find((c) => pathname === `/${c}` || pathname.startsWith(`/${c}/`));
    return code ? { code, rest: pathname.slice(code.length + 1) || "/" } : null;
  };

  return (router, routePaths) => {
    const patterns = routePaths.map(([path, api]) => ({ pattern: pathPattern(path), api }));
    // An API route has one address in every language.
    const isApi = (pathname) => patterns.find((p) => p.pattern.test(pathname))?.api ?? false;

    const basepath = () => {
      const trimmed = (router.basepath ?? "").replace(/^\/+|\/+$/g, "");
      return trimmed ? `/${trimmed}` : "";
    };

    // Read the language from the address itself. It is the same on the server and in the
    // browser, and each server request has its own router.
    const currentCode = () => {
      const base = basepath();
      const pathname = router.history.location.pathname;
      const lowerPath = pathname.toLowerCase();
      const lowerBase = base.toLowerCase();
      const inBase = !base
        ? pathname
        : lowerPath === lowerBase
          ? "/"
          : lowerPath.startsWith(`${lowerBase}/`)
            ? pathname.slice(base.length)
            : pathname;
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
    return localization(raw.context, raw.location.pathname, raw.location.searchStr, true);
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
  // Router pathnames are decoded. The setter encodes them again.
  const url = withPathname("http://localhost", l.pathname);
  const pathname = url.pathname.replace(/\/+$/, "");
  return `${l.basepath}${prefix}${pathname}` || "/";
}
