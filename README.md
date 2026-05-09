# pastebin

A tiny pastebin running on **Netlify Edge Functions** + **Netlify Blobs**.

- `PUT /<path>` — store the request body (token-protected).
- `GET /<path>` — retrieve the body with the original `Content-Type`.
- `DELETE /<path>` — remove a paste (token-protected).

`<path>` can be any URL path, e.g. `/snippets/2024/note.md`.

## Setup

1. Set the auth tokens (comma-separated list of accepted bearer tokens):

   ```bash
   netlify env:set PASTEBIN_TOKENS "recipe:xxxxxxxx,another-token"
   ```

2. Deploys are automatic on push to `main` once the Netlify site is linked to
   the GitHub repo (`netlify init`).

## Usage

Replace `$URL` with your site (e.g. `https://your-site.netlify.app`) and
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

## Limits & behavior

- Max body size: 5 MiB (also bounded by Netlify Edge Function limits).
- Keys are validated to reject empty segments, `.`, `..`, and control
  characters. Max key length is 1024 chars.
- Responses set `Cache-Control: no-store`.
- No expiry: pastes live until explicitly DELETEd.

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
