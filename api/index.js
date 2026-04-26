/**
 * Vercel Edge Relay Optimized
 * - Reduces CPU usage (Edge Runtime)
 * - Minimizes Data Transfer (Header Stripping)
 * - Lowers Latency (Streaming)
 */

export const config = {
    runtime: 'edge',
};

// 1. Headers that MUST be removed (Hop-by-Hop / Proxy specific)
const STRIP_HEADERS = [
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
];

// 2. Headers that are safe to remove to save bandwidth (Junk)
const JUNK_HEADERS = [
    "user-agent",
    "accept-language",
    "sec-ch-ua",
    "sec-ch-ua-mobile",
    "sec-ch-ua-platform",
    "referer",
];

export default async function handler(req) {
    // Define your Germany server URL (Use Environment Variable for safety)
    const TARGET_URL_BASE = process.env.REMOTE_SERVER || "https://your-germany-server.com";

    const { method, headers, url, body } = req;
    const urlObj = new URL(url);
    const targetUrl = new URL(TARGET_URL_BASE);

    // Construct the target path (preserving original query params)
    const finalDestination = `${targetUrl.origin}${urlObj.pathname}${urlObj.search}`;

    // 3. Optimized Header Filtering Logic
    const filteredHeaders = new Headers();
    for (const [key, value] of headers.entries()) {
        const lowerKey = key.toLowerCase();

        // Skip if it's in our Strip or Junk lists
        if (STRIP_HEADERS.includes(lowerKey) || JUNK_HEADERS.includes(lowerKey)) {
            continue;
        }
        filteredHeaders.set(key, value);
    }

    // 4. Critical: Override the Host header to match the destination
    filteredHeaders.set("host", targetUrl.host);

    try {
        // 5. Use Streaming for both Request and Response
        const response = await fetch(finalDestination, {
            method,
            headers: filteredHeaders,
            body: (method !== 'GET' && method !== 'HEAD') ? body : undefined,
            // Required for Edge streaming
            duplex: 'half',
        });

        // 6. Return the response stream directly
        return new Response(response.body, {
            status: response.status,
            headers: response.headers,
        });

    } catch (error) {
        console.error("Relay Error:", error);
        return new Response(
            JSON.stringify({ error: "Relay failed", message: error.message }),
            { status: 502, headers: { 'content-type': 'application/json' } }
        );
    }
}