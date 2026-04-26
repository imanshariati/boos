export const config = { runtime: "edge" };

const TARGET_BASE = (process.env.TARGET_DOMAIN || "").replace(/\/$/, "");

// Seconds to cache at the Edge CDN for cacheable GET/HEAD responses.
// Set via env, e.g. EDGE_CACHE_TTL=60
const EDGE_CACHE_TTL = parseInt(process.env.EDGE_CACHE_TTL || "0", 10);

const STRIP_REQ = new Set([
  "host",
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "forwarded",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-forwarded-port",
]);

const CACHEABLE_STATUS = new Set([200, 204, 301, 308, 404]);

export default async function handler(req) {
  if (!TARGET_BASE) {
    return new Response("Misconfigured: TARGET_DOMAIN is not set", { status: 500 });
  }

  try {
    const pathStart = req.url.indexOf("/", 8);
    const targetUrl =
      pathStart === -1 ? TARGET_BASE + "/" : TARGET_BASE + req.url.slice(pathStart);

    const out = new Headers();
    let clientIp = null;

    for (const [k, v] of req.headers) {
      const kl = k.toLowerCase();
      if (STRIP_REQ.has(kl)) continue;
      if (kl.startsWith("x-vercel-")) continue;
      if (kl === "x-real-ip") { clientIp = v; continue; }
      if (kl === "x-forwarded-for") { if (!clientIp) clientIp = v; continue; }
      out.set(k, v);
    }
    if (clientIp) out.set("x-forwarded-for", clientIp);

    const method = req.method;
    const hasBody = method !== "GET" && method !== "HEAD";

    // For GET/HEAD we follow redirects internally so the client doesn't
    // trigger a second Edge Function invocation (saves Edge Requests).
    const redirect = method === "GET" || method === "HEAD" ? "follow" : "manual";

    const upstream = await fetch(targetUrl, {
      method,
      headers: out,
      body: hasBody ? req.body : undefined,
      redirect,
      ...(hasBody ? { duplex: "half" } : {}),
    });

    // If edge caching is enabled and the response looks cacheable,
    // inject CDN-Cache-Control so Vercel's Edge Network caches it.
    // This dramatically cuts Fast Origin Transfer and downstream traffic.
    if (
      EDGE_CACHE_TTL > 0 &&
      (method === "GET" || method === "HEAD") &&
      CACHEABLE_STATUS.has(upstream.status)
    ) {
      const h = upstream.headers;
      if (
        !h.has("cache-control") &&
        !h.has("cdn-cache-control") &&
        !h.has("vercel-cdn-cache-control")
      ) {
        const cc = `public, max-age=${EDGE_CACHE_TTL}, stale-while-revalidate=${EDGE_CACHE_TTL * 2}`;
        const newH = new Headers(h);
        newH.set("CDN-Cache-Control", cc);
        return new Response(upstream.body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers: newH,
        });
      }
    }

    // Return the raw upstream response directly. This preserves all headers
    // (including Set-Cookie) and streams without extra memory overhead.
    return upstream;
  } catch (err) {
    console.error("relay error:", err);
    return new Response("Bad Gateway: Tunnel Failed", { status: 502 });
  }
}
