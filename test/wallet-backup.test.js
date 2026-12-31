const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const ServerWallet = require("../blockchain/Wallet");

let browserWalletModule;
let backupModule;
let wallet;
let serializedBackup;

const passphrase = "correct horse battery staple 123";

before(async () => {
  [browserWalletModule, backupModule] = await Promise.all([
    import("../public/browser-wallet.mjs"),
    import("../public/wallet-backup.mjs"),
  ]);

  wallet = browserWalletModule.createBrowserWallet();
  serializedBackup = await backupModule.createWalletBackup(
    wallet,
    passphrase,
  );
});

after(() => {
  wallet?.privateKey.fill(0);
});

test("encrypts and decrypts a wallet without exposing its private key", async () => {
  const parsedBackup = JSON.parse(serializedBackup);
  const restored = await backupModule.decryptWalletBackup(
    serializedBackup,
    passphrase,
  );

  try {
    assert.equal(restored.address, wallet.address);
    assert.deepEqual(restored.privateKey, wallet.privateKey);
    assert.equal(
      serializedBackup.includes(Buffer.from(wallet.privateKey).toString("hex")),
      false,
    );
    assert.equal(Object.hasOwn(parsedBackup, "privateKey"), false);
  } finally {
    restored.privateKey.fill(0);
  }
});

test("rejects a backup encrypted with a different passphrase", async () => {
  await assert.rejects(
    backupModule.decryptWalletBackup(
      serializedBackup,
      "different incorrect passphrase",
    ),
    /could not be decrypted/i,
  );
});

test("rejects unsupported scrypt parameters before decrypting", () => {
  const unsupportedBackup = JSON.parse(serializedBackup);
  unsupportedBackup.kdf.N = 2 ** 16;

  assert.throws(
    () => backupModule.validateWalletBackup(unsupportedBackup),
    /unsupported or malformed/i,
  );
});

test("rejects authenticated metadata tampering", async () => {
  const tamperedBackup = JSON.parse(serializedBackup);
  tamperedBackup.address = "0".repeat(64);

  await assert.rejects(
    backupModule.decryptWalletBackup(
      JSON.stringify(tamperedBackup),
      passphrase,
    ),
    /could not be decrypted/i,
  );
});

test("rejects backups larger than the format limit", async () => {
  await assert.rejects(
    backupModule.decryptWalletBackup(
      " ".repeat(16 * 1024 + 1),
      passphrase,
    ),
    /too large/i,
  );
});

test("rejects malformed and unsupported backup envelopes", () => {
  assert.throws(
    () => backupModule.validateWalletBackup({ version: 2 }),
    /unsupported or malformed/i,
  );

  const malformedBackup = JSON.parse(serializedBackup);
  malformedBackup.kdf.salt = "invalid";

  assert.throws(
    () => backupModule.validateWalletBackup(malformedBackup),
    /unsupported or malformed|invalid .* encoding/i,
  );
});

test("restores the original public identity from decrypted key bytes", async () => {
  const decrypted = await backupModule.decryptWalletBackup(
    serializedBackup,
    passphrase,
  );
  let restoredWallet;

  try {
    restoredWallet = browserWalletModule.restoreBrowserWallet(
      decrypted.privateKey,
      decrypted.address,
    );

    assert.equal(restoredWallet.address, wallet.address);
    assert.equal(restoredWallet.publicKey, wallet.publicKey);
  } finally {
    decrypted.privateKey.fill(0);
    restoredWallet?.privateKey.fill(0);
  }
});

test("rejects decrypted key bytes when the expected address differs", async () => {
  const decrypted = await backupModule.decryptWalletBackup(
    serializedBackup,
    passphrase,
  );

  try {
    assert.throws(
      () =>
        browserWalletModule.restoreBrowserWallet(
          decrypted.privateKey,
          "0".repeat(64),
        ),
      /does not match/i,
    );
  } finally {
    decrypted.privateKey.fill(0);
  }
});


test("rejects modified ciphertext", async () => {
  const tamperedBackup = JSON.parse(serializedBackup);
  const replacement = tamperedBackup.ciphertext[0] === "A" ? "B" : "A";
  tamperedBackup.ciphertext =
    replacement + tamperedBackup.ciphertext.slice(1);

  await assert.rejects(
    backupModule.decryptWalletBackup(
      JSON.stringify(tamperedBackup),
      passphrase,
    ),
    /could not be decrypted/i,
  );
});

test("rejects an unsupported format version", () => {
  const unsupportedBackup = JSON.parse(serializedBackup);
  unsupportedBackup.version = 2;

  assert.throws(
    () => backupModule.validateWalletBackup(unsupportedBackup),
    /unsupported or malformed/i,
  );
});

test("rejects invalid JSON", async () => {
  await assert.rejects(
    backupModule.decryptWalletBackup("{not-json", passphrase),
    /not valid JSON/i,
  );
});


test("restored backup wallet can be selected and sign a transaction", async () => {
  const decrypted = await backupModule.decryptWalletBackup(
    serializedBackup,
    passphrase,
  );
  const recipient = browserWalletModule.createBrowserWallet();
  let restoredWallet;

  try {
    restoredWallet = browserWalletModule.restoreBrowserWallet(
      decrypted.privateKey,
      decrypted.address,
    );

    const { createWalletSession } = await import(
      "../public/wallet-session.mjs"
    );
    const session = createWalletSession();

    session.add(restoredWallet);
    assert.equal(session.select(restoredWallet.address), true);

    const transaction = browserWalletModule.createSignedTransaction(
      session.activeWallet,
      recipient.address,
      1,
    );

    assert.equal(ServerWallet.verifyTransaction(transaction), true);
  } finally {
    decrypted.privateKey.fill(0);
    restoredWallet?.privateKey.fill(0);
    recipient.privateKey.fill(0);
  }
});