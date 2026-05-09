# pastebin

A tiny pastebin running on **Netlify Edge Functions** + **Netlify Blobs**.
Live at <https://skn0tt-pastebin.netlify.app>.

- `PUT /<path>` — store the request body (token-protected).
- `GET /<path>` — retrieve the body with the original `Content-Type`.
- `DELETE /<path>` — remove a paste (token-protected).

`<path>` can be any URL path, e.g. `/snippets/2024/note.md`.

## Usage

Replace `$URL` with your site (e.g. `https://skn0tt-pastebin.netlify.app`) and
`$TOKEN` with one of the configured bearer tokens.

### PUT

```bash
curl -X PUT "$URL/hello.txt" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: text/plain; charset=utf-8" \
  --data-binary "hello world"
```

`201 Created` on first write, `200 OK` on overwrite.

### GET

```bash
curl -i "$URL/hello.txt"
```

Returns `200` with the body and the original `Content-Type`. `404` if the key
doesn't exist.

### DELETE

```bash
curl -X DELETE "$URL/hello.txt" \
  -H "Authorization: Bearer $TOKEN"
```

`204 No Content` on success, `404` if the key doesn't exist.

## How it works

The whole thing is a single **Netlify Edge Function** mounted on `/*`, talking
to a single **Netlify Blobs** store. There is no origin, no database, no
serverless cold-start tier — every request hits the edge runtime directly.

```
                ┌─────────────────────────────────────────┐
                │          Netlify Edge (Deno)            │
client ──HTTP──▶│ pastebin.ts  (path = "/*")              │
                │   ├─ method dispatch (GET/PUT/DELETE)   │
                │   ├─ key validation                     │
                │   ├─ Bearer-token auth (PUT/DELETE)     │
                │   └─ getStore("pastebin") ─────────────┐│
                └────────────────────────────────────────┼┘
                                                         ▼
                                              ┌──────────────────┐
                                              │ Netlify Blobs    │
                                              │  store: pastebin │
                                              │   key  → bytes   │
                                              │       + metadata │
                                              │         (CT)     │
                                              └──────────────────┘
```

### Routing

`netlify/edge-functions/pastebin.ts` exports
`export const config = { path: "/*" }`. Netlify's bundler reads that at deploy
time and registers the function for every URL on the site, so there is no
explicit `[[redirects]]` block needed. The URL pathname (with leading `/`
stripped) becomes the **blob key** — that's why you can use any nested path
like `/foo/bar/baz`, no DB tables to set up.

### Auth

The env var `PASTEBIN_TOKENS` holds a comma-separated list of accepted bearer
tokens. On PUT/DELETE the function:

1. Reads `Authorization: Bearer <token>`.
2. Compares against each configured token using a constant-time string
   comparison (so timing doesn't leak which character matched).

GET requires no auth. If `PASTEBIN_TOKENS` is unset, all writes return `503` —
the function refuses to operate in misconfigured mode rather than silently
accepting everything.

### PUT semantics

- Body is read once via `request.arrayBuffer()`. Capped at 5 MiB; bigger
  payloads return `413` (Netlify's edge limits would also reject them).
- Only `Content-Type` from the request is preserved. It's stored in the
  blob's `metadata` field — Netlify Blobs lets you attach arbitrary JSON
  alongside the bytes, perfect for this.
- We do a `getMetadata(key)` first to detect whether this is an overwrite, so
  we can return `201 Created` vs `200 OK` correctly. The actual write is
  `store.set(key, body, { metadata: { contentType } })`.

### GET semantics

- `store.getWithMetadata(key, { type: "stream" })` fetches both the bytes and
  the metadata in one round trip. Streaming type means we don't buffer the
  full body in memory at the edge — it's piped straight back to the client.
- Missing key → `404`.
- Found → `200`, with `Content-Type` restored from metadata (defaulting to
  `application/octet-stream` if for some reason it's missing) and
  `Cache-Control: no-store` to prevent the CDN from caching mutable keys.

### DELETE semantics

Token-protected, looks up via `getMetadata` first (so we can return `404`
distinctly from `204`), then calls `store.delete(key)`.

### Key validation

Keys are URL-decoded path segments. We reject:

- Empty keys (the root `/` returns a help page instead).
- Keys longer than 1024 chars.
- Path segments that are empty, `.`, or `..` — these aren't dangerous for
  Blobs (it's a flat key-value store, not a filesystem) but they make for
  confusing URLs and round-trip oddly.
- Control characters (`< 0x20` and `0x7f`).

### Deploy pipeline

The Netlify project is linked to this GitHub repo via `netlify init`.
Pushing to `main` triggers a CI build on Netlify's infrastructure which
bundles the edge function and rolls it out atomically.

> **Note**: `netlify deploy --build --prod` from the CLI did *not* activate
> the edge function in our testing — it uploaded zero assets. Only the
> git-triggered CI build wires routing correctly. Always ship via
> `git push`.

### What we *don't* do

- **No TTL / expiry.** Netlify Blobs has no native expiry, and lazy expiry
  via metadata wasn't worth the complexity for this toy. Pastes live until
  explicitly DELETEd.
- **No listing API.** You need to remember the path you PUT to.
- **No rate limiting.** Netlify's platform-level protections are it.

## Setup (forking your own)

1. Fork the repo, `npm install`.
2. `netlify init` and link to a Netlify site.
3. Set the auth tokens:

   ```bash
   netlify env:set PASTEBIN_TOKENS "recipe:xxxxxxxx,another-token"
   ```

4. `git push` triggers the first deploy.

## Local development

```bash
npm install
PASTEBIN_TOKENS="dev-token" npx netlify dev
```

Then in another shell:

```bash
curl -X PUT http://localhost:8888/hi -H "Authorization: Bearer dev-token" -d "hello"
curl http://localhost:8888/hi
```

## File layout

```
netlify.toml                    # publish dir + edge_functions dir
netlify/edge-functions/
  pastebin.ts                   # the entire backend
public/.gitkeep                 # placeholder publish dir (we serve nothing static)
package.json                    # devDeps for typecheck only
tsconfig.json
README.md
```
