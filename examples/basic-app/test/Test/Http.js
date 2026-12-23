import { redirect, notFound } from "@tanstack/react-router";

// The unit suite runs outside Vite. Model TanStack's compiled server callback
// and its native control-flow signals at the request boundary.
export const middleware = {
  options: {
    server: async ({ request, next }) => {
      if (request.headers.has("x-block")) return new Response("blocked", { status: 403 });
      if (request.headers.has("x-redir")) throw redirect({ href: "/login" });
      if (request.headers.has("x-nf")) throw notFound();
      return next({ context: { fromMw: "mw-ok" } });
    },
  },
};
export const immutableNext = () => ({ response: Response.redirect("https://example.com/", 302) });
export const cancel = (stream) => () => stream.cancel("client-gone");
