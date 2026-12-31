import { scryptAsync } from "@noble/hashes/scrypt.js";

const FORMAT = "blockchain-js-wallet-backup";
const VERSION = 1;
const SCRYPT = Object.freeze({ N: 2 ** 17, r: 8, p: 1, dkLen: 32 });
const SALT_BYTES = 16;
const IV_BYTES = 12;
const PRIVATE_KEY_BYTES = 32;
const GCM_TAG_BYTES = 16;
const MAX_BACKUP_BYTES = 16 * 1024;
const MAX_PASSPHRASE_BYTES = 1024;
const ADDRESS_PATTERN = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();

/**
 * Return the Web Crypto API after confirming its required operations exist and,
 * in a browser, that the page is running in a secure context.
 *
 * @returns {Crypto} The available Web Crypto API.
 * @throws {Error} If secure Web Crypto operations are unavailable.
 */
function getCrypto() {
  const cryptoApi = globalThis.crypto;

  if (
    !cryptoApi?.subtle ||
    typeof cryptoApi.subtle.encrypt !== "function" ||
    typeof cryptoApi.subtle.decrypt !== "function" ||
    typeof cryptoApi.subtle.importKey !== "function" ||
    typeof cryptoApi.getRandomValues !== "function"
  ) {
    throw new Error("Web Crypto is required to use wallet backups.");
  }

  if (typeof window !== "undefined" && !window.isSecureContext) {
    throw new Error("Wallet backups require a secure browser context.");
  }

  return cryptoApi;
}

/**
 * Validate and NFC-normalize a passphrase, returning its UTF-8 bytes.
 *
 * @param {string} passphrase The passphrase entered by the user.
 * @returns {Uint8Array} Normalized passphrase bytes; caller must clear them.
 * @throws {Error} If the passphrase is missing, too short, or too long.
 */
function normalizePassphrase(passphrase) {
  if (typeof passphrase !== "string") {
    throw new Error("Enter a valid backup passphrase.");
  }

  const normalized = passphrase.normalize("NFC");

  if (Array.from(normalized).length < 16) {
    throw new Error("The backup passphrase must be at least 16 characters.");
  }

  const bytes = encoder.encode(normalized);

  if (bytes.length > MAX_PASSPHRASE_BYTES) {
    bytes.fill(0);
    throw new Error("The backup passphrase is too long.");
  }

  return bytes;
}

/**
 * Encode bytes as unpadded Base64URL for storage in the JSON envelope.
 *
 * @param {Uint8Array} bytes The bytes to encode.
 * @returns {string} The canonical unpadded Base64URL representation.
 */
function encodeBase64Url(bytes) {
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

/**
 * Decode canonical unpadded Base64URL and reject invalid encodings.
 *
 * @param {string} value The encoded value from the backup.
 * @param {string} label A field name used in validation errors.
 * @returns {Uint8Array} The decoded bytes.
 * @throws {Error} If the value is malformed or not canonical Base64URL.
 */
function decodeBase64Url(value, label) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/u.test(value)) {
    throw new Error(`Invalid ${label} encoding in wallet backup.`);
  }

  const base64 = value
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");

  let binary;

  try {
    binary = atob(base64);
  } catch {
    throw new Error(`Invalid ${label} encoding in wallet backup.`);
  }

  const bytes = Uint8Array.from(binary, (character) =>
    character.charCodeAt(0),
  );

  if (encodeBase64Url(bytes) !== value) {
    throw new Error(`Non-canonical ${label} encoding in wallet backup.`);
  }

  return bytes;
}

/**
 * Check that an envelope object has exactly the documented field names.
 *
 * @param {unknown} value The value being checked.
 * @param {string[]} expectedKeys The permitted own-property names.
 * @returns {boolean} Whether the value is a plain object with those keys.
 */
function hasExactKeys(value, expectedKeys) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    return false;
  }

  const actual = Object.keys(value).sort();
  const expected = [...expectedKeys].sort();

  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

/**
 * Serialize authenticated envelope metadata in a stable field order for AES-GCM
 * additional authenticated data.
 *
 * @param {object} backup A structurally validated version 1 backup envelope.
 * @returns {Uint8Array} UTF-8 bytes to authenticate during encryption/decryption.
 */
function authenticatedHeader(backup) {
  return encoder.encode(
    JSON.stringify([
      backup.format,
      backup.version,
      backup.address,
      backup.kdf.name,
      backup.kdf.N,
      backup.kdf.r,
      backup.kdf.p,
      backup.kdf.salt,
      backup.cipher.name,
      backup.cipher.iv,
      backup.cipher.tagLength,
    ]),
  );
}

/**
 * Validate the exact version 1 schema, algorithms, fixed KDF costs, and decoded
 * field lengths before any expensive key derivation is attempted.
 *
 * @param {unknown} backup The parsed JSON backup envelope.
 * @returns {object} The validated backup envelope.
 * @throws {Error} If the envelope is unsupported, malformed, or oversized.
 */
export function validateWalletBackup(backup) {
  if (
    !hasExactKeys(backup, [
      "format",
      "version",
      "address",
      "kdf",
      "cipher",
      "ciphertext",
    ]) ||
    backup.format !== FORMAT ||
    backup.version !== VERSION ||
    typeof backup.address !== "string" ||
    !ADDRESS_PATTERN.test(backup.address) ||
    !hasExactKeys(backup.kdf, ["name", "N", "r", "p", "salt"]) ||
    backup.kdf.name !== "scrypt" ||
    backup.kdf.N !== SCRYPT.N ||
    backup.kdf.r !== SCRYPT.r ||
    backup.kdf.p !== SCRYPT.p ||
    typeof backup.kdf.salt !== "string" ||
    backup.kdf.salt.length !== 22 ||
    !hasExactKeys(backup.cipher, ["name", "iv", "tagLength"]) ||
    backup.cipher.name !== "AES-256-GCM" ||
    backup.cipher.tagLength !== 128 ||
    typeof backup.cipher.iv !== "string" ||
    backup.cipher.iv.length !== 16 ||
    typeof backup.ciphertext !== "string" ||
    backup.ciphertext.length !== 64
  ) {
    throw new Error("Unsupported or malformed wallet backup.");
  }

  const salt = decodeBase64Url(backup.kdf.salt, "salt");
  const iv = decodeBase64Url(backup.cipher.iv, "IV");
  const ciphertext = decodeBase64Url(backup.ciphertext, "ciphertext");

  if (
    salt.length !== SALT_BYTES ||
    iv.length !== IV_BYTES ||
    ciphertext.length !== PRIVATE_KEY_BYTES + GCM_TAG_BYTES
  ) {
    throw new Error("Invalid wallet backup field size.");
  }

  return backup;
}

/**
 * Derive a non-extractable AES-GCM key from the passphrase and salt, clearing
 * temporary passphrase and derived-key byte arrays afterward.
 *
 * @param {string} passphrase The user-supplied backup passphrase.
 * @param {Uint8Array} salt The 16-byte scrypt salt.
 * @param {"encrypt"|"decrypt"} usage The only operation permitted for the key.
 * @returns {Promise<CryptoKey>} A non-extractable AES-GCM key.
 */
async function deriveAesKey(passphrase, salt, usage) {
  const passphraseBytes = normalizePassphrase(passphrase);
  let keyBytes;

  try {
    keyBytes = await scryptAsync(passphraseBytes, salt, {
      N: SCRYPT.N,
      r: SCRYPT.r,
      p: SCRYPT.p,
      dkLen: SCRYPT.dkLen,
      maxmem: 160 * 1024 * 1024,
    });

    return await getCrypto().subtle.importKey(
      "raw",
      keyBytes,
      { name: "AES-GCM" },
      false,
      [usage],
    );
  } finally {
    passphraseBytes.fill(0);
    keyBytes?.fill(0);
  }
}

/**
 * Encrypt a browser wallet's 32-byte private key into the version 1 JSON backup
 * format. The caller must ensure the address belongs to the supplied key.
 *
 * @param {{privateKey: Uint8Array, address: string}} wallet The wallet to back up.
 * @param {string} passphrase The passphrase used to encrypt the private key.
 * @returns {Promise<string>} The serialized encrypted backup file contents.
 * @throws {Error} If wallet fields or the passphrase are invalid.
 */
export async function createWalletBackup(wallet, passphrase) {
  if (
    !wallet ||
    !(wallet.privateKey instanceof Uint8Array) ||
    wallet.privateKey.length !== PRIVATE_KEY_BYTES ||
    typeof wallet.address !== "string" ||
    !ADDRESS_PATTERN.test(wallet.address)
  ) {
    throw new Error("A valid browser wallet is required.");
  }

  const cryptoApi = getCrypto();
  const salt = cryptoApi.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = cryptoApi.getRandomValues(new Uint8Array(IV_BYTES));
  const backup = {
    format: FORMAT,
    version: VERSION,
    address: wallet.address,
    kdf: {
      name: "scrypt",
      N: SCRYPT.N,
      r: SCRYPT.r,
      p: SCRYPT.p,
      salt: encodeBase64Url(salt),
    },
    cipher: {
      name: "AES-256-GCM",
      iv: encodeBase64Url(iv),
      tagLength: 128,
    },
    ciphertext: "",
  };

  const key = await deriveAesKey(passphrase, salt, "encrypt");
  const ciphertext = await cryptoApi.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: authenticatedHeader(backup),
      tagLength: backup.cipher.tagLength,
    },
    key,
    wallet.privateKey,
  );

  backup.ciphertext = encodeBase64Url(new Uint8Array(ciphertext));
  const serializedBackup = JSON.stringify(backup, null, 2);

  if (encoder.encode(serializedBackup).length > MAX_BACKUP_BYTES) {
    throw new Error("Generated wallet backup exceeds the allowed size.");
  }

  return serializedBackup;
}

/**
 * Validate and decrypt a version 1 backup. The returned private-key bytes must
 * be checked against the address by the wallet-restoration step before use.
 *
 * @param {string} serializedBackup The JSON contents of the backup file.
 * @param {string} passphrase The passphrase used when creating the backup.
 * @returns {Promise<{address: string, privateKey: Uint8Array}>} Public address
 * and decrypted private key; caller must clear the returned byte array.
 * @throws {Error} If the file is invalid, unsupported, too large, or cannot
 * be authenticated/decrypted.
 */
export async function decryptWalletBackup(serializedBackup, passphrase) {
  if (typeof serializedBackup !== "string") {
    throw new Error("Wallet backup must be a JSON string.");
  }

  if (serializedBackup.length > MAX_BACKUP_BYTES) {
    throw new Error("Wallet backup file is too large.");
  }

  if (encoder.encode(serializedBackup).length > MAX_BACKUP_BYTES) {
    throw new Error("Wallet backup file is too large.");
  }

  let backup;

  try {
    backup = JSON.parse(serializedBackup);
  } catch {
    throw new Error("Wallet backup is not valid JSON.");
  }

  validateWalletBackup(backup);

  const cryptoApi = getCrypto();
  const salt = decodeBase64Url(backup.kdf.salt, "salt");
  const iv = decodeBase64Url(backup.cipher.iv, "IV");
  const ciphertext = decodeBase64Url(backup.ciphertext, "ciphertext");
  const key = await deriveAesKey(passphrase, salt, "decrypt");

  let privateKey;

  try {
    privateKey = new Uint8Array(
      await cryptoApi.subtle.decrypt(
        {
          name: "AES-GCM",
          iv,
          additionalData: authenticatedHeader(backup),
          tagLength: backup.cipher.tagLength,
        },
        key,
        ciphertext,
      ),
    );
  } catch {
    throw new Error(
      "Backup could not be decrypted; check the passphrase or file integrity.",
    );
  }

  if (privateKey.length !== PRIVATE_KEY_BYTES) {
    privateKey.fill(0);
    throw new Error("Decrypted wallet key has an invalid size.");
  }

  return { address: backup.address, privateKey };
}
