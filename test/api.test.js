const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");

const Blockchain = require("../blockchain/blockchain");
const Wallet = require("../blockchain/Wallet");
const BlockchainService = require("../services/blockchainService");
const { createApp } = require("../server");
const { createBrowserSignedTransaction } = require("./helpers/browser-wallet");
const walletRepository = {
  async findWalletByaddress() {
    return null;
  },
  async createWallet(...args) {
    repositoryCalls.push(args);
    const [address, publicKey] = args;
    return { address, publicKey };
  },
};
async function withApi(
  callback,
  { fundWallet = false, walletRepository = null } = {},
) {
  const blockchain = new Blockchain();
  const service = new BlockchainService(blockchain);
  const wallet = new Wallet();

  if (fundWallet) {
    service.mineBlock(wallet.address);
  }

  const server = createApp(service, { walletRepository }).listen(0);
  await once(server, "listening");

  try {
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    await callback({ baseUrl, blockchain, service, wallet });
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

async function readJson(response) {
  return response.json();
}

test("serves chain, validity, balance, and pending transaction reads", async () => {
  await withApi(async ({ baseUrl, service, wallet }) => {
    service.mineBlock(wallet.address);

    const chainResponse = await fetch(`${baseUrl}/api/chain`);
    const chainBody = await readJson(chainResponse);
    assert.equal(chainResponse.status, 200);
    assert.equal(chainBody.chain.length, 2);

    const validityResponse = await fetch(`${baseUrl}/api/chain/validity`);
    assert.deepEqual(await readJson(validityResponse), { valid: true });

    const balanceResponse = await fetch(
      `${baseUrl}/api/balances/${wallet.address}`,
    );
    assert.deepEqual(await readJson(balanceResponse), {
      address: wallet.address,
      balance: 100,
    });

    const pendingResponse = await fetch(`${baseUrl}/api/transactions/pending`);
    assert.deepEqual(await readJson(pendingResponse), {
      pendingTransactions: [],
    });
  });
});

test("submits a signed transaction and does not return extra private-key data", async () => {
  await withApi(
    async ({ baseUrl, wallet }) => {
      const recipient = new Wallet();
      const signedTransaction = wallet.createTransaction(recipient.address, 25);
      const transaction = {
        fromAddress: signedTransaction.fromAddress,
        toAddress: signedTransaction.toAddress,
        amount: signedTransaction.amount,
        publicKey: signedTransaction.publicKey,
        signature: signedTransaction.signature,
      };

      const response = await fetch(`${baseUrl}/api/transactions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...signedTransaction,
          privateKey: wallet.privateKey,
        }),
      });
      const body = await readJson(response);

      assert.equal(response.status, 201);
      assert.equal(body.message, "Transaction submitted successfully.");
      assert.deepEqual(body.transaction, transaction);
      assert.equal(Object.hasOwn(body.transaction, "privateKey"), false);

      const pendingResponse = await fetch(
        `${baseUrl}/api/transactions/pending`,
      );
      assert.deepEqual(await readJson(pendingResponse), {
        pendingTransactions: [transaction],
      });
    },
    { fundWallet: true },
  );
});

test("accepts a browser-signed transaction through the API", async () => {
  await withApi(async ({ baseUrl, service }) => {
    const recipientAddress = "b".repeat(64);
    const transaction = await createBrowserSignedTransaction(
      recipientAddress,
      25,
    );
    service.mineBlock(transaction.fromAddress);

    const response = await fetch(`${baseUrl}/api/transactions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(transaction),
    });
    const body = await readJson(response);

    assert.equal(response.status, 201);
    assert.equal(body.message, "Transaction submitted successfully.");
    assert.deepEqual(body.transaction, transaction);
    assert.equal(Object.hasOwn(body.transaction, "privateKey"), false);
  });
});

test("submits a transaction signed by the selected session sender", async () => {
  const [{ createWalletSession }, browserWallet] = await Promise.all([
    import("../public/wallet-session.mjs"),
    import("../public/browser-wallet.mjs"),
  ]);
  const session = createWalletSession();
  const selectedSender = browserWallet.createBrowserWallet();
  const otherSender = browserWallet.createBrowserWallet();
  const recipient = browserWallet.createBrowserWallet();

  session.add(selectedSender);
  session.add(otherSender);
  session.select(selectedSender.address);

  await withApi(async ({ baseUrl, service }) => {
    service.mineBlock(selectedSender.address);
    const transaction = browserWallet.createSignedTransaction(
      session.activeWallet,
      recipient.address,
      10,
    );

    const response = await fetch(`${baseUrl}/api/transactions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(transaction),
    });
    const body = await readJson(response);

    assert.equal(response.status, 201);
    assert.equal(transaction.fromAddress, selectedSender.address);
    assert.notEqual(transaction.fromAddress, otherSender.address);
    assert.equal(Wallet.verifyTransaction(body.transaction), true);

    const pendingResponse = await fetch(`${baseUrl}/api/transactions/pending`);
    assert.deepEqual(await readJson(pendingResponse), {
      pendingTransactions: [transaction],
    });
  });
});

test("rejects a transaction signed by a different wallet key", async () => {
  await withApi(async ({ baseUrl, service }) => {
    const sender = new Wallet();
    const differentWallet = new Wallet();
    const recipient = new Wallet();
    service.mineBlock(sender.address);

    const transaction = sender.createTransaction(recipient.address, 10);
    transaction.publicKey = differentWallet.publicKey;

    const response = await fetch(`${baseUrl}/api/transactions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(transaction),
    });

    assert.equal(response.status, 400);
    assert.equal(service.getPendingTransactions().length, 0);
  });
});

test("persists a registered public wallet through the wallet repository", async () => {
  const wallet = new Wallet();
  const privateKeyMarker = "private-key-must-never-be-stored";
  const repositoryCalls = [];
  const walletRepository = {
    async findWalletByAddress() {
      return null;
    },
    async createWallet(...args) {
      repositoryCalls.push(args);
      const [address, publicKey] = args;
      return { address, publicKey };
    },
  };

  await withApi(
    async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/wallets`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          address: wallet.address,
          publicKey: wallet.publicKey,
          privateKey: privateKeyMarker,
        }),
      });
      const body = await readJson(response);

      assert.equal(response.status, 201);
      assert.deepEqual(repositoryCalls, [[wallet.address, wallet.publicKey]]);
      assert.deepEqual(body.wallet, {
        address: wallet.address,
        publicKey: wallet.publicKey,
      });
      assert.equal(Object.hasOwn(body.wallet, "privateKey"), false);
      assert.equal(JSON.stringify(body).includes(privateKeyMarker), false);
    },
    { walletRepository },
  );
});

test("rejects malformed or mismatched wallet registration without persisting", async () => {
  const wallet = new Wallet();
  let repositoryCalls = 0;
  const walletRepository = {
    async findWalletByAddress() {
      return null;
    },
    async createWallet() {
      repositoryCalls += 1;
    },
  };
  const invalidWallets = [
    null,
    {},
    [],
    { address: "invalid-address", publicKey: wallet.publicKey },
    { address: wallet.address, publicKey: "not a PEM public key" },
    { address: "0".repeat(64), publicKey: wallet.publicKey },
  ];

  await withApi(
    async ({ baseUrl }) => {
      for (const invalidWallet of invalidWallets) {
        const response = await fetch(`${baseUrl}/api/wallets`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(invalidWallet),
        });

        assert.equal(response.status, 400);
        assert.equal(typeof (await readJson(response)).error, "string");
      }

      assert.equal(repositoryCalls, 0);
    },
    { walletRepository },
  );
});

test("returns an internal server error when wallet persistence fails", async () => {
  const wallet = new Wallet();
  const walletRepository = {
    async findWalletByAddress() {
      return null;
    },
    async createWallet() {
      throw new Error("Database unavailable");
    },
  };

  await withApi(
    async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/wallets`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          address: wallet.address,
          publicKey: wallet.publicKey,
        }),
      });

      assert.equal(response.status, 500);
      assert.deepEqual(await readJson(response), {
        error: "Internal server error",
      });
    },
    { walletRepository },
  );
});

test("returns a conflict when the wallet address is already registered", async () => {
  const wallet = new Wallet();
  const walletRepository = {
    async findWalletByAddress() {
      return null;
    },
    async createWallet() {
      const error = new Error("Wallet address already exists");
      error.cause = { code: "23505" };
      throw error;
    },
  };

  await withApi(
    async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/wallets`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          address: wallet.address,
          publicKey: wallet.publicKey,
        }),
      });

      assert.equal(response.status, 409);
      assert.deepEqual(await readJson(response), {
        error: "Wallet address is already registered.",
      });
    },
    { walletRepository },
  );
});

test("mines pending transfers and returns the new block", async () => {
  await withApi(async ({ baseUrl, service, wallet }) => {
    service.mineBlock(wallet.address);
    const recipient = new Wallet();
    const transaction = wallet.createTransaction(recipient.address, 25);

    const submitResponse = await fetch(`${baseUrl}/api/transactions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(transaction),
    });
    assert.equal(submitResponse.status, 201);

    const mineResponse = await fetch(`${baseUrl}/api/mining`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ minerAddress: recipient.address }),
    });
    const mineBody = await readJson(mineResponse);

    assert.equal(mineResponse.status, 201);
    assert.equal(mineBody.message, "Block mined successfully.");
    assert.equal(mineBody.block.index, 2);
    assert.equal(service.getBalance(recipient.address), 125);
    assert.equal(service.getPendingTransactions().length, 0);
  });
});

test("rejects malformed JSON with a JSON client error", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/api/transactions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{invalid json",
    });
    const body = await readJson(response);

    assert.equal(response.status, 400);
    assert.equal(typeof body.error, "string");
  });
});

test("rejects invalid address formats and transaction fields", async () => {
  await withApi(async ({ baseUrl, wallet }) => {
    const balanceResponse = await fetch(
      `${baseUrl}/api/balances/not-an-address`,
    );
    assert.equal(balanceResponse.status, 400);

    const recipient = new Wallet();
    const validTransaction = wallet.createTransaction(recipient.address, 10);
    const invalidTransactions = [
      { ...validTransaction, fromAddress: "invalid-address" },
      { ...validTransaction, toAddress: "invalid-address" },
      { ...validTransaction, amount: 0 },
      { fromAddress: wallet.address, toAddress: recipient.address, amount: 10 },
    ];

    for (const transaction of invalidTransactions) {
      const response = await fetch(`${baseUrl}/api/transactions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(transaction),
      });
      assert.equal(response.status, 400);
      assert.equal(typeof (await readJson(response)).error, "string");
    }
  });
});

test("rejects altered signatures and reports insufficient balance", async () => {
  await withApi(async ({ baseUrl, service }) => {
    const unfundedWallet = new Wallet();
    const recipient = new Wallet();
    const transaction = unfundedWallet.createTransaction(recipient.address, 10);
    transaction.amount = 11;

    const invalidSignatureResponse = await fetch(
      `${baseUrl}/api/transactions`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(transaction),
      },
    );
    assert.equal(invalidSignatureResponse.status, 400);

    const unfundedTransaction = unfundedWallet.createTransaction(
      recipient.address,
      10,
    );
    const insufficientFundsResponse = await fetch(
      `${baseUrl}/api/transactions`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(unfundedTransaction),
      },
    );
    assert.equal(insufficientFundsResponse.status, 409);

    assert.equal(service.getPendingTransactions().length, 0);
  });
});

test("rejects missing or malformed mining requests", async () => {
  await withApi(async ({ baseUrl }) => {
    const missingBodyResponse = await fetch(`${baseUrl}/api/mining`, {
      method: "POST",
    });
    assert.equal(missingBodyResponse.status, 400);

    const invalidAddressResponse = await fetch(`${baseUrl}/api/mining`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ minerAddress: "invalid-address" }),
    });
    assert.equal(invalidAddressResponse.status, 400);
  });
});

test("returns a JSON 404 for an unknown route", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/api/unknown`);

    assert.equal(response.status, 404);
    assert.deepEqual(await readJson(response), { error: "Not found" });
  });
});


test("registering the same public wallet twice is idempotent", async () => {
  const wallet = new Wallet();
  let storedWallet = null;
  let createCalls = 0;

  const walletRepository = {
    async findWalletByAddress(address) {
      return storedWallet?.address === address ? storedWallet : null;
    },
    async createWallet(address, publicKey) {
      createCalls += 1;
      storedWallet = { address, publicKey };
      return storedWallet;
    },
  };

  await withApi(
    async ({ baseUrl }) => {
      for (const [index, expectedStatus] of [201, 200].entries()) {
        const response = await fetch(`${baseUrl}/api/wallets`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            address: wallet.address,
            publicKey: wallet.publicKey,
            ...(index === 1 ? { privateKey: "must-not-be-returned" } : {}),
          }),
        });
        const body = await readJson(response);

        assert.equal(response.status, expectedStatus);
        assert.deepEqual(body.wallet, {
          address: wallet.address,
          publicKey: wallet.publicKey,
        });
        assert.equal(JSON.stringify(body).includes("must-not-be-returned"), false);
        assert.equal(Object.hasOwn(body.wallet, "privateKey"), false);
      }

      assert.equal(createCalls, 1);
    },
    { walletRepository },
  );
});

test("rejects an address already associated with a different public key", async () => {
  const wallet = new Wallet();
  const walletWithDifferentKey = new Wallet();
  let createCalls = 0;

  const walletRepository = {
    async findWalletByAddress() {
      return {
        address: wallet.address,
        publicKey: walletWithDifferentKey.publicKey,
      };
    },
    async createWallet() {
      createCalls += 1;
    },
  };

  await withApi(
    async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/wallets`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          address: wallet.address,
          publicKey: wallet.publicKey,
        }),
      });

      assert.equal(response.status, 409);
      assert.deepEqual(await readJson(response), {
        error: "Wallet address is already associated with a different public key.",
      });
      assert.equal(createCalls, 0);
    },
    { walletRepository },
  );
});