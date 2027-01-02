/**
 * This will serve as the main entry point for the client-side application,
 * handling user interactions and updating the UI based on the blockchain's state.
 * @author Hamza Zm
 * @version 1.0
 * @license MIT
 * @description This script manages the user interface for interacting with the blockchain,
 * including displaying the blockchain, pending transactions, and wallet balances.
 * It also handles user actions like creating transactions, mining blocks, and validating the blockchain.
 */

import {
  createBrowserWallet,
  createSignedTransaction,
  restoreBrowserWallet,
} from "./browser-wallet.mjs";

import {
  createWalletSession,
  walletRegistrationPayload,
} from "./wallet-session.mjs";

import { createWalletBackup, decryptWalletBackup } from "./wallet-backup.mjs";

// Wallet objects, including private keys, exist only in this page's memory.
// Private keys are never persisted or sent to the server.

const walletSession = createWalletSession();

// Cache the HTML elements that the client will update.
const elements = {
  createWalletButton: document.querySelector("#create-wallet-button"),
  walletStatus: document.querySelector("#wallet-status"),
  activeWalletSelect: document.querySelector("#active-wallet-select"),
  createdWalletAddress: document.querySelector("#created-wallet-address"),
  apiStatus: document.querySelector("#api-status"),
  chainValidity: document.querySelector("#chain-validity"),
  refreshButton: document.querySelector("#refresh-button"),
  balanceForm: document.querySelector("#balance-form"),
  walletAddress: document.querySelector("#wallet-address"),
  balance: document.querySelector("#balance"),
  actionStatus: document.querySelector("#action-status"),
  senderWalletSelect: document.querySelector("#sender-wallet-select"),

  pendingCount: document.querySelector("#pending-count"),
  pendingTransactions: document.querySelector("#pending-transactions"),

  blockCount: document.querySelector("#block-count"),
  blockchain: document.querySelector("#blockchain"),

  transactionForm: document.querySelector("#transaction-form"),
  recipientAddress: document.querySelector("#recipient-address"),
  transactionAmount: document.querySelector("#transaction-amount"),
  transactionSubmitButton: document.querySelector("#transaction-submit-button"),
  transactionStatus: document.querySelector("#transaction-status"),

  miningForm: document.querySelector("#mining-form"),
  minerAddress: document.querySelector("#miner-address"),
  miningStatus: document.querySelector("#mining-status"),
  miningSubmitButton: document.querySelector("#mine-button"),

  walletBackupForm: document.querySelector("#wallet-backup-form"),
  backupPassphrase: document.querySelector("#backup-passphrase"),
  backupPassphraseConfirm: document.querySelector("#backup-passphrase-confirm"),
  backupExportButton: document.querySelector("#backup-export-button"),
  walletRestoreForm: document.querySelector("#wallet-restore-form"),
  walletBackupFile: document.querySelector("#wallet-backup-file"),
  restorePassphrase: document.querySelector("#restore-passphrase"),
  walletRestoreButton: document.querySelector("#wallet-restore-button"),
  walletRecoveryStatus: document.querySelector("#wallet-recovery-status"),
};

// Wallet addresses are SHA-256 hashes represented as 64 lowercase hex characters.
const addressPattern = /^[0-9a-f]{64}$/;

// Used to identify the most recent balance request.
let balanceRequestId = 0;

/**
 * Display a status message near the wallet balance form.
 *
 * @param {string} message - The message to display.
 * @param {string} [type="info"] - The status category used by the stylesheet.
 */
function showStatus(message, type = "info") {
  if (!elements.actionStatus) {
    return;
  }

  elements.actionStatus.textContent = message;
  elements.actionStatus.dataset.type = type;
}

/**
 * Send a request to the Express API and return its JSON body.
 *
 * @param {string} url - The API endpoint to request.
 * @returns {Promise<Object>} The decoded JSON response body.
 * @throws {Error} If the request fails or the API returns an error response.
 */
async function requestJson(url, options = {}) {
  const response = await fetch(url, options);
  const body = await response.json();

  // The API uses { error: "..." } for failed requests.
  if (!response.ok) {
    throw new Error(body.error || "The request failed.");
  }

  return body;
}

/**
 * Retrieve the current blockchain.
 *
 * @returns {Promise<Object>} The response containing the blockchain.
 */
async function getChain() {
  return requestJson("/api/chain");
}

/**
 * Retrieve the blockchain validity status.
 *
 * @returns {Promise<Object>} The response containing the validity status.
 */
async function getChainValidity() {
  return requestJson("/api/chain/validity");
}

/**
 * Retrieve the balance for a wallet address.
 *
 * @param {string} address - The wallet address to check.
 * @returns {Promise<Object>} The response containing the wallet balance.
 */
async function getBalance(address) {
  return requestJson(`/api/balances/${address}`);
}

/**
 * Retrieve all pending transactions.
 *
 * @returns {Promise<Object>} The response containing pending transactions.
 */
async function getPendingTransactions() {
  return requestJson("/api/transactions/pending");
}

/**
 * Render the pending transactions returned by the API.
 *
 * @param {Array<Object>} transactions - The pending transactions to display.
 */
function renderPendingTransactions(transactions) {
  elements.pendingCount.textContent = transactions.length;
  elements.pendingTransactions.replaceChildren();

  if (transactions.length === 0) {
    const emptyMessage = document.createElement("p");
    emptyMessage.textContent = "No pending transactions.";
    elements.pendingTransactions.append(emptyMessage);
    return;
  }

  const list = document.createElement("ul");

  for (const transaction of transactions) {
    const item = document.createElement("li");

    // textContent safely renders data without interpreting it as HTML.
    item.textContent =
      `${transaction.fromAddress} -> ` +
      `${transaction.toAddress}: ` +
      `${transaction.amount}`;
    list.append(item);
  }

  elements.pendingTransactions.append(list);
}

/**
 * Render the blockchain blocks returned by the API.
 *
 * @param {Array<Object>} chain - The blocks to display.
 */
function renderChain(chain) {
  elements.blockCount.textContent = chain.length;
  const rows = document.querySelector("#blockchain-rows");
  rows.replaceChildren();

  if (chain.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 5;
    cell.textContent = "No blocks available in the chain.";
    row.append(cell);
    rows.append(row);
    return;
  }

  for (const block of chain) {
    const row = document.createElement("tr");
    const values = [
      block.index,
      block.timestamp,
      block.hash,
      block.previousHash,
      block.transactions.length,
    ];

    for (const value of values) {
      const cell = document.createElement("td");
      cell.textContent = String(value);
      row.append(cell);
    }

    rows.append(row);
  }
}

/**
 * Load and render the read-only dashboard data from the API.
 *
 * The independent API requests run concurrently so the dashboard can refresh
 * without waiting for each request to finish serially.
 */
async function refreshData() {
  elements.apiStatus.textContent = "Loading...";
  elements.apiStatus.dataset.state = "loading";
  elements.chainValidity.textContent = "Checking...";
  elements.chainValidity.dataset.state = "loading";

  try {
    const address = elements.walletAddress.value.trim();
    const hasValidAddress = addressPattern.test(address);
    const refreshBalanceRequestId = hasValidAddress
      ? ++balanceRequestId
      : balanceRequestId;
    const balanceRequest = hasValidAddress
      ? getBalance(address)
      : Promise.resolve(null);

    const [chainBody, validityBody, pendingBody, balanceBody] =
      await Promise.all([
        getChain(),
        getChainValidity(),
        getPendingTransactions(),
        balanceRequest,
      ]);

    elements.apiStatus.textContent = "Online";
    elements.apiStatus.dataset.state = "online";

    elements.chainValidity.textContent = validityBody.valid ? "Valid" : "Invalid";
    elements.chainValidity.dataset.state = validityBody.valid ? "valid" : "invalid";

    renderChain(chainBody.chain);
    renderPendingTransactions(pendingBody.pendingTransactions);

    if (balanceBody && refreshBalanceRequestId === balanceRequestId) {
      elements.balance.textContent = balanceBody.balance;
    }
  } catch (error) {
    elements.apiStatus.textContent = "Unavailable";
    elements.apiStatus.dataset.state = "unavailable";
    elements.chainValidity.textContent = "Unknown";
    elements.chainValidity.dataset.state = "unknown";
    showStatus(error.message, "error");
  }
}

// Refresh the dashboard when the user clicks the refresh button.
elements.refreshButton.addEventListener("click", refreshData);

/**
 * Look up a wallet balance when the balance form is submitted.
 *
 * @param {SubmitEvent} event - The form submission event.
 * @returns {Promise<void>} Resolves after the balance lookup completes.
 */
async function handleBalanceSubmit(event) {
  event.preventDefault();

  const address = elements.walletAddress.value.trim();

  if (!addressPattern.test(address)) {
    elements.balance.textContent = "--";
    showStatus("Enter a valid 64-character wallet address.", "error");
    return;
  }

  // Ignore responses from older requests if a newer lookup finishes first.
  const requestId = ++balanceRequestId;
  showStatus("Loading balance...");

  try {
    const body = await getBalance(address);

    if (requestId !== balanceRequestId) {
      return;
    }

    elements.balance.textContent = body.balance;
    showStatus("Balance loaded.", "success");
  } catch (error) {
    if (requestId !== balanceRequestId) {
      return;
    }

    elements.balance.textContent = "--";
    showStatus(error.message, "error");
  }
}

elements.balanceForm.addEventListener("submit", handleBalanceSubmit);

/**
 * Create a browser wallet and add it to the session only after API registration.
 *
 * @returns {Promise<void>} Resolves after registration or displays an error.
 */
async function handleCreateWallet() {
  let candidateWallet = null;
  elements.createWalletButton.disabled = true;

  try {
    candidateWallet = createBrowserWallet();
    await requestJson("/api/wallets", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(walletRegistrationPayload(candidateWallet)),
    });

    walletSession.add(candidateWallet);
    const registeredWallet = candidateWallet.address;
    candidateWallet = null;

    selectActiveWallet(registeredWallet);
    elements.walletStatus.textContent = "New wallet created and registered.";
  } catch (error) {
    candidateWallet?.privateKey.fill(0);
    elements.walletStatus.textContent =
      `Wallet registration failed; it was not added to this session. ` +
      `${error.message} Select Create Wallet to try again.`;
    showStatus("Wallet registration failed.", "error");
  } finally {
    elements.createWalletButton.disabled = false;
  }
}

/**
 * Encrypt the active session wallet and download it as a JSON backup file.
 *
 * @param {SubmitEvent} event - The backup form submission event.
 * @returns {Promise<void>} Resolves after the backup is processed.
 */
async function handleWalletBackupSubmit(event) {
  event.preventDefault();
  let downloadUrl;

  elements.backupExportButton.disabled = true;
  elements.walletRecoveryStatus.textContent = "Creating encrypted backup...";

  try {
    const wallet = walletSession.activeWallet;
    const passphrase = elements.backupPassphrase.value;
    const confirmation = elements.backupPassphraseConfirm.value;

    if (!wallet || walletSession.get(wallet.address) !== wallet) {
      throw new Error("Select a wallet in this browser session first.");
    }
    if (passphrase !== confirmation) {
      throw new Error("Passphrases do not match.");
    }

    const backupJson = await createWalletBackup(wallet, passphrase);
    const backupBlob = new Blob([backupJson], { type: "application/json" });

    downloadUrl = URL.createObjectURL(backupBlob);

    const downloadLink = document.createElement("a");
    downloadLink.href = downloadUrl;
    downloadLink.download = `wallet-backup-${wallet.address.slice(0, 8)}.json`;
    document.body.append(downloadLink);
    downloadLink.click();
    downloadLink.remove();

    elements.walletRecoveryStatus.textContent =
      "Encrypted backup downloaded. Store it and its passphrase safely.";
  } catch (error) {
    elements.walletRecoveryStatus.textContent =
      `Backup failed: ${error.message}`;
  } finally {
    if (downloadUrl) {
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    }

    elements.backupPassphrase.value = "";
    elements.backupPassphraseConfirm.value = "";
    elements.backupExportButton.disabled = false;
  }
}

elements.walletBackupForm.addEventListener("submit", handleWalletBackupSubmit);

elements.createWalletButton.addEventListener("click", handleCreateWallet);

/**
 * Restore a wallet from an encrypted backup and register its public details.
 *
 * @param {SubmitEvent} event - The restore form submission event.
 * @returns {Promise<void>} Resolves after restoration or displays an error.
 */
async function handleWalletRestoreSubmit(event) {
  event.preventDefault();

  const file = elements.walletBackupFile.files?.[0];
  let decrypted = null;
  let restoredWallet = null;

  elements.walletRestoreButton.disabled = true;
  elements.walletRecoveryStatus.textContent = "Restoring wallet...";

  try {
    if (!file) {
      throw new Error("Choose a wallet backup file.");
    }

    // Match the 16 KiB limit enforced by wallet-backup.mjs before reading.
    if (file.size > 16 * 1024) {
      throw new Error("Wallet backup file is too large.");
    }

    decrypted = await decryptWalletBackup(
      await file.text(),
      elements.restorePassphrase.value,
    );

    // Derives the public key from the private key and checks the backup address.
    restoredWallet = restoreBrowserWallet(
      decrypted.privateKey,
      decrypted.address,
    );

    // This payload contains only the address and public key.
    await requestJson("/api/wallets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(walletRegistrationPayload(restoredWallet)),
    });

    const address = restoredWallet.address;
    const existingWallet = walletSession.get(address);

    if (existingWallet) {
      // Avoid replacing a wallet already in this session or retaining an extra key copy.
      restoredWallet.privateKey.fill(0);
    } else {
      walletSession.add(restoredWallet);
    }
    restoredWallet = null; // Ownership is in the session, or its key was cleared.

    selectActiveWallet(address);
    elements.walletRecoveryStatus.textContent =
      "Wallet restored and registered successfully.";
    elements.walletStatus.textContent = "Restored wallet selected.";
  } catch (error) {
    elements.walletRecoveryStatus.textContent =
      `Wallet restore failed: ${error.message}`;
  } finally {
    decrypted?.privateKey.fill(0);
    restoredWallet?.privateKey.fill(0);
    elements.restorePassphrase.value = "";
    elements.walletBackupFile.value = "";
    elements.walletRestoreButton.disabled = false;
  }
}

elements.walletRestoreForm.addEventListener(
  "submit",
  handleWalletRestoreSubmit,
);


elements.activeWalletSelect.addEventListener("change", () => {
  selectActiveWallet(elements.activeWalletSelect.value);
});

elements.senderWalletSelect.addEventListener("change", () => {
  selectActiveWallet(elements.senderWalletSelect.value);
});

renderWalletSelector();

/**
 * Submit a signed transaction to the blockchain API.
 *
 * @param {Object} transaction - The signed transaction to submit.
 * @returns {Promise<Object>} The API response.
 */
async function submitTransaction(transaction) {
  return requestJson("/api/transactions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(transaction),
  });
}

/**
 * Handle the submission of a transaction form.
 *
 * @param {SubmitEvent} event - The transaction form submission event.
 * @returns {Promise<void>} Resolves after the transaction is processed.
 */
async function handleTransactionSubmit(event) {
  event.preventDefault();

  const senderAddress = elements.senderWalletSelect.value;
  const browserWallet = walletSession.get(senderAddress);

  if (!browserWallet) {
    const message = "Select a registered wallet before sending.";
    elements.transactionStatus.textContent = message;
    showStatus(message, "error");
    return;
  }

  const toAddress = elements.recipientAddress.value.trim();
  const amount = Number(elements.transactionAmount.value);

  if (!addressPattern.test(toAddress)) {
    elements.transactionStatus.textContent = "Invalid recipient address.";
    showStatus("Invalid recipient address.", "error");
    return;
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    elements.transactionStatus.textContent = "Invalid transaction amount.";
    showStatus("Invalid transaction amount.", "error");
    return;
  }

  elements.transactionSubmitButton.disabled = true;
  elements.transactionSubmitButton.textContent = "Submitting...";
  elements.transactionStatus.textContent =
    "Signing and submitting transaction.";

  try {
    const signedTransaction = createSignedTransaction(
      browserWallet,
      toAddress,
      amount,
    );

    await submitTransaction(signedTransaction);
    elements.transactionStatus.textContent =
      "Transaction submitted successfully.";

    elements.recipientAddress.value = "";
    elements.transactionAmount.value = "";
    elements.walletAddress.value = senderAddress;

    await refreshData();
  } catch (error) {
    const message =
      error.message == "Insufficient balance for transaction."
        ? "Insufficient balance in the selected sender wallet."
        : error.message || "Failed to submit transaction.";
    elements.transactionStatus.textContent = message;
    showStatus(message, "error");
  } finally {
    elements.transactionSubmitButton.disabled = false;
    elements.transactionSubmitButton.textContent = "Submit transaction";
  }
}

elements.transactionForm.addEventListener("submit", handleTransactionSubmit);

/**
 * Request a new block for a miner address.
 *
 * @param {string} minerAddress - The address receiving the mining reward.
 * @returns {Promise<Object>} The API response.
 */
async function mineBlock(minerAddress) {
  return requestJson("/api/mining", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ minerAddress }),
  });
}

/**
 * Mine a block and refresh the dashboard state.
 *
 * @param {SubmitEvent} event - The mining form submission event.
 * @returns {Promise<void>} Resolves after mining and dashboard refresh finish.
 */
async function handleMiningSubmit(event) {
  event.preventDefault();

  const minerAddress = walletSession.activeAddress;

  if (!minerAddress || !walletSession.get(minerAddress)) {
    const message = "Create and register a wallet before mining a block.";
    elements.miningStatus.textContent = message;
    showStatus(message, "error");
    return;
  }

  if (!addressPattern.test(minerAddress)) {
    const message = "Enter a valid 64-character miner address.";
    elements.miningStatus.textContent = message;
    showStatus(message, "error");
    return;
  }

  elements.miningSubmitButton.disabled = true;
  elements.miningSubmitButton.textContent = "Mining...";
  elements.miningStatus.textContent = "Mining a new block...";

  try {
    const response = await mineBlock(minerAddress);

    elements.miningStatus.textContent =
      response.message || "Block mined successfully.";
    showStatus("Block mined successfully.", "success");
    elements.walletAddress.value = minerAddress;
    await refreshData();
  } catch (error) {
    const message = error.message || "Failed to mine block.";
    elements.miningStatus.textContent = message;
    showStatus(message, "error");
  } finally {
    elements.miningSubmitButton.disabled = false;
    elements.miningSubmitButton.textContent = "Mine block";
  }
}
elements.miningForm.addEventListener("submit", handleMiningSubmit);

/**
 * Populate both wallet selectors from the wallets held in this browser session.
 */
function renderWalletSelector() {
  const selectors = [elements.activeWalletSelect, elements.senderWalletSelect];

  for (const selector of selectors) {
    selector.replaceChildren();

    const addresses = walletSession.addresses();

    if (addresses.length === 0) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "No wallets available";
      selector.append(option);
      selector.disabled = true;
      continue;
    }

    for (const address of addresses) {
      const option = document.createElement("option");
      option.value = address;
      option.textContent = address;
      selector.append(option);
    }

    selector.value = walletSession.activeAddress ?? "";
    selector.disabled = false;
  }
}

function getActiveWallet() {
  return walletSession.activeWallet;
}

function selectActiveWallet(address) {
  const wallet = walletSession.get(address);
  if (!wallet || !walletSession.select(address)) {
    return;
  }

  renderWalletSelector();

  elements.createdWalletAddress.textContent = address;
  elements.walletAddress.value = address;
  elements.balance.textContent = "--";
  elements.minerAddress.value = address;
  elements.transactionSubmitButton.disabled = false;
  elements.walletStatus.textContent = "Registered wallet selected.";

  showStatus("Active wallet selected.", "success");
  void refreshData();
}

// Load the dashboard data when the page first opens.
refreshData();
