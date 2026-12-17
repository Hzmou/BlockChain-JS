# Encrypted Wallet Backup and Recovery Plan

## Branch

```bash
git switch -c feature/encrypted-wallet-backup-recovery
```

Create this branch from the updated `main` after merging the wallet-management
branch.

## Goal

Let users export a browser wallet as a passphrase-protected backup file and
restore it in a later browser session. Encryption and decryption happen in the
browser. The server and PostgreSQL continue to handle public wallet data only.

## Current State

- `public/browser-wallet.mjs` creates browser wallets and signs transactions
  using an in-memory secp256k1 private key.
- `public/wallet-session.mjs` holds wallets for the active page session only.
- `POST /api/wallets` registers a public address and public key. It rejects
  duplicate wallet addresses.
- Reloading the page discards the private key. The public wallet record remains
  in PostgreSQL but cannot authorize a signature or recover the key.

## Security and Storage Boundaries

- Encrypt and decrypt private keys in the browser; never send a private key or
  backup passphrase to the server.
- Keep decrypted keys in page memory only. Do not persist plaintext keys or
  passphrases in PostgreSQL, URLs, logs, the DOM, `localStorage`, or
  `IndexedDB`.
- Export an encrypted backup file that the user saves and imports explicitly;
  do not create an automatic browser-storage backup.
- Store only public wallet address and public key in PostgreSQL. Do not add a
  private-key column, account system, or server-side wallet custody.
- Derive the public key and address from the decrypted private key during
  import, then verify them against the backup metadata. Do not trust metadata
  alone.
- The passphrase protects the backup file, not an already-unlocked wallet or a
  compromised browser session. Losing the backup or its passphrase means the
  wallet cannot be recovered.
- This feature does not provide production wallet custody or a production
  security guarantee.

## Scope

### Included

- A reviewed, versioned encrypted-backup format.
- Browser-side encryption and decryption using vetted cryptographic
  implementations.
- Encrypted file export and import with a user-supplied passphrase.
- Restoring the matching public key and address from a decrypted private key.
- Re-registering an already-known public wallet safely during restore.
- Unit, API, and browser validation for success and failure cases.
- Documentation of backup handling, passphrase loss, and security limitations.

### Not included

- Sending or storing private keys or passphrases on the server.
- Plaintext backup files or automatic plaintext browser persistence.
- Server-side password reset, account recovery, or wallet custody.
- Recovery phrases, cloud backup, multi-device synchronization, or user
  accounts.
- Guaranteeing key erasure from JavaScript memory after use.

## Implementation Phases

### Phase 1: Security design and backup format

1. Define the threat model, supported browsers, and behavior when a backup or
   passphrase is lost.
2. Select an actively maintained, reviewed encryption implementation and
   appropriate key-derivation function, algorithm, and parameters. Do not
   implement custom cryptography.
3. Define a versioned file format containing the format version, algorithm and
   KDF identifiers and parameters, random salt, random nonce/IV, ciphertext,
   and only the public metadata needed to validate the restored wallet.
4. Define input-size and parameter bounds so malformed files cannot trigger
   unbounded parsing or expensive derivation work.
5. Record the chosen algorithms, browser requirements, and security
   limitations in this plan before implementing encryption.

See [`WALLET_RECOVERY_SECURITY_DESIGN.md`](./WALLET_RECOVERY_SECURITY_DESIGN.md)
for the proposed threat model, version 1 backup envelope, and cryptographic
parameters to verify.

**Phase gate:** the format and cryptographic parameters are explicit, reviewed,
and testable before code is written.

### Phase 2: Browser backup and wallet restoration modules

1. Add `public/wallet-backup.mjs` for validating backup envelopes, encrypting
   private-key bytes, and decrypting valid backups.
2. Generate salts and nonces with a cryptographically secure random source.
   Authenticate the encrypted payload and reject malformed, unsupported, or
   tampered data.
3. Extend `public/browser-wallet.mjs` with a restoration function that
   validates private-key bytes and derives the wallet's public key and address.
4. Verify that derived public values match the backup metadata before exposing
   the wallet to the session.
5. Add focused tests in `test/wallet-backup.test.js` and
   `test/wallet-session.test.js` for round-trip recovery, invalid keys, and
   envelope validation.

### Phase 3: Safe API registration for restored wallets

1. Update `POST /api/wallets` so registering the same address/public-key pair
   is idempotent. Return a conflict when an existing address is associated with
   a different public key.
2. Use `WalletRepository.findWalletByAddress` to compare existing public data;
   preserve repository error handling and uniqueness guarantees.
3. Do not add a global wallet-list endpoint or expose private-key data.
4. Add API tests for first registration, repeated identical registration,
   conflicting public keys, and private-key non-disclosure.

### Phase 4: Dashboard export and import workflows

1. Update `public/index.html` with clear controls for exporting an encrypted
   backup and importing a backup file.
2. Update `public/app.js` to export a selected session wallet only after the
   user enters and confirms a passphrase. Download the versioned encrypted
   file and release any temporary object URL.
3. Add an import flow that parses and validates the file, decrypts it,
   reconstructs the wallet, verifies its public identity, registers its public
   data, and adds it to the session only after every step succeeds.
4. Do not add a wallet to the selectors after a wrong passphrase, malformed
   file, failed API registration, or identity mismatch.
5. Clear passphrase inputs and make a best-effort attempt to clear temporary
   byte arrays after completion or failure. Do not claim JavaScript strings or
   all memory copies can be securely erased.
6. Provide specific, non-sensitive UI feedback for success and failure; never
   display or log a private key or passphrase.

### Phase 5: Regression and browser security verification

1. Test successful export, page reload, import, sender selection, and signing
   with the restored wallet.
2. Test wrong passphrase, modified ciphertext, unsupported format version,
   malformed or oversized files, mismatched public metadata, and API
   registration failure.
3. Verify that failed imports do not add a wallet to the current session.
4. Verify that API requests contain only public wallet fields and that private
   keys and passphrases do not appear in server responses, logs, or rendered
   UI.
5. Run `npm test` and `npm run build:client`. Run PostgreSQL integration tests
   serially using a dedicated migrated `TEST_DATABASE_URL`.
6. Manually verify export and restore in a browser, including closing/reloading
   the page and restoring from the downloaded backup.

### Phase 6: Documentation and handoff

1. Update `README.md` with export/import instructions, the file/passphrase
   lifecycle, and recovery limitations.
2. Update `Documentation/WALLET_MANAGEMENT_PLAN.md` to point to this recovery
   workflow instead of describing it as future work.
3. Review the final diff for secrets, plaintext persistence, accidental
   private-key transmission, and unrelated changes.

## Acceptance Criteria

- A user can export a wallet backup that contains no plaintext private key.
- The user can reload the page, import the backup with the correct passphrase,
  and restore the same address and public key.
- A restored wallet can sign a transaction accepted by the existing verifier.
- Wrong passphrases, tampered files, malformed files, unsupported versions, and
  identity mismatches fail without adding a wallet to the session.
- Re-registering the identical public wallet succeeds without duplicate
  records; a conflicting address/public-key pair is rejected.
- Private keys and passphrases are never sent to or stored by the server.
- PostgreSQL continues to store public wallet information only.
- Existing wallet registration, sender selection, transaction, mining, and
  dashboard behavior passes regression tests.
- Documentation clearly warns that loss of both the wallet key and its backup
  passphrase is unrecoverable.

## Risks and Decisions

- **Cryptographic parameters:** Choose them in Phase 1 based on supported
  browsers and current security guidance. Do not silently downgrade parameters
  or accept unbounded values from backup files.
- **Backup-file handling:** Anyone with the file and passphrase can use the
  wallet. Warn users to store backups safely and avoid sharing them.
- **Compromised browser:** Encryption does not protect a wallet while it is
  unlocked in a compromised page or browser. A malicious script could access
  the private key or capture the passphrase.
- **Passphrase loss:** There is no server-side reset or recovery path. A lost
  passphrase makes the encrypted backup unusable.
- **Memory clearing:** JavaScript cannot guarantee that every private-key or
  passphrase copy is erased immediately. Keep lifetimes short and avoid
  unnecessary copies.
- **Duplicate registration:** Importing an existing wallet requires
  idempotent public registration; only an exact address/public-key match may be
  treated as already registered.

## Suggested Pull Request Checklist

- [ ] Cryptographic format and parameters documented and reviewed.
- [ ] Backup encryption and wallet restoration modules are tested.
- [ ] Public wallet registration handles exact duplicates safely.
- [ ] Dashboard export/import supports success and failure paths.
- [ ] Private keys and passphrases remain browser-only.
- [ ] Browser reload-and-restore flow verified.
- [ ] PostgreSQL integration tests pass against a dedicated test database.
- [ ] README and wallet-management documentation are current.
- [ ] `npm test`, `npm run build:client`, and `git diff --check` pass.
