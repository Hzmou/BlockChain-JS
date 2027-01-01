# Dashboard UX and Explorer Plan

## Branch

```bash
git switch -c feat/dashboard-ux-and-explorer
```

Create the branch from the latest `main`.

## Goal

Improve the dashboard's visual design and accessibility, add useful blockchain
explorer workflows, and protect existing behavior with browser-level regression
tests. Keep the current vanilla JavaScript and Vite setup; a React migration is
out of scope for this branch.

## Current State

- `public/index.html` contains the dashboard, wallet, backup/recovery, balance,
  pending transaction, blockchain, mining, and transaction sections.
- `public/app.js` fetches and renders chain and pending-transaction data.
- The API already provides `GET /api/chain`, `GET /api/transactions/pending`,
  `GET /api/chain/validity`, and wallet balance lookup.
- `public/styles.css` provides basic layout and responsive styling.
- Tests use Node's built-in test runner. There is no browser automation setup
  yet.

## Scope

### Included

- Refresh the dashboard layout, visual hierarchy, and responsive behavior.
- Improve accessibility, form feedback, and loading, empty, and error states.
- Add search and filtering for the chain and pending transactions.
- Add useful block and transaction detail views using data available from the
  existing API.
- Add browser-level regression coverage for important UI and wallet workflows.

### Not included

- Migrating the application to React or another frontend framework.
- Adding authentication, user accounts, or wallet custody.
- Persisting plaintext private keys or passphrases.
- Introducing new blockchain behavior or broad API changes unrelated to
  explorer workflows.
- Adding pagination or server-side search unless the existing data volume
  makes client-side filtering inadequate.

## Security and Accessibility Boundaries

- Keep private keys and backup passphrases out of API requests, logs, and
  rendered UI. Wallet registration should send public wallet fields only.
- Render API-provided values as text; do not inject untrusted values as HTML.
- Preserve semantic HTML, keyboard navigation, visible focus, and accessible
  labels/status announcements.
- Ensure explorer controls and results work at narrow viewport widths.
- Do not describe this educational application as production wallet custody.

## Implementation Phases

### Phase 1: Dashboard visual and accessibility refresh

1. Review the existing dashboard sections and identify the key user actions:
   checking network status, selecting a wallet, inspecting activity, and
   sending or mining.
2. Choose a visual direction and establish consistent CSS variables for
   colors, spacing, typography, borders, and focus states.
3. Rework the header and dashboard sections into a clear responsive layout
   using the existing HTML and CSS stack.
4. Improve loading, success, empty, and error feedback without hiding
   actionable errors.
5. Check form labels, heading order, keyboard access, focus visibility,
   contrast, and small-screen behavior.
6. Verify existing wallet creation, backup/restore, transaction, mining, and
   refresh workflows still behave as before.

### Phase 2: Blockchain explorer workflows

1. Add search and filters for blocks and transactions using the currently
   loaded chain and pending-transaction data.
2. Define supported searches and filters, such as block index/hash and
   transaction sender, recipient, or status.
3. Add a detail view for a selected block, including its metadata and
   transactions.
4. Add a transaction detail view showing its available public fields and
   whether it is pending or included in a block.
5. Provide clear no-results and invalid-search feedback, plus a way to clear
   filters and return to the full result list.
6. Keep filtering behavior testable and separate from DOM rendering where
   practical. Add API changes only if the existing responses cannot support
   the agreed workflows.

### Phase 3: Browser regression tests

1. Select and configure a browser automation tool, such as Playwright, if no
   existing project tooling can cover browser interactions. Keep any new
   dependency limited to development/testing.
2. Add a test command for the browser suite and document prerequisites for
   running it.
3. Cover dashboard rendering, responsive layout, search/filter behavior,
   detail views, empty results, and error feedback.
4. Cover the critical wallet flow: export a backup, reload, restore it, select
   the wallet, and sign a transaction.
5. Cover failed wallet registration and confirm the failed restore does not
   add a wallet to the session.
6. Verify browser requests contain only public wallet fields and do not expose
   a private key or backup passphrase.
7. Use isolated test data or mocked API responses for browser tests; do not
   point automated tests at production data.

### Phase 4: Verification and handoff

1. Run the existing test suite and frontend build:

   ```bash
   npm test
   npm run build:client
   ```

2. Run the new browser tests and any required PostgreSQL integration tests
   against a dedicated test database.
3. Manually inspect the dashboard at desktop and mobile viewport sizes.
4. Check the final diff for unrelated changes, secrets, unsafe rendering, and
   regressions to wallet handling.
5. Update `README.md` with the explorer controls and browser-test instructions
   if they introduce new setup steps.

## Acceptance Criteria

- The dashboard has a consistent, readable layout on desktop and mobile.
- Primary actions and statuses are clear and accessible by keyboard.
- Users can search/filter available block and transaction data and inspect
  useful details.
- Empty, loading, and error states are understandable and recoverable.
- Existing wallet backup/restore and transaction workflows continue to work.
- Browser tests cover the principal explorer and wallet flows, including
  failed registration.
- No private keys or passphrases are sent to the server or rendered.
- `npm test`, `npm run build:client`, and the browser suite pass.

## Risks and Decisions

- **Scope creep:** Keep redesign work and explorer work within the existing
  framework; do not combine this branch with a React migration.
- **Dataset size:** Client-side filtering is appropriate for the current
  dashboard data. Revisit server-side search or pagination only if real data
  volume requires it.
- **Browser test setup:** Browser automation may require an additional
  development dependency and browser installation. Document setup and keep
  tests deterministic.
- **Security:** Browser tests should use disposable wallets and test data.
  Never use real wallet secrets or production databases.

## Suggested Pull Request Checklist

- [ ] Dashboard layout and styling are responsive.
- [ ] Accessibility and status feedback have been reviewed.
- [ ] Explorer search/filter and detail workflows are implemented.
- [ ] Browser tests cover explorer and wallet regression paths.
- [ ] No private key or passphrase is exposed by UI or API requests.
- [ ] `npm test`, `npm run build:client`, and browser tests pass.
- [ ] README setup instructions are current.
- [ ] Final diff contains no unrelated changes or secrets.
