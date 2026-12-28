# Bitcoin Motor Miner

## Current status: demonstration app, not a live mining or custody service

The application does not connect to ASICs, a mining-pool API, or a Bitcoin wallet/node. It does not generate or verify mining rewards. The motor controls are disabled, the legacy signed-payout endpoint cannot credit balances outside isolated tests, and in-app withdrawals are disabled. Historical ledger rows are not proof of on-chain funds or reserves. Do not use this app to accept deposits, promise returns, or operate real-money services.

The UI can still show indicative market prices. A displayed market rate is not a wallet balance, trade, or guaranteed conversion.

## Run locally

Requires Node.js 22.13 or newer; no packages to install.

1. Copy `.env.example` to `.env`; set a random APP_KEY and local admin credentials.
2. Run `npm start`.
3. Open http://localhost:3000 (admin: http://localhost:3000/admin).
4. Run `npm test` for isolated tests. Tests use mock providers and temporary databases; they do not mine or move real money.

Never put production credentials, private keys, or recovery phrases in source control or chat. `.env` and `data/` are excluded by `.gitignore`.

## Recommended non-custodial mining setup

The selected model is individual users' SHA-256 ASICs, each using its own mining-pool account and receiving payouts directly to a wallet they control. This site is intended to monitor activity only; it must not custody these rewards or describe them as app-held funds.

### Pool and ASIC

Braiins Pool is a candidate pool because its current official setup guide documents SHA-256 ASIC setup and Stratum V2/TLS connection options. ASICs connect to the pool directly; a browser app cannot start or stop them. Plain Stratum V1 is unencrypted and unauthenticated. Prefer Stratum V2, validated TLS, or the Braiins SV2 Proxy on the miner's local network.

- [Braiins Pool ASIC setup](https://academy.braiins.com/braiins-pool/btc-mining-setup)
- [Braiins connection security](https://academy.braiins.com/braiins-pool/connection-security)
- [Braiins rewards and payout rules](https://academy.braiins.com/braiins-pool/rewards-and-payouts)

The official Braiins pages reviewed on 2026-12-28 list a 2.5% pool fee, a 0.0002 BTC on-chain minimum payout, and a 0.0001 BTC fee for on-chain payouts below 0.005 BTC (payouts at or above 0.005 BTC are listed as free). Verify current pool terms and payout rules directly before connecting equipment. ASIC purchase/lease, electricity, cooling, internet, hosting, repairs, and any firmware costs are separate and vary by model and location.

**This project does not yet have a verified Braiins read-only telemetry adapter.** Pool API access, documented endpoints, per-worker accepted/rejected shares, uptime, hashrate, reward history, and payout records must be verified with the provider before such an adapter can be safely enabled. The site currently reports these values as unavailable and does not infer Bitcoin rewards from hashrate or session time.

### Wallet and blockchain verification

Each miner owner must create and secure their own Bitcoin wallet and configure its receiving address in the pool. Do not share a seed phrase or private key with this app. A wallet address alone does not prove that a user controls it and does not authorize the app to spend its funds.

Before showing wallet balances or transaction confirmations, the operator still needs a defined, tested read-only chain-data source, address ownership verification, confirmation policy, reorg handling, and privacy/retention rules. A self-hosted Bitcoin Core node is a possible source; its RPC must stay private and use watch-only access. See the [Bitcoin Core RPC reference](https://developer.bitcoin.org/reference/rpc/). This application does not yet connect to Bitcoin Core or independently verify transactions.

### Prices and other providers

- **Market prices:** existing indicative BTC/USD sources are CoinGecko with Coinbase fallback; USD/KES uses open.er-api.com. Review current API terms, limits, availability, and caching rules before production use.
- **M-Pesa Daraja B2C, PayPal Payouts, and Binance withdrawals:** integration code exists, but this non-custodial model gives the app no authority over a user's pool-paid wallet funds. In-app cash-out is therefore disabled. Provider credentials and approval alone do not fund payouts or make user wallet assets available to this app.
- **Mining pool API, Bitcoin node/wallet observer, secure secret manager, production database, monitoring, and incident response:** not configured or included as hosted services.

## Production prerequisites and cost categories

Do not enable real-money operations based on this code alone. Before any production launch, obtain and validate:

1. ASIC hardware that mines SHA-256, with a profitability calculation based on purchase/hosting price, power draw, local electricity tariff, cooling, connectivity, uptime, and pool fees.
2. A pool account per miner and confirmed provider terms/API access. Start with low-value test workers; independently reconcile pool payout records with on-chain transactions.
3. User-controlled wallets and a read-only Bitcoin data service; no private keys or seed phrases in the app.
4. A production architecture with managed secrets, hardened hosting, TLS, backups and restore drills, monitoring, alerting, rate limits, privacy controls, and an independent security review. The current single-process server and SQLite database are not a complete production financial platform.
5. Kenyan legal and tax advice on the exact activity, including mining, user-facing pool/account services, KYC/AML, consumer protection, data protection, and any fiat or virtual-asset services. Counsel should assess the Virtual Asset Service Providers Act, 2025 and applicable regulations and consult the relevant Kenyan authorities. No licensing determination is made here.

Costs are provider- and jurisdiction-dependent. Budget separately for ASICs/hosting/electricity, pool fees and payout fees, wallet/node infrastructure, application hosting and security, legal/compliance advice and any required licensing, and the fees/float/approvals required by any future fiat payout provider. Licensing and professional-service fees cannot be estimated from this repository; get current written quotes and legal advice.

## Existing safeguards and limitations

- Login, registration, KYC workflow, encrypted sensitive fields, and an append-only hash-chained historical ledger are implemented, but this is not a security or compliance certification.
- The test-only payout path is a mock seam, not a production pool or blockchain verifier.
- Provider success is not inferred from an API request being accepted; existing withdrawal history records are historical.
- The app does not provide legal, investment, mining-profitability, or tax advice.
