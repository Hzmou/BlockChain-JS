# Wallet Management Integration Plan

## Branch

```bash
git switch -c feat/wallet-management
```

Create this branch from the updated `main` after merging the PostgreSQL
integration work.

## Goal

Add multi-wallet management to the browser dashboard and let users select the
sender wallet for a transaction. Persist public wallet information in
PostgreSQL while keeping private keys in the browser.

This plan builds on the database-backed API and repository layer. It does not
implement user accounts or server-side wallet custody. The separate
security-focused encrypted backup and recovery workflow is documented in
[`WALLET_RECOVERY_PLAN.md`](./WALLET_RECOVERY_PLAN.md).

## Agreed Security and Storage Boundaries

- The browser creates and holds the wallet's private key.
- The private key must never be sent to the server, written to PostgreSQL,
  included in a URL, logged, or rendered in the UI.
- The browser sends the public key and derived public address to the API for
  registration.
- PostgreSQL stores public wallet information only. Keep the existing public
  address field and add the public key to the wallet record; do not add a
  private-key column.
- Private keys remain in browser memory for the active page session. Do not
  add plaintext `localStorage` or IndexedDB persistence. Users can preserve
  access across sessions only by exporting and safely storing an encrypted
  backup file.
- Wallets registered in PostgreSQL do not provide signing or recovery by
  themselves. After a reload, the user must create a new wallet or restore one
  from an encrypted backup using its passphrase. See
  [`WALLET_RECOVERY_PLAN.md`](./WALLET_RECOVERY_PLAN.md) for the recovery
  workflow and limitations.
- The wallet selector must only offer wallets available in the current
  browser session. Do not treat an arbitrary typed address as proof that the
  user can authorize transactions from it.

## Current State

- `public/browser-wallet.mjs` generates a browser-compatible secp256k1 wallet
  and signs transactions without sending its private key. It can also restore
  a wallet from decrypted key bytes after verifying its public address.
- `public/app.js` keeps multiple wallets in the current page session, supports
  sender selection, and handles encrypted backup export and restore.
- `public/wallet-backup.mjs` validates versioned backup files and encrypts or
  decrypts private-key bytes in the browser using Web Crypto and scrypt.
- `wallets` in PostgreSQL stores public addresses and public keys only.
  `POST /api/wallets` validates their correspondence and accepts repeated
  registration of the same public wallet.
- Restored wallets are added to the browser session only after public
  registration succeeds. Reloading still clears session keys; users need the
  backup file and passphrase to restore them.

## Scope

### Included

- Store a wallet's public key alongside its public address in PostgreSQL.
- Register a wallet's public data through an API endpoint after browser-side
  creation.
- Manage multiple wallets in the browser session and select the active sender.
- Sign transactions using the selected sender wallet.
- Export and restore wallets using the separate browser-only encrypted backup
  workflow.
- Keep recipient entry, transaction submission, mining, balance lookup, and
  pending-list refresh working with the selected wallet.
- Add repository, API, browser, and PostgreSQL integration tests.
- Document that public wallet records persist but signing keys do not.

### Not included

- User accounts, login, wallet ownership, or per-user authorization.
- Sending, storing, logging, or rendering private keys on the server.
- Plaintext private-key persistence in browser storage.
- Encrypted browser vaults, recovery phrases, or automatic browser-storage
  persistence.
- A server-side wallet-custody service.
- A production security audit or production financial guarantees.

## API and Data Contract

Add a public wallet registration endpoint:

```text
POST /api/wallets
```

Request:

```json
{
  "address": "64-character-derived-address",
  "publicKey": "SPKI PEM public key"
}
```

The server must derive the address from the supplied public key and reject a
request if it does not match the supplied address. Only the address and public
key are persisted. Do not echo unrelated fields such as `privateKey`.

The database has no user identity or wallet ownership model. Do not introduce
an API that exposes an unscoped global wallet directory as a substitute for
the browser's session wallet list. The browser manages its session wallets
locally; PostgreSQL is the public-record registry.

## Implementation Steps

### Phase 1: Persist public wallet keys

1. Add a versioned SQL migration adding a non-null `public_key` column to
   `wallets`.
2. Decide migration behavior for existing address-only rows. Since no public
   key can be reconstructed from an address, preserve existing rows with a
   nullable column during rollout, or explicitly require a clean development
   database. Do not fabricate public keys. Make the final nullability decision
   explicit in the migration and tests.
3. Update `WalletRepository.createWallet`, `findWalletByAddress`, and
   `listWallets` to persist and return public keys.
4. Validate public key/address consistency in the service or API boundary
   using the existing `Wallet.addressFromPublicKey` helper.
5. Preserve parameterized SQL and the repository's existing error-wrapping
   behavior.

### Phase 2: Add wallet registration API

1. Add `POST /api/wallets` to `server.js`.
2. Validate the JSON object, public-key field, and 64-character lowercase
   hexadecimal address.
3. Derive the address from the public key and reject mismatches.
4. Persist the public wallet record using `WalletRepository`.
5. Return only public wallet data and a clear success response.
6. Map invalid requests and duplicate registration to consistent JSON errors.
7. Ensure a `privateKey` field in a request is ignored and never persisted,
   logged, or returned.

### Phase 3: Manage multiple browser-session wallets

1. Replace the single `browserWallet` variable with a session-only collection
   keyed by public address and an active-wallet identifier.
2. When creating a wallet, generate the keypair in the browser and submit only
   its public key and address to `POST /api/wallets`.
3. Add a wallet selector to the dashboard. Show public addresses (and an
   optional user-provided display label if explicitly included in scope), not
   private keys.
4. Add, select, and switch between wallets without replacing unrelated
   session wallets.
5. Define and test failure behavior: if public registration fails, show the
   error and do not claim the wallet has been registered. Keep any local
   in-memory keypair session-only and provide a clear retry path or discard
   it.
6. Update balance lookup and the miner address from the selected wallet,
   while allowing balance lookup for a manually entered public address if
   that existing workflow is retained.

### Phase 4: Select the transaction sender

1. Add an explicit **Sender wallet** selector populated only by wallets
   available in the browser session.
2. Keep the recipient as a separate address input.
3. Sign using the selected sender wallet's private key in the browser.
4. Submit the signed transaction through the existing transaction API without
   changing its request or response contract.
5. Refresh pending transactions, chain data, and the selected sender's balance
   after submission and mining.
6. Display actionable errors when there is no active wallet, registration
   failed, the recipient is invalid, the amount is invalid, or the sender has
   insufficient balance.

### Phase 5: Regression and security verification

1. Add unit tests for browser wallet registration payloads, wallet collection
   behavior, active-wallet switching, and signing with the selected sender.
2. Add repository tests for storing and retrieving public keys, uniqueness,
   and invalid address/key associations.
3. Add API tests for successful registration, malformed input, mismatched
   public key/address, duplicate records, and private-key non-disclosure.
4. Extend transaction-flow tests to prove the selected sender signs and
   submits the transaction, and the API rejects a transaction signed by a
   different key.
5. Add or extend opt-in PostgreSQL integration tests using only a dedicated
   migrated `TEST_DATABASE_URL`.
6. Verify that database contents contain no private-key field or value.
7. Verify wallet switching, balance refresh, transaction submission, mining,
   pending refresh, and browser reload behavior manually.
8. Run the existing suite and frontend build:

   ```bash
   npm test
   npm run build:client
   git diff --check
   ```

### Phase 6: Documentation and handoff

1. Update `README.md` with wallet registration, sender selection, encrypted
   backup export/import instructions, the file/passphrase lifecycle, and
   recovery limitations.
2. Explain that PostgreSQL stores public wallet information only.
3. Explain that private keys are not recoverable from the public database
   after reload and point to the encrypted-recovery workflow.
4. Review the final diff for secrets, unrelated changes, and accidental
   private-key persistence.

## Acceptance Criteria

- A browser user can create multiple wallets in one session and switch the
  selected wallet.
- A new wallet's public key and derived address are stored in PostgreSQL.
- A mismatched address/public key pair is rejected.
- A transaction's sender is the selected wallet, and its signature verifies.
- The recipient remains independently selectable.
- Mining rewards and balance lookups use the intended selected address.
- Pending transactions refresh after submission and mining.
- Private keys never leave the browser and are absent from API responses,
  server logs, and PostgreSQL.
- Existing API behavior and frontend workflows continue to pass regression
  tests.
- The README accurately documents persistence and recovery limitations.

## Risks and Decisions

- **Existing wallet rows:** Existing rows contain addresses only. The migration
  must not invent public keys; choose a safe nullable/backfill strategy before
  enforcing `NOT NULL`.
- **No ownership model:** Public wallet registration is not authentication.
  Until accounts are designed, a registered public key does not prove a
  particular browser user owns the corresponding private key.
- **Session loss:** Browser-memory keys disappear when the page is reloaded or
  closed. A wallet can be restored only from its encrypted backup and
  passphrase; there is no server-side recovery path.
- **Registration failure:** The UI must not imply a wallet is registered if
  the API write failed. The private key remains local regardless of the
  registration result.
- **Security scope:** This is an educational wallet workflow. Do not describe
  it as production-safe custody.

## Suggested Pull Request Checklist

- [ ] Public-key migration handles existing wallet records safely.
- [ ] Wallet repository persists public keys but never private keys.
- [ ] Registration API validates public-key/address correspondence.
- [ ] Dashboard supports multiple session wallets and active-sender selection.
- [ ] Transactions are signed by the selected sender.
- [ ] Browser and API regression tests pass.
- [ ] Dedicated PostgreSQL integration tests pass.
- [ ] Frontend build and `git diff --check` pass.
- [ ] README documents public-key persistence and private-key limitations.
