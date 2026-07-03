# Salesforce Metadata Comparator

Compare metadata (Apex classes, triggers, objects, fields, flows — anything the
Metadata API exposes) across multiple Salesforce orgs from a local web app.

## How it works

- **Backend** (`server/`) — Express + [jsforce](https://jsforce.github.io).
  Authenticates to each org with its **instance URL + session ID**, lists
  metadata types/components from the base org, and fetches a chosen component
  from every connected org.
- **Frontend** (`client/`) — React + Vite with a side-by-side diff viewer.

Session IDs are held **in server memory only** and are never written to disk.
Restarting the server clears all connected orgs.

## Setup

```bash
npm run setup      # installs root, server, and client dependencies
```

## Run

```bash
npm run dev        # starts the API (http://localhost:3001) and UI (http://localhost:5173)
```

Open http://localhost:5173.

## Usage

1. **Add environments** — two ways:
   - **Import from Salesforce CLI** (recommended) — expand the CLI panel to see
     every org you've already authorized with `sf org login`. Click *add* and
     the app pulls a fresh access token for you. Tokens are auto-refreshed via
     the CLI when they expire, so you never re-paste credentials.
   - **Manually** — paste an instance URL + session ID. Instance URL looks like
     `https://your-org.my.salesforce.com` (or `*.sandbox.my.salesforce.com`).
     A session ID is the *Access Token* from `sf org display --target-org <alias>`
     or the `sid` cookie.

   The first org added becomes the base; switch it with the radio buttons.
2. **Pick metadata** — choose a type (loaded from the base org), then either:
   - **Single component** — pick one component and diff it across orgs.
   - **Whole type (matrix)** — compare every component of the type at once and
     get a grid of which components match / differ / are missing per org. Use
     the filter box to scope the set. Click any row to drill into its diff.
3. **Compare** — the component(s) are fetched from every org.
   - In single mode: a per-org summary shows *identical* or *+added / −removed*
     lines vs the base, plus an explicit "No data present" state, and a
     side-by-side diff against any target org.
   - In matrix mode: ✓ identical · ≠ differs · – not present · ! error.

## How each type is fetched

| Category | Types | Source | Diff format |
|----------|-------|--------|-------------|
| Code | ApexClass, ApexTrigger, ApexPage, ApexComponent | Tooling API (`Body`/`Markup`) | raw source |
| Everything else | CustomObject, CustomField, Flow, Layout, PermissionSet, … | Metadata API (`metadata.read`) | canonical JSON |

## Notes & limits

- Session IDs expire; if a call fails with an auth error, re-add the org with a
  fresh session ID.
- Some metadata types (e.g. `CustomField`) use compound full names like
  `Account.MyField__c` — that's what appears in the component list.
- A few types that the Metadata API requires folder context for (Reports,
  Dashboards, EmailTemplates, Documents) may list incompletely; everything else
  works through the unified path.
