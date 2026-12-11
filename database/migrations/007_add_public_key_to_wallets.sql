
-- This migration adds an address only rows to remain valid.
-- A public key cannot be required for all wallets, but if it is present,
-- it must be non-empty.


-- require a non-empty key for all new wallet recordes in the repository. 

ALTER TABLE wallets
ADD COLUMN public_key TEXT;

ALTER TABLE wallets
ADD CONSTRAINT wallets_public_key_nonempty_check
CHECK (
    public_key IS NULL
    OR length(btrim(public_key)) > 0
);





