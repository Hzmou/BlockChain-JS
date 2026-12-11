/* Extract the wallet collection and registration payload into this
 small module that both the app and node tests can use. */

export function walletRegistrationPayload(wallet) {
  return {
    address: wallet.address,
    publicKey: wallet.publicKey,
  };
}

export function createWalletSession() {
  const wallets = new Map();
  let activeAddress = null;

  return {
    add(wallet) {
      wallets.set(wallet.address, wallet);
    },

    get(address) {
      return wallets.get(address);
    },

    addresses() {
      return [...wallets.keys()];
    },

    select(address) {
      if (!wallets.has(address)) {
        return false;
      }
      activeAddress = address;
      return true;
    },

    get activeAddress() {
      return activeAddress;
    },

    get activeWallet() {
      return activeAddress ? (wallets.get(activeAddress) ?? null) : null;
    },
  };
}
