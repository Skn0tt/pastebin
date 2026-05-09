import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/edge-functions";

const STORE_NAME = "pastebin";
const MAX_BODY_BYTES = 5 * 1024 * 1024;

export default async (request: Request, _context: Context): Promise<Response> => {
  const url = new URL(request.url);
  const key = decodeURIComponent(url.pathname).replace(/^\/+/, "");

  switch (request.method) {
    case "GET":
      return handleGet(key);
    case "PUT":
      return handlePut(request, key);
    case "DELETE":
      return handleDelete(request, key);
    default:
      return new Response("Method Not Allowed", {
        status: 405,
        headers: { Allow: "GET, PUT, DELETE", "Content-Type": "text/plain; charset=utf-8" },
      });
  }
};

export const config = { path: "/*" };

function getStoreClient() {
  return getStore({ name: STORE_NAME, consistency: "strong" });
}

function getTokens(): string[] | null {
  const raw = Netlify.env.get("PASTEBIN_TOKENS");
  if (!raw) return null;
  const tokens = raw.split(",").map((t) => t.trim()).filter(Boolean);
  return tokens.length > 0 ? tokens : null;
}

type AuthResult = { ok: true } | { ok: false; status: number; message: string };

function checkAuth(request: Request): AuthResult {
  const tokens = getTokens();
  if (!tokens) {
    return {
      ok: false,
      status: 503,
      message: "Server misconfigured: PASTEBIN_TOKENS is not set.\n",
    };
  }
  const auth = request.headers.get("authorization") ?? "";
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m) return { ok: false, status: 401, message: "Missing bearer token.\n" };
  const provided = m[1].trim();
  let matched = false;
  for (const candidate of tokens) {
    if (constantTimeEqual(candidate, provided)) matched = true;
  }
  if (!matched) return { ok: false, status: 401, message: "Invalid token.\n" };
  return { ok: true };
}

function constantTimeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function validateKey(key: string): string | null {
  if (!key) return "Empty key.";
  if (key.length > 1024) return "Key too long (max 1024 chars).";
  if (key.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) {
    return "Invalid key: empty, '.' or '..' segments are not allowed.";
  }
  for (let i = 0; i < key.length; i++) {
    const code = key.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return "Invalid key: control characters are not allowed.";
  }
  return null;
}

function badRequest(msg: string): Response {
  return new Response(msg + "\n", {
    status: 400,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

function authError(auth: Extract<AuthResult, { ok: false }>): Response {
  return new Response(auth.message, {
    status: auth.status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

const ROOT_HELP =
  "pastebin\n" +
  "\n" +
  "  PUT    /<path>   store body  (Authorization: Bearer <token>)\n" +
  "  GET    /<path>   retrieve body with original Content-Type\n" +
  "  DELETE /<path>   remove      (Authorization: Bearer <token>)\n";

async function handleGet(key: string): Promise<Response> {
  if (!key) {
    return new Response(ROOT_HELP, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const keyErr = validateKey(key);
  if (keyErr) return badRequest(keyErr);

  const store = getStoreClient();
  const result = await store.getWithMetadata(key, { type: "stream" });
  if (!result || !result.data) {
    return new Response("Not Found.\n", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const contentType =
    (typeof result.metadata?.contentType === "string" && result.metadata.contentType) ||
    "application/octet-stream";

  return new Response(result.data as ReadableStream, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
    },
  });
}

async function handlePut(request: Request, key: string): Promise<Response> {
  const auth = checkAuth(request);
  if (!auth.ok) return authError(auth);

  const keyErr = validateKey(key);
  if (keyErr) return badRequest(keyErr);

  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_BODY_BYTES) {
    return new Response(`Payload Too Large (max ${MAX_BODY_BYTES} bytes).\n`, {
      status: 413,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const contentType = request.headers.get("content-type") ?? "application/octet-stream";
  const store = getStoreClient();

  const existed = (await store.getMetadata(key)) != null;
  await store.set(key, body, { metadata: { contentType } });

  return new Response(null, { status: existed ? 200 : 201 });
}

async function handleDelete(request: Request, key: string): Promise<Response> {
  const auth = checkAuth(request);
  if (!auth.ok) return authError(auth);

  const keyErr = validateKey(key);
  if (keyErr) return badRequest(keyErr);

  const store = getStoreClient();
  const existed = (await store.getMetadata(key)) != null;
  if (!existed) {
    return new Response("Not Found.\n", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  await store.delete(key);
  return new Response(null, { status: 204 });
}
