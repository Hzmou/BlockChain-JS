const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
require("dotenv").config();

const { Pool } = require("pg");
const BlockRepository = require("../repositories/blockRepository");
const TransactionRepository = require("../repositories/transactionRepository");
const WalletRepository = require("../repositories/walletRepository");
const Wallet = require("../blockchain/Wallet");

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (testDatabaseUrl && process.env.DATABASE_URL) {
  const testDatabase = new URL(testDatabaseUrl);
  const applicationDatabase = new URL(process.env.DATABASE_URL);

  if (
    testDatabase.host === applicationDatabase.host &&
    testDatabase.pathname === applicationDatabase.pathname
  ) {
    throw new Error("TEST_DATABASE_URL must point to a separate test database.");
  }
}

const databasePool = testDatabaseUrl
  ? new Pool({ connectionString: testDatabaseUrl })
  : null;

const walletRepository = databasePool
  ? new WalletRepository(databasePool)
  : null;

const blockRepository = databasePool
  ? new BlockRepository(databasePool)
  : null;

const transactionRepository = databasePool
  ? new TransactionRepository(databasePool)
  : null;

function address() {
  return crypto.randomBytes(32).toString("hex");
}

test(
  "repositories create and read wallets, blocks, and transactions",
  {
    skip:
      !databasePool &&
      "Set TEST_DATABASE_URL to use a dedicated migrated test database.",
  },
  async () => {
    const senderWallet = new Wallet();
    const senderAddress = senderWallet.address;
    const recipientAddress = address();
    const blockHash = crypto.randomBytes(32).toString("hex");
    const publicKey = senderWallet.publicKey;

    let wallet;
    let block;
    let pendingTransaction;

    try {
      wallet = await walletRepository.createWallet(senderAddress, publicKey);

      assert.equal(wallet.address, senderAddress);
      assert.equal(wallet.publicKey, publicKey);

      const foundWallet =
        await walletRepository.findWalletByAddress(senderAddress);
      assert.equal(foundWallet.address, senderAddress);
      assert.equal(foundWallet.publicKey, publicKey);

      const listedWallet = (await walletRepository.listWallets()).find(
        (candidate) => candidate.address === senderAddress,
      );
      assert.equal(listedWallet.publicKey, publicKey);

      await assert.rejects(
        () => walletRepository.createWallet("invalid-address", publicKey),
        (error) => error.cause?.code === "23514",
      );

      await assert.rejects(
        () => walletRepository.createWallet(senderAddress, publicKey),
        (error) =>
          error.message.includes("Repository operation failed") &&
          error.cause?.code === "23505",
      );

      const latestBlock = await blockRepository.findLatestBlock();
      const nextBlockIndex = latestBlock ? latestBlock.index + 1 : 0;

      block = await blockRepository.createBlock({
        index: nextBlockIndex,
        timestamp: Date.now(),
        hash: blockHash,
        previousHash: "0",
        nonce: 0,
      });

      assert.equal(block.hash, blockHash);

      await assert.rejects(
        () =>
          blockRepository.createBlock({
            index: nextBlockIndex,
            timestamp: Date.now(),
            hash: blockHash,
            previousHash: "0",
            nonce: 0,
          }),
        (error) =>
          error.message.includes("Repository operation failed") &&
          error.cause?.code === "23505",
      );

      pendingTransaction =
        await transactionRepository.createPendingTransaction({
          fromAddress: senderAddress,
          toAddress: recipientAddress,
          amount: 25,
          publicKey,
          signature: "test-signature",
        });

      const pendingTransactions =
        await transactionRepository.listPendingTransactions();

      assert.equal(
        pendingTransactions.some(
          (transaction) => transaction.id === pendingTransaction.id,
        ),
        true,
      );

      await transactionRepository.attachTransactionsToBlock(
        [pendingTransaction.id],
        block.id,
      );

      const confirmedTransactions =
        await transactionRepository.markTransactionsConfirmed(
          [pendingTransaction.id],
          block.id,
        );

      assert.equal(confirmedTransactions[0].status, "confirmed");
      assert.equal(confirmedTransactions[0].blockId, block.id);

      const blockTransactions =
        await blockRepository.findBlockTransactions(block.id);

      assert.equal(blockTransactions.length, 1);
      assert.equal(blockTransactions[0].transactionPosition, 0);

      const blocks = await blockRepository.listBlocks();

      for (let index = 1; index < blocks.length; index += 1) {
        assert.ok(
          blocks[index].index > blocks[index - 1].index,
          "Blocks must be returned in ascending block index order",
        );
      }
    } finally {
      if (databasePool) {
        await databasePool.query(
          "DELETE FROM transactions WHERE id = $1",
          [pendingTransaction?.id ?? -1],
        );
        await databasePool.query("DELETE FROM blocks WHERE id = $1", [
          block?.id ?? -1,
        ]);
        await databasePool.query(
          "DELETE FROM wallets WHERE address = $1",
          [senderAddress],
        );
      }
    }
  },
);



test.after(async () => {
  if (databasePool) {
    await databasePool.end();
  }
});

