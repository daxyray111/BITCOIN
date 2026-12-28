# Bitcoin Motor Miner

## Current status: not a live mining, wallet, or custody service

This application does not connect to ASICs, a mining-pool API, a Bitcoin wallet, or a Bitcoin node. It does not generate or verify mining rewards. The motor controls are disabled, the legacy signed-payout endpoint cannot credit balances outside isolated tests, and in-app withdrawals and administrator-initiated sends are disabled in production. Historical ledger rows and payment records are not proof of on-chain funds or reserves. Do not use this app to accept deposits, promise returns, or operate real-money services.

The site can show indicative market prices. A displayed market rate is not a wallet balance, trade, or guaranteed conversion.

## Run locally

Requires Node.js 22.13 or newer and PostgreSQL 14 or newer.

1. Copy `.env.example` to `.env`; set `DATABASE_URL`, a random `APP_KEY`, `ADMIN_EMAIL`, and a strong `ADMIN_PASSWORD` (12+ characters).
2. Run `npm install`, then `npm start`.
3. Open http://localhost:3000 (admin: http://localhost:3000/admin).
4. Run `npm test` for isolated tests. Tests use mock providers and temporary databases; they do not mine or move real money. Set `TEST_DATABASE_URL` if the test database is not `postgres://postgres:pg@127.0.0.1:5432/postgres`.

Without an email/SMS provider, verification codes print in the terminal during development only.

### Migrating from the SQLite version

On its first start against an empty PostgreSQL database, the app copies the existing SQLite database from `DB_FILE` (default: `data/bmm.db`) in a transaction. The SQLite file is read only; keep it as a backup. Review the migration output and verify the resulting database before using the app.

Never put production credentials, private keys, or recovery phrases in source control or chat. `.env` and `data/` are excluded by `.gitignore`.

## Non-custodial mining model and limitations

The selected model is individual users' SHA-256 ASICs, each using its own mining-pool account and receiving payouts directly to a wallet they control. ASICs connect to a pool directly; a browser app cannot start or stop them. This site is intended to monitor activity only and must not custody these rewards or describe them as app-held funds.

Braiins Pool is a candidate pool because its official setup guide documents SHA-256 ASIC setup and Stratum V2/TLS connection options. Verify current fees, payout thresholds, supported telemetry, API access, and terms directly with the provider before connecting equipment:

- [Braiins Pool ASIC setup](https://academy.braiins.com/braiins-pool/btc-mining-setup)
- [Braiins connection security](https://academy.braiins.com/braiins-pool/connection-security)
- [Braiins rewards and payout rules](https://academy.braiins.com/braiins-pool/rewards-and-payouts)

This project does not have a verified Braiins read-only telemetry adapter. Pool API access, documented endpoints, per-worker accepted/rejected shares, uptime, hashrate, reward history, and payout records must be verified before an adapter can be safely enabled. The site reports this data as unavailable and does not infer Bitcoin rewards from hashrate or session time.

Each miner owner must create and secure their own Bitcoin wallet and configure its receiving address in the pool. Do not share a seed phrase or private key with this app. A wallet address alone does not prove that a user controls it or authorize this app to spend its funds.

Before displaying wallet balances or transaction confirmations, the operator still needs a defined, tested read-only chain-data source, address ownership verification, confirmation policy, reorg handling, and privacy/retention rules. A self-hosted Bitcoin Core node is one possible source; its RPC must stay private and use watch-only access. See the [Bitcoin Core RPC reference](https://developer.bitcoin.org/reference/rpc/). This application does not connect to Bitcoin Core or independently verify transactions.

## Market data and payment integrations

- **Market prices:** existing indicative BTC/USD sources use CoinGecko with Coinbase fallback; USD/KES uses open.er-api.com. Review current API terms, limits, availability, and caching rules before production use.
- **M-Pesa Daraja B2C, PayPal Payouts, and Binance withdrawals:** integration code and historical records may remain in the project, but user cash-outs are disabled. In the selected non-custodial model, the app has no authority over pool-paid wallet funds. Provider credentials and approval alone do not fund payouts or make user wallet assets available to this app.
- **Administrator M-Pesa sends:** disabled. Legacy send records and provider status reconciliation are retained only for historical audit.
- **Mining pool API, Bitcoin node/wallet observer, secure secret manager, production monitoring, and incident response:** not configured or included as hosted services.

## Production prerequisites and cost categories

Do not enable real-money operations based on this code alone. Before any production launch, obtain and validate:

1. SHA-256 ASIC hardware and a profitability estimate based on equipment and hosting costs, power draw, local electricity tariffs, cooling, connectivity, uptime, pool fees, and payout fees.
2. A pool account per miner and confirmed provider terms/API access. Independently reconcile pool payout records with on-chain transactions.
3. User-controlled wallets and a read-only Bitcoin data service; no private keys or seed phrases in the app.
4. A production architecture with managed secrets, hardened hosting, TLS, backups and restore drills, monitoring, alerting, rate limits, privacy controls, and an independent security review. The current single-process server and PostgreSQL database are not a complete production financial platform.
5. Kenyan legal and tax advice on the exact activity, including mining, user-facing pool/account services, KYC/AML, consumer protection, data protection, and any fiat or virtual-asset services. Counsel should assess the Virtual Asset Service Providers Act, 2025 and applicable regulations and consult the relevant Kenyan authorities. No licensing determination is made here.
6. Written confirmation of any required provider onboarding, licensing, production approvals, fees, payout limits, and operational float. M-Pesa, PayPal, and Binance production access is not enabled for user cash-outs in this app.

Costs depend on providers and jurisdiction. Budget separately for ASICs/hosting/electricity, pool and payout fees, wallet/node infrastructure, application hosting and security, legal/compliance advice and any required licensing, and any future payment-provider fees or float. Obtain current written quotes; licensing and professional-service fees cannot be estimated from this repository.

## Existing safeguards and limitations

- Login, registration, encrypted sensitive fields, KYC workflow, and an append-only hash-chained historical ledger are implemented, but this is not a security or compliance certification.
- The test-only payout path is a mock seam, not a production pool or blockchain verifier.
- Provider success is not inferred from an API request being accepted; legacy records are historical and must be reconciled with provider evidence.
- The app does not provide legal, investment, mining-profitability, or tax advice.
