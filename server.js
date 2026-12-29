/**
 * Configures and starts the Express API server for the blockchain application.
 * Creates a shared BlockchainService-backed app; API endpoints will be added
 * here for transactions, mining, balances, and chain validation.
 */

const express = require("express");
const path = require("node:path");
const Blockchain = require("./blockchain/blockchain");
const BlockchainService = require("./services/blockchainService");
const { createPublicKey } = require("node:crypto");
const Wallet = require("./blockchain/Wallet");
const WalletRepository = require("./repositories/walletRepository");
const {
  createDatabasePool,
  closeDatabaseConnection,
} = require("./config/database");

const BlockRepository = require("./repositories/blockRepository");

const TransactionRepository = require("./repositories/transactionRepository");

const {
  loadPersistedBlockchain,
} = require("./services/persistentBlockchainLoader");

function createApp(service, { walletRepository = null } = {}) {
  if (!service) {
    throw new Error("A blockchain service is required.");
  }

  const app = express();

  // Parse JSON request bodies before API routes.
  app.use(express.json());

  app.use(express.static(path.join(__dirname, "public")));

  // implementation of the API routes for the blockchain application.

  // function to create a consistent error object for API responses, with a message and status code.
  function apiError(message, status = 400) {
    const error = new Error(message);
    error.status = status;
    return error;
  }

  // helper function to validate if a given address is a valid hexadecimal
  //  string of length 64 (representing a blockchain address).
  function isValidAddress(address) {
    return typeof address === "string" && /^[0-9a-f]{64}$/.test(address);
  }

  const blockchainErrorStatuses = new Map([
    ["A transaction is required.", 400],
    ["A valid sender address is required.", 400],
    ["A valid recipient address is required.", 400],
    ["A valid transaction amount is required.", 400],
    ["A valid signature is required for real wallet transfers.", 400],
    ["Invalid transaction signature.", 400],
    ["Insufficient balance.", 409],
  ]);

  function withApiErrors(handler) {
    return (request, response, next) => {
      Promise.resolve()
        .then(() => handler(request, response))
        .catch((error) => {
          if (!error.status && blockchainErrorStatuses.has(error.message)) {
            error.status = blockchainErrorStatuses.get(error.message);
          }

          next(error);
        });
    };
  }

  // API route to retrieve the current blockchain.
  app.get(
    "/api/chain",
    withApiErrors((request, response) => {
      response.json({ chain: service.getChain() });
    }),
  );

  // API route to check the validity of the blockchain.
  app.get(
    "/api/chain/validity",
    withApiErrors((request, response) => {
      response.json({ valid: service.isChainValid() });
    }),
  );

  // API route to check the balance of a specific address in the blockchain.
  app.get(
    "/api/balances/:address",
    withApiErrors((request, response) => {
      const address = request.params.address.trim();

      if (!isValidAddress(address)) {
        throw apiError("A valid address is required.", 400);
      }

      response.json({ address, balance: service.getBalance(address) });
    }),
  );

  // API route to submit a new transaction to the blockchain.

  /* It checks if the request body contains a valid transaction object,
    and if so, it submits the transaction to the blockchain service and 
    returns a success response. If the transaction is invalid, it throws
     an error with an appropriate status code. */

  app.post(
    "/api/transactions",
    withApiErrors(async (request, response) => {
      const body = request.body;

      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw apiError("A valid transaction object is required.", 400);
      }

      const { fromAddress, toAddress, amount, publicKey, signature } = body;

      if (
        !isValidAddress(fromAddress) ||
        !isValidAddress(toAddress) ||
        !Number.isFinite(amount) ||
        amount <= 0 ||
        typeof publicKey !== "string" ||
        !publicKey.trim() ||
        typeof signature !== "string" ||
        !signature.trim()
      ) {
        throw apiError("A valid signed transaction is required.", 400);
      }

      // Pass only transaction fields; never echo unrelated input such as a private key.

      const transaction = {
        fromAddress,
        toAddress,
        amount,
        publicKey,
        signature,
      };

      await service.submitTransaction(transaction);
      response.status(201).json({
        message: "Transaction submitted successfully.",
        transaction,
      });
    }),
  );

  // API route to mine a new block and add it to the blockchain.
  app.post(
    "/api/mining",
    withApiErrors(async (request, response) => {
      const minerAddress = request.body?.minerAddress;

      if (!isValidAddress(minerAddress)) {
        throw apiError("A valid miner address is required.", 400);
      }

      const block = await service.mineBlock(minerAddress);

      response.status(201).json({
        message: "Block mined successfully.",
        block,
      });
    }),
  );

  // Register a wallet's public address and key without handling its private key.

  app.post(
    "/api/wallets",
    withApiErrors(async (request, response) => {
      if (!walletRepository) {
        throw apiError("Wallet registration is not available currently.", 503);
      }

      const body = request.body;

      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw apiError("A valid wallet object is required.", 400);
      }

      const { address, publicKey } = body;

      if (!isValidAddress(address)) {
        throw apiError("A valid wallet address is required.", 400);
      }

      if (typeof publicKey !== "string" || !publicKey.trim()) {
        throw apiError("A valid public key is required.", 400);
      }

      let parsedPublicKey;

      try {
        parsedPublicKey = createPublicKey(publicKey);
      } catch (error) {
        throw apiError("Invalid public key format.", 400);
      }

      if (
        parsedPublicKey.asymmetricKeyType !== "ec" ||
        parsedPublicKey.asymmetricKeyDetails?.namedCurve !== "secp256k1"
      ) {
        throw apiError(
          "Public key must be an EC key using the secp256k1 curve.",
          400,
        );
      }

      if (Wallet.addressFromPublicKey(publicKey) !== address) {
        throw apiError("Wallet address does not match the public key.", 400);
      }

      const existingWallet =
        await walletRepository.findWalletByAddress(address);

      if (existingWallet) {
        if (existingWallet.publicKey !== publicKey) {
          throw apiError(
            "Wallet address is already associated with a different public key.",
            409,
          );
        }

        response.status(200).json({
          message: "Wallet already registered.",
          wallet: {
            address: existingWallet.address,
            publicKey: existingWallet.publicKey,
          },
        });
        return;
      }

      let storedWallet;

      try {
        storedWallet = await walletRepository.createWallet(address, publicKey);
      } catch (error) {
        if (error.cause?.code !== "23505") {
          throw error;
        }

        // Recheck after a unique-key race so identical concurrent requests are idempotent.
        const concurrentlyRegisteredWallet =
          await walletRepository.findWalletByAddress(address);

        if (!concurrentlyRegisteredWallet) {
          throw apiError("Wallet address is already registered.", 409);
        }

        if (concurrentlyRegisteredWallet.publicKey !== publicKey) {
          throw apiError(
            "Wallet address is already associated with a different public key.",
            409,
          );
        }

        response.status(200).json({
          message: "Wallet already registered.",
          wallet: {
            address: concurrentlyRegisteredWallet.address,
            publicKey: concurrentlyRegisteredWallet.publicKey,
          },
        });
        return;
      }

      response.status(201).json({
        message: "Wallet registered successfully.",
        wallet: {
          address: storedWallet.address,
          publicKey: storedWallet.publicKey,
        },
      });
    }),
  );
  // API route to get the list of pending transactions in the blockchain.
  app.get(
    "/api/transactions/pending",
    withApiErrors(async (request, response) => {
      const pendingTransactions = await service.getPendingTransactions();
      response.json({ pendingTransactions });
    }),
  );

  // Return a consistent JSON response for unknown routes.
  app.use((request, response) => {
    response.status(404).json({ error: "Not found" });
  });

  // Convert parsing and other errors into JSON responses.
  app.use((error, request, response, next) => {
    if (response.headersSent) {
      return next(error);
    }

    const statusCode =
      Number.isInteger(error.status) &&
      error.status >= 400 &&
      error.status < 500
        ? error.status
        : 500;

    if (statusCode >= 500) {
      console.error(error);
    }

    response.status(statusCode).json({
      error: statusCode < 500 ? error.message : "Internal server error",
    });
  });

  return app;
}

// create a shared BlockchainService instance for the app.

const blockchain = new Blockchain();
const blockchainService = new BlockchainService(blockchain);
const app = createApp(blockchainService);

/**
 * Initialize PostgreSQL-backed blockchain state and start the Express server.
 *
 * Startup is intentionally cancelled if database loading or chain validation
 * fails.
 *
 * @returns {Promise<void>}
 */
async function startServer() {
  const port = Number(process.env.PORT || 3000);

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid port number. PORT must be between 1 and 65535.`);
  }

  const databasePool = createDatabasePool();

  try {
    await databasePool.query("SELECT 1");

    const blockRepository = new BlockRepository(databasePool);

    const transactionRepository = new TransactionRepository(databasePool);

    const walletRepository = new WalletRepository(databasePool);

    const blockchain = await loadPersistedBlockchain(
      blockRepository,
      transactionRepository,
    );

    const blockchainService = new BlockchainService(blockchain, {
      databasePool,
      blockRepository,
      transactionRepository,
    });

    const app = createApp(blockchainService, { walletRepository });

    app.listen(port, () => {
      console.log(`Blockchain API listening on port ${port}`);
    });
  } catch (error) {
    await closeDatabaseConnection(databasePool);
    throw error;
  }
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error("Failed to initialize blockchain:", error);
    process.exitCode = 1;
  });
}
module.exports = {
  app,
  createApp,
  startServer,
};
