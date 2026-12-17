const test = require("node:test");
const assert = require("node:assert/strict");
const ServerWallet = require("../blockchain/Wallet");

const modules = Promise.all([
  import("../public/wallet-session.mjs"),
  import("../public/browser-wallet.mjs"),
]);

test("registration payload contains only the public wallet fields", async () => {
  const [{ walletRegistrationPayload }, browserWallet] = await modules;
  const wallet = browserWallet.createBrowserWallet();
  const payload = walletRegistrationPayload(wallet);

  assert.deepEqual(payload, {
    address: wallet.address,
    publicKey: wallet.publicKey,
  });
  assert.equal(Object.hasOwn(payload, "privateKey"), false);
});

test("session holds multiple wallets and switches the active wallet", async () => {
  const [{ createWalletSession }, browserWallet] = await modules;
  const session = createWalletSession();
  const first = browserWallet.createBrowserWallet();
  const second = browserWallet.createBrowserWallet();

  session.add(first);
  session.add(second);

  assert.deepEqual(session.addresses(), [first.address, second.address]);
  assert.equal(session.select(first.address), true);
  assert.equal(session.activeWallet, first);

  assert.equal(session.select(second.address), true);
  assert.equal(session.activeWallet, second);

  assert.equal(session.select("not-in-session"), false);
  assert.equal(session.activeWallet, second);
});

test("signs a transaction with the selected session wallet", async () => {
  const [{ createWalletSession }, browserWallet] = await modules;
  const session = createWalletSession();
  const sender = browserWallet.createBrowserWallet();
  const anotherWallet = browserWallet.createBrowserWallet();
  const recipient = browserWallet.createBrowserWallet();

  session.add(sender);
  session.add(anotherWallet);
  session.select(sender.address);

  const transaction = browserWallet.createSignedTransaction(
    session.activeWallet,
    recipient.address,
    5,
  );

  assert.equal(transaction.fromAddress, sender.address);
  assert.equal(ServerWallet.verifyTransaction(transaction), true);
});

test("restored wallet can be selected and sign a transaction", async () => {
  const [{ createWalletSession }, browserWallet] = await modules;
  const session = createWalletSession();
  const original = browserWallet.createBrowserWallet();
  const restored = browserWallet.restoreBrowserWallet(
    original.privateKey,
    original.address,
  );
  const recipient = browserWallet.createBrowserWallet();

  try {
    session.add(restored);
    assert.equal(session.select(restored.address), true);

    const transaction = browserWallet.createSignedTransaction(
      session.activeWallet,
      recipient.address,
      1,
    );

    assert.equal(transaction.fromAddress, original.address);
    assert.equal(ServerWallet.verifyTransaction(transaction), true);
  } finally {
    original.privateKey.fill(0);
    restored.privateKey.fill(0);
    recipient.privateKey.fill(0);
  }
});