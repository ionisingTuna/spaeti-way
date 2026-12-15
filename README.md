# Spaeti Way

A compass that points to the nearest Spati in Berlin. One job, done
plainly: open it, allow location, follow the arrow.

Version v0.1.1, shown at the top of the app.

## What it does

- Big compass arrow pointing at the nearest Spati relative to the way
  your phone is facing, with distance, walking time, name, street and
  a plain direction hint ("Ahead to your right").
- Open-now filter. Places known to be closed drop out; places with
  unknown hours stay and are labelled, because most Berlin Spatis have
  no hours in OpenStreetMap and are open late anyway.
- Next-nearest list. Tap any entry to point the compass at it instead.
- Works offline with the last loaded Spatis, saved on the device.
- Manual fallback: pick a neighbourhood or enter coordinates, handy
  for testing or when location permission is off.
- Light and dark follow your device. No account, no tracking.

## Data source

Spati locations come from OpenStreetMap through the Overpass API:
`shop=convenience` and `shop=kiosk` within 2 km (6 km if nothing is
found), including `opening_hours` where mappers recorded them.
Berlin is the focus, but nothing hard-fails outside Berlin; it just
points at the nearest convenience shop or kiosk wherever you are.

## Privacy

Your location stays on your device. The only thing sent anywhere is
the search area (a centre point and radius) to OpenStreetMap's
Overpass API, which is how the Spati list is fetched. Cached Spatis
live in your browser storage on your device. No analytics, no
accounts, no cookies.

## Compass notes

- iPhone Safari asks for motion permission; tap "Enable compass".
- Android Chrome usually reports heading without a prompt.
- Desktop browsers have no compass, so the arrow points north-up and
  the app says which cardinal direction to head.

## Develop

Stack matches Bren's other Lovable apps: Vite, React, TypeScript,
Tailwind. Import the repo into Lovable or run locally:

```sh
npm install
npm run dev
npm run check
```

`npm run check` runs typecheck, lint, tests and build. Tests cover
bearing and distance math, nearest sorting, open-now parsing and
compass heading normalisation.

## Test on a phone

Geolocation and compass need a secure context, so use the deployed
HTTPS URL (for example after importing into Lovable and publishing),
or `npm run dev -- --host` on the same Wi-Fi for the manual
neighbourhood picker. Note plain HTTP on a LAN address will block
location and compass in most mobile browsers.
