# Bitcoin Motor Miner

## Run it (needs Node.js 22.13 or newer and PostgreSQL 14 or newer)
1. Copy `.env.example` to `.env`; set DATABASE_URL, APP_KEY, ADMIN_EMAIL, ADMIN_PASSWORD (12+ characters).
2. `npm install`, then `npm start`
3. Users: http://localhost:3000  |  Admin: http://localhost:3000/admin

Without an email/SMS provider, verification codes print in the terminal (development only).
`npm test` runs the end-to-end checks with a stubbed price and stubbed PayPal. It creates and drops throwaway databases
on the server in TEST_DATABASE_URL (default `postgres://postgres:pg@127.0.0.1:5432/postgres`).

**Coming from the SQLite version:** on its first start against an empty Postgres, the app copies everything from DB_FILE
(default `data/bmm.db`) in one transaction. The file is only read; keep it as a backup.

## Simulated versus real money
- The motor's 1 BTC/second is a demonstration. It is stored separately and can never be withdrawn.
- Real balance exists only when your mining backend reports a payout you have actually received:

      POST /api/mining/payout
      x-timestamp: <milliseconds since 1970>
      x-signature: hex HMAC-SHA256(MINING_WEBHOOK_SECRET, timestamp + "." + rawBody)
      {"email":"user@example.com","sats":5000,"payoutId":"unique-pool-reference"}

  The app trusts this signed notice; it does not check the blockchain itself. Reconcile against your wallet.
- Withdrawals need the stages below. BTC is held at request time. KES/USD amounts are fixed
  at that moment, so you carry any price movement until payment.

## Withdrawal stages
Verified email AND phone, approved KYC, sufficient verified balance, method chosen, then:

Pending Verification (2FA or one-time code; cancelled after 10 minutes) → Under Review → Approved → Processing →
Successful or Failed. M-Pesa can also show Timed Out. Failed, Cancelled and Rejected return the funds.

- **Successful** is set only by the provider. There is no manual "mark successful", and screenshots are never an input.
- M-Pesa uses the B2C result callback, matched on reference and amount. A lost result becomes Timed Out and is checked
  with Daraja's Transaction Status query. A payment is never resent automatically.
- Daraja callbacks are not signed: keep MPESA_CALLBACK_TOKEN secret and set MPESA_CALLBACK_IPS.
- "Close as failed" returns funds without provider proof. Use it only after the M-Pesa portal shows no money left.

## M-Pesa B2C: sandbox first, then live
The app pays only the user's verified registered number (07, 01 or 254 format).

**You need:** a Daraja account and app, a B2C shortcode, an API initiator, and a public **https** address.

1. In `.env` set PUBLIC_URL, MPESA_ENV=sandbox, consumer key and secret, sandbox shortcode, initiator name and a long random
   MPESA_CALLBACK_TOKEN.
2. Create the security credential with Safaricom's sandbox certificate from the Daraja portal:
   `node scripts/security-credential.js SandboxCertificate.cer` and paste the output into MPESA_SECURITY_CREDENTIAL.
3. Start the app, register, verify email and phone, submit KYC and approve it in admin.
4. Give that user a TEST balance: `node --env-file=.env scripts/sandbox-credit.js you@example.com 500000`
5. Run each case on the sandbox and record the result:

| Case | Expected |
|---|---|
| Successful payment | Successful, receipt saved |
| Failed payment | Failed, funds returned once |
| Amount above user balance | Refused, nothing sent |
| Not a Safaricom format number | Refused, nothing sent |
| No result / queue timeout | Timed Out, funds held, status query settles it |
| Double submit or double approve | One payment |

6. **Go live** only after Safaricom grants production access: NODE_ENV=production, MPESA_ENV=production,
   MPESA_LIVE_APPROVED=yes, production keys, shortcode and certificate, MPESA_CALLBACK_IPS (from Safaricom), a NEW database,
   and a funded B2C utility account. The app refuses to start on a database holding sandbox test balances.
   Make one small real payment and match its receipt in the M-Pesa portal before opening to users.

**Charges and limits** are set in Admin → M-Pesa. No charge is applied until you enter one. Check your own tariff and limits
with Safaricom; the defaults (KES 10 to 150,000) are placeholders.

**Logo:** save the official M-Pesa logo file you are permitted to use as `public/mpesa-logo.png`. Until then a text label shows.

**HTTPS:** either set TLS_CERT and TLS_KEY, or run behind an HTTPS proxy with TRUST_PROXY=1 (needed for the IP allow list).

## Admin motor and direct send
- **Admin → Mining** has the same simulated motor. Its dollar value is illustrative and never becomes a balance.
- **Admin → M-Pesa → Send to M-Pesa** pays any Safaricom number from your business account, with no KYC or approval step.
  It needs ADMIN_TOTP_SECRET and a new 2FA code for every payment. Per-payment limits and the withdrawals pause apply;
  the daily user limit does not. It does not touch user balances or the ledger.

## Other payment methods

- **PayPal:** a business account with Payouts enabled.
- **Binance:** sends BTC from YOUR business account to the user's saved deposit address (API key with
  withdrawal permission and IP restriction). It is not an OAuth "Connect Binance" login.
- A payout with an unclear result stays Processing with funds held. It is never resent automatically.

## Before going live
- Get legal advice and any licence required. In Kenya, see the Virtual Asset Service Providers Act, 2025.
- Do not sell deposits, "motor upgrades" or returns based on the simulator. That would mislead users.
- Host behind HTTPS with NODE_ENV=production, back up the Postgres database, and keep APP_KEY safe (losing it loses encrypted data).
- Rate limits are in memory and by connecting IP; behind a reverse proxy, add limiting at the proxy.
- Have an independent security review.

## Not included yet
ID document and selfie upload (KYC is manual review of typed details), crypto withdrawals other than BTC,
referral bonuses, and multiple admin roles. Email addresses and names are stored unencrypted;
passwords are hashed; phone, ID data, payout destinations and 2FA keys are encrypted.
