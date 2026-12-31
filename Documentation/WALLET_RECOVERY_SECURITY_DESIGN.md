# Wallet Recovery Security Design

## Status

Phase 1 design proposal. No encryption or recovery code is implemented by this
document. Confirm the cryptographic implementation and browser performance
before proceeding to Phase 2 in
[`WALLET_RECOVERY_PLAN.md`](./WALLET_RECOVERY_PLAN.md).

## Threat Model

### Protect against

- Someone obtaining a copy of the exported backup file and attempting offline
  passphrase guesses.
- Accidental or malicious changes to the backup metadata or encrypted content.
- Malformed or oversized backup files attempting excessive parsing or
  key-derivation work.

### Not protected by this feature

- A compromised browser, device, extension, or application origin while the
  wallet is unlocked.
- A weak or reused passphrase, phishing, or a user voluntarily sharing the
  backup and passphrase.
- Loss of both the private key and its encrypted backup, or loss of the
  passphrase needed to decrypt the backup.

There is no server-side reset or recovery path. PostgreSQL continues to store
public wallet information only.

## Proposed Cryptographic Choices

- **Encryption:** AES-256-GCM through the browser Web Crypto API
  (`crypto.subtle`), with a 256-bit key and 128-bit authentication tag.
- **Key derivation:** `scryptAsync` from the existing `@noble/hashes`
  dependency, with `N = 2^17`, `r = 8`, `p = 1`, and a 32-byte derived key.
  These are the current OWASP recommended minimum scrypt work parameters.
- **Salt:** 16 random bytes, generated independently for each backup with
  `crypto.getRandomValues`.
- **IV/nonce:** 12 random bytes, generated independently for each encryption
  with `crypto.getRandomValues`. Never reuse an IV with the same AES key.
- **Passphrase input:** Normalize to Unicode NFC, encode as UTF-8, and require
  at least 16 characters. Recommend six randomly chosen words or an equivalent
  high-entropy passphrase.
- **Browser context:** Require Web Crypto in a secure context: HTTPS in
  deployment and localhost for development.

`@noble/hashes` already provides an asynchronous scrypt API. Before Phase 2,
confirm the exact installed version, its security/audit scope, browser
compatibility, and resource use. This scrypt profile uses roughly 128 MiB of
working memory; benchmark it on every supported browser. If the cost is not
usable, stop and review the KDF choice rather than silently lowering its work
factor. The library's Argon2 implementation should not be assumed audited or
fast enough for browsers without separate verification.

## Version 1 Backup Envelope

The exported file is JSON. It contains the public wallet address and
cryptographic parameters, but never a plaintext private key or passphrase.
The encrypted payload is the wallet's 32-byte private key; the Web Crypto
AES-GCM output includes the authentication tag.

```json
{
  "format": "blockchain-js-wallet-backup",
  "version": 1,
  "address": "64-character-lowercase-hex-address",
  "kdf": {
    "name": "scrypt",
    "N": 131072,
    "r": 8,
    "p": 1,
    "salt": "base64url-encoded-16-byte-salt"
  },
  "cipher": {
    "name": "AES-256-GCM",
    "iv": "base64url-encoded-12-byte-iv",
    "tagLength": 128
  },
  "ciphertext": "base64url-encoded-ciphertext-and-authentication-tag"
}
```

### Format validation rules

- Limit the complete import file to 16 KiB before parsing.
- For version 1, accept only the exact format, KDF, cipher, and parameter values
  shown above. Reject unknown versions or altered work parameters before
  running the KDF.
- Require the decoded salt and IV to be exactly 16 and 12 bytes, respectively.
- Authenticate a deterministic, fixed-order encoding of the format version,
  algorithm identifiers and parameters, and wallet address as AES-GCM
  additional authenticated data (AAD).
- The salt is an input to scrypt and the IV is an input to AES-GCM. Changing
  either must cause decryption to fail.
- After successful decryption, derive the public key and address from the
  private key and require the address to match the envelope before restoring
  the wallet.
- Use a new format version if future changes require different algorithms or
  parameters. Never accept arbitrary resource-cost values from an imported
  file.

## Key-Derivation Reference

This Phase 1 snippet records the proposed parameters. It is not complete backup
encryption code; implement and test the full flow in Phase 2.

```js
import { scryptAsync } from "@noble/hashes/scrypt.js";

const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const passphraseBytes = new TextEncoder().encode(
  passphrase.normalize("NFC"),
);

const keyBytes = await scryptAsync(passphraseBytes, salt, {
  N: 2 ** 17,
  r: 8,
  p: 1,
  dkLen: 32,
  maxmem: 160 * 1024 * 1024,
});

const aesKey = await crypto.subtle.importKey(
  "raw",
  keyBytes,
  { name: "AES-GCM" },
  false,
  ["encrypt", "decrypt"],
);

const ciphertext = await crypto.subtle.encrypt(
  {
    name: "AES-GCM",
    iv,
    additionalData: authenticatedHeaderBytes,
    tagLength: 128,
  },
  aesKey,
  privateKeyBytes,
);
```

`authenticatedHeaderBytes` must use the same deterministic encoding during
export and import. During import, derive the same AES key from the entered
passphrase and stored salt, then decrypt with the stored IV and authenticated
header. Treat authentication/decryption failure as an invalid passphrase or
damaged backup; do not expose partial plaintext.

## Phase 1 Completion Checklist

- [ ] Confirm the threat model and explicitly document excluded threats.
- [ ] Verify `scryptAsync` and AES-GCM support in the supported browsers.
- [ ] Benchmark the proposed scrypt profile; record results and decide whether
      the supported-browser set needs a restriction.
- [ ] Verify the exact dependency version and review the relevant security and
      audit information.
- [ ] Confirm the version 1 envelope, AAD encoding, passphrase policy, and
      strict input limits.
- [ ] Keep private keys and passphrases out of server requests, PostgreSQL,
      logs, URLs, and persistent browser storage.

Do not begin Phase 2 until these decisions are reviewed and the checklist is
complete.

## References

- [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [OWASP Cryptographic Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)
- [noble-hashes scrypt documentation](https://github.com/paulmillr/noble-hashes#scrypt)
