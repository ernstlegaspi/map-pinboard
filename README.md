# Map Pinboard

**[Open the live demo](https://map-pinboard-ernstlegaspi.netlify.app/)** and sign in with the reviewer credentials provided separately. After a period of inactivity, the server may take about a minute to wake up. The app retries automatically.

Click or tap the map to drop a pin. The list shows its coordinates and the address returned by OpenStreetMap Nominatim. Hover over a row to preview its marker, or select a row or marker to see the full address. Tap an empty spot to clear the selection. Confirming a deletion removes the pin from both the list and the map.

## Bonus features

- **Draggable pins** — Drag a marker to update its coordinates and address. If you drop it over the list, the map pans to keep the marker visible.
- **`localStorage` persistence** — On refresh, the board shows the account’s last saved pins while it loads the latest data from PostgreSQL.
- **Responsive layouts** — In portrait, tap or drag the **Pin Lists** handle to expand the bottom sheet. In landscape, the sidebar scrolls to the selected pin. Both layouts show the full address in the selected row.
- **Animated transitions** — Pins drop into place, rows shift as the list changes, and deleted markers fade out with their rows. The app respects reduced motion preferences.
- **Netlify deployment** — Netlify serves the React frontend and forwards `/api` requests to the Express backend on Render.

![Dropping three pins in Melbourne, previewing and dragging a pin, then cancelling and confirming deletion](docs/pinboard.gif)

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).

## Run locally

Use Node.js 22.18+ on the 22.x line or Node.js 24.11+ on the 24.x line, npm, and PostgreSQL. The local setup was tested with PostgreSQL 17 and requires `initdb` and `pg_ctl` on your PATH.

```sh
npm ci
npm run local:db
npm run db:setup
npm run dev
```

Open [127.0.0.1:5173](http://127.0.0.1:5173) and sign in with `REVIEWER_EMAIL` and `REVIEWER_PASSWORD` from the generated `.env` file. The account starts with an empty board.

- `local:db` creates an isolated cluster in `.local/postgres` on `127.0.0.1:55458` and generates random credentials on first use. If the port is taken, set `PINBOARD_DB_PORT` before the first run. Restart with `npm run local:db` and stop with `npm run local:stop`.
- To use an existing database, skip `local:db`. Copy `.env.example` to `.env`, enter a dedicated PostgreSQL URL, a random session secret of at least 32 characters and a reviewer password of 12–128 characters. Run `npm run db:setup` and `npm run dev`.
- `db:setup` generates Prisma Client, applies migrations and seeds the reviewer. Repeating the seed updates the password and preserves pins.
- For the compiled app, stop the dev servers, run `npm run build` and then `npm start`. Express serves both the UI and API at [127.0.0.1:4310](http://127.0.0.1:4310).

## Implementation

- **Client** — React, TypeScript, Tailwind CSS, Zustand, React Leaflet and Framer Motion. The map and list share one collection. The board supports keyboard navigation, reduced motion and a portrait sheet that collapses when a pin is selected.
- **Server** — Express validates requests with Zod. Argon2id protects passwords. PostgreSQL holds sessions and each account’s pins. The browser receives an HTTP-only session cookie. Every pin operation checks ownership.
- **Persistence** — PostgreSQL is authoritative. A per-account `localStorage` cache shows the last confirmed pins while the list loads. If loading fails, the snapshot stays read-only until retry.
- **Startup** — If the API is waking up, the app explains the wait after two seconds. It retries the session check for up to 75 seconds, then offers **Retry**. Sign-in and pin changes are never replayed automatically.
- **Returning to a tab** — The board stays hidden while Express rechecks the session. A successful check restores the same map view. Logout and confirmed expiry clear cached pins and pending address lookups. Switching accounts keeps only the current account’s data in browser storage.
- **Addresses** — Coordinates save first. On refresh, the tab reads unfinished lookups from `sessionStorage`. It resumes a lookup only if the pin is unchanged and still needs an address. Failed lookups offer a manual retry. A delayed result cannot overwrite a newer position. Deletion requires confirmation and rolls back on failure.

## Checks

Use a local or test database after `db:setup`. Tests create and remove their own accounts. Public map and geocoding services are stubbed in browser tests.

```sh
npm run check
npm run build
npx playwright install chromium --only-shell
npm run test:e2e
```

`check` runs TypeScript, ESLint and Vitest, including Supertest against PostgreSQL. For additional browser coverage, install Firefox and WebKit with `npx playwright install firefox webkit` and run `npm run test:e2e -- --browser=all`. Continuous touch drags use Chromium’s input protocol.

## Map services and hosting

**[Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/)** applies to the default public reverse geocoder. Use it for modest, user-triggered lookups only. The limit is one request per second across all users. Avoid sensitive locations, autocomplete, bulk queries and prefetching. Express identifies the app, queues requests at least 1.1 seconds apart, deduplicates lookups and caches results for 24 hours. Run a single API instance with this provider. Configure `GEOCODER_AGENT` with a contact URL and change `NOMINATIM_URL` for a different compatible provider. The browser loads [OpenStreetMap tiles](https://operations.osmfoundation.org/policies/tiles/) with attribution.

For HTTPS hosting, set `NODE_ENV=production`, `APP_ORIGIN` to the public website origin and `TRUST_PROXY_HOPS` to the actual trusted proxy count. Express can serve the entire build.

For a separate frontend and API, the [Render Blueprint](render.yaml) builds the API, connects it to a private PostgreSQL database, and generates the session secret and reviewer password. Startup applies pending migrations and seeds the reviewer without removing pins. Keep these credentials on Render. The [free database expires after 30 days](https://render.com/docs/free#30-day-limit).

Set `APP_ORIGIN` in the Blueprint to the exact Netlify site origin. After the API is healthy at `/api/health`, set Netlify’s `API_ORIGIN` build variable to the public HTTPS origin of the Render web service, without `/api`. [Netlify](netlify.toml) builds the client and proxies `/api/*` to Express.
