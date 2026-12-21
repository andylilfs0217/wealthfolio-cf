# wealthfolio-cf Worker

A Cloudflare-native backend for Wealthfolio: Hono on Workers, D1, R2, and the
`portfolio-engine` crate compiled to Wasm. The existing `apps/frontend` web
build is served from Workers Static Assets and calls `/api/v1/*` here.

## Layout

- `src/index.ts`: routes. Unported `/api/v1/*` routes answer `501`.
- `src/auth.ts`: Cloudflare Access JWT check. It fails closed.
- `engine/`: Rust wrapper crate. Its JSON-string boundary keeps decimals lossless.
- `scripts/parity.mjs`: runs every engine scenario through the built `.wasm`.

## Setup

Requires Rust 1.99.1 with the `wasm32-unknown-unknown` target, `wasm-bindgen-cli`
0.2.130, Node 22 and pnpm.

```bash
npm install
npm run build:frontend
npm run build:wasm
cp .dev.vars.example .dev.vars
npm run dev
```

## Parity check

```bash
(cd engine && cargo test --release)
npm run build:wasm
npm run test:parity
```

`cargo test` checks that every scenario gives the same output through the JSON
boundary as the native engine. It also writes fixtures, which `test:parity`
replays through the `.wasm`.

## Deploy

1. Run `wrangler d1 create wealthfolio` and put the id in `wrangler.jsonc`.
2. Run `wrangler r2 bucket create wealthfolio-backups`.
3. Put the Worker behind a Cloudflare Access application.
4. Run `wrangler secret put ACCESS_TEAM_DOMAIN` and `wrangler secret put ACCESS_AUD`.
5. Run `npm run deploy`.
