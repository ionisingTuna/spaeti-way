# Spaeti Way

https://github.com/user-attachments/assets/cd55eeba-8a0c-497c-aea8-ec404f36f5a7

[Open the MP4](promo/promo.mp4)

A compass that points to the nearest Spati in Berlin. One job, done
plainly: open it, allow location, follow the arrow.

Version v0.3.4, shown at the top of the app.

## Screenshots

![Späti Way v0.3.4 on a phone, with the compass locked on a Berlin corner shop 130 metres away](./compass-example.png)

A phone-sized preview from v0.3.4 using an example location near Alexanderplatz.

## What it does

- Big compass arrow to the nearest Spati, with distance, walking
  time, name, street and a plain direction hint. Distance rings at
  100, 300 and 500 m on the dial, with other Spatis as dots.
- Open-now confidence in plain words: "Open now (hours listed)",
  "Likely open", "Might be open", "Closed now". Sorting weights
  distance by confidence, so a confirmed-open place a little
  further away beats an unknown one next door.
- Late-night mode after 22:00 (auto, on or off in Settings): late
  and 24/7 places first, bigger arrow, darker screen.
- Card payment filter from OpenStreetMap payment tags. Unknown is
  labelled as unknown, never guessed.
- Modes for toilets and cash machines, plus "Park after the Spati"
  for the nearest park or garden to sit in.
- Share a Spati link that opens the compass on the same place, and
  "Meet at the Spati" links. Meet links encode where the sender
  was plus a 2 hour expiry. Honest limit: with no accounts and no
  server they cannot update live; they are a snapshot, not tracking.
- Offline Berlin pack: all 1,791 convenience shops and kiosks in
  Berlin from OpenStreetMap (generated 2026-12-15), bundled and
  lazy-loaded for instant results. Refresh still fetches live data.
- Faster first fix: last known location shows instantly, labelled
  stale with its age, while a fresh fix loads.
- Pocket cues: optional vibration when you face the target and
  within 50 m, optional sound ticks whose rate follows alignment
  (off by default). Compass calibration hint when heading is jumpy.
- Sun and weather strip from Open-Meteo (free, no key): temperature,
  sunset, rain-aware suggestion, saved copy shown offline.
- Under More: pin a Stammspati, personal price and stock notes,
  mark visited, visit history with streaks and neighbourhoods
  covered, and "Not a Spati" reports that hide a place locally
  with undo and exportable correction notes. All on device only.
- Installable PWA that opens straight to the arrow. The service
  worker is network-first for pages, so updates are never stuck;
  a prompt offers the new version instead of swapping mid-session.
- Manual fallback: pick a neighbourhood or enter coordinates.
- Light and dark follow your device. No account, no tracking.

## UX and animation principles (v0.3.0)

All 20 principles, applied pragmatically to a compass:

1. Squash and stretch: the arrow stretches mid-swing and squashes
   as it lands on a new target.
2. Anticipation: a short counter-rotation wind-up before the swing.
3. Staging: arrow and distance dominate; weather and status recede
   once locked on.
4. Pose to pose: three labelled poses, Searching, Locked on, and
   You are basically there.
5. Follow through: the arrow overshoots slightly, then settles.
6. Slow in and slow out: eased swings, gentle at both ends.
7. Moving in arcs: the arrow lifts sideways along an arc mid-swing.
8. Secondary action: dial dots glide, chips and rows settle, the
   panel and toast slide in.
9. Snappy timing: no frequent action animates longer than 300 ms.
10. Exaggerated feedback: a pulse ring on lock, a bigger one plus
    the existing vibration on arrival.
11. Solid drawing in 3D: shallow dial tilt, floating arrow, and a
    shadow that shifts with heading.
12. Overall appeal: one poster palette throughout, consistent
    radius, shadows and press feedback.
13. Fitts law: Find my Spati is the biggest target, in a bottom bar
    under your thumb; Refresh sits beside it.
14. Bigger hit areas: every tappable control is at least 48 px.
15. Hick law: three modes, two filters, everything else behind More.
16. Miller law: lists show five, settings and neighbourhoods are
    grouped in small chunks.
17. Doherty threshold: instant press feedback, optimistic mode and
    filter changes, skeleton rows while data and weather load.
18. Postel law: pasted coordinates in almost any format (comma
    decimals, brackets, hemisphere letters, labels), umlaut-free
    neighbourhood search, tolerant share links, and graceful
    permission denials with a manual fallback.
19. Jakob law: familiar bottom action bar, standard toggles and
    selects, the system share sheet, Back and Escape close panels.
20. Frequency of use: actions you use often animate less, then not
    at all. Counts stay on your device.

Reduced motion is respected fully: the device setting or the
in-app Reduce motion toggle (More, Settings, Motion) turns off
non-essential animation and makes state changes instant.

## Data sources

Spati, park, toilet and cash machine locations come from
OpenStreetMap through the Overpass API, including `opening_hours`
and `payment:*` tags where mappers recorded them. The bundled
Berlin pack is the same data for the whole city; regenerate it with
`node scripts/generate-berlin-pack.mjs`. Weather is Open-Meteo.
Berlin is the focus, but nothing hard-fails outside Berlin; it just
points at the nearest convenience shop or kiosk wherever you are.

## Privacy

Your location stays on your device. The only things sent anywhere
are the search area (a centre point and radius) to OpenStreetMap's
Overpass API, and a rounded position (about 1 km) to Open-Meteo
for weather. Notes, history, favourite, reports and settings live
in your browser storage on your device. No analytics, no accounts,
no cookies. Meet links contain the sender's location because that
is the point of them; they expire after 2 hours.

## Compass notes

- iPhone Safari asks for motion permission; tap "Enable compass".
- Android Chrome usually reports heading without a prompt.
- Desktop browsers have no compass, so the arrow points north-up and
  the app says which cardinal direction to head.
- Vibration works on Android Chrome; iPhone Safari does not support
  it, and the setting says so.

## Develop

Stack matches Bren's other Lovable apps: Vite, React, TypeScript,
Tailwind. Import the repo into Lovable or run locally:

```sh
npm install
npm run dev
npm run check
```

`npm run check` runs typecheck, lint, tests and build. Tests cover
motion timing, frequency and reduced-motion logic, tolerant
coordinate and share-link parsing, bearing and distance math,
open-now confidence and sorting,
late-night rules, card payment parsing, share and meet link
encode/decode and expiry, history streaks, pocket cue logic,
compass jitter, ring math, weather parsing and the offline pack.

## Test on a phone

Geolocation and compass need a secure context, so use the deployed
HTTPS URL (for example after importing into Lovable and publishing),
or `npm run dev -- --host` on the same Wi-Fi for the manual
neighbourhood picker. Note plain HTTP on a LAN address will block
location and compass in most mobile browsers.

## Code architecture

```mermaid
flowchart TD
    Device["Browser location and orientation"] --> App["App.tsx: compass and place picker"]
    App --> Logic["src/lib: distance, heading and opening confidence"]
    Map["OpenStreetMap via Overpass"] --> App
    Pack["Bundled Berlin place data"] --> App
    Weather["Open-Meteo weather"] --> App
    App <--> Local["On-device notes, history and settings"]
```

## Local setup

```mermaid
flowchart TD
    Repo["Clone; install Node.js and npm"] --> Install["npm install"]
    Install --> Vite["npm run dev"]
    Vite --> Browser["Open the Vite dev URL"]
    Browser --> Phone["Use an HTTPS preview to test phone sensors"]
    Install --> Check["Optional: npm run check"]
```
