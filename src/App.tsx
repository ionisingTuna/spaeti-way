import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Compass,
  LocateFixed,
  MapPin,
  RefreshCw,
} from "lucide-react";
import {
  cardinalDirection,
  directionHint,
  formatDistance,
  normalizeHeading,
  signedTurn,
  smoothHeading,
  walkingMinutes,
  type LatLon,
} from "./lib/geo";
import { openLabel } from "./lib/openingHours";
import {
  cacheCovers,
  fetchSpatis,
  filterOpenNow,
  loadCache,
  rankSpatis,
  saveCache,
  type CacheShape,
  type RankedSpati,
  type Spati,
} from "./lib/spati";
import { APP_VERSION } from "./lib/version";

const NEIGHBOURHOODS: Array<{ name: string; at: LatLon }> = [
  { name: "Mitte", at: { lat: 52.5208, lon: 13.4095 } },
  { name: "Kreuzberg", at: { lat: 52.4996, lon: 13.423 } },
  { name: "Neukölln", at: { lat: 52.4812, lon: 13.435 } },
  { name: "Friedrichshain", at: { lat: 52.5158, lon: 13.454 } },
  { name: "Charlottenburg", at: { lat: 52.516, lon: 13.304 } },
  { name: "Wedding", at: { lat: 52.5507, lon: 13.363 } },
  { name: "Schöneberg", at: { lat: 52.4837, lon: 13.353 } },
  { name: "Biesdorf", at: { lat: 52.5049, lon: 13.565 } },
  { name: "Marzahn", at: { lat: 52.545, lon: 13.545 } },
  { name: "Köpenick", at: { lat: 52.4458, lon: 13.573 } },
];

type LocationState =
  | { kind: "idle" }
  | { kind: "asking" }
  | { kind: "live"; at: LatLon; accuracyM: number | null }
  | { kind: "manual"; at: LatLon; label: string }
  | { kind: "denied"; message: string };

type DataState =
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "ready"; spatis: Spati[]; source: "live" | "cache"; fetchedAt: number; centre: LatLon }
  | { kind: "error"; message: string };

interface OrientationEventWithCompass extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
}

type CompassOrientation = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> };

const SAVED_AREA = "Saved search area";
const fetchTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
});

export default function App() {
  const [location, setLocation] = useState<LocationState>({ kind: "idle" });
  const [data, setData] = useState<DataState>({ kind: "none" });
  const [saved, setSaved] = useState<CacheShape | null>(loadCache);
  const [online, setOnline] = useState(() => navigator.onLine);
  const latestSearch = useRef(0);
  const [heading, setHeading] = useState<number | null>(null);
  const [compassState, setCompassState] = useState<
    "on" | "needs-permission" | "unavailable"
  >(() => {
    const orientation = window.DeviceOrientationEvent as CompassOrientation | undefined;
    if (!orientation) return "unavailable";
    return typeof orientation.requestPermission === "function" ? "needs-permission" : "on";
  });
  const [openNowOnly, setOpenNowOnly] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showManual, setShowManual] = useState(false);
  const [latInput, setLatInput] = useState("");
  const [lonInput, setLonInput] = useState("");
  const headingRef = useRef<number | null>(null);
  const watchRef = useRef<number | null>(null);

  const position: LatLon | null =
    location.kind === "live" || location.kind === "manual" ? location.at : null;

  const ranked: RankedSpati[] = useMemo(() => {
    if (!position || data.kind !== "ready") return [];
    if (data.source === "cache" && !cacheCovers(data, position)) return [];
    return filterOpenNow(rankSpatis(data.spatis, position), openNowOnly);
  }, [position, data, openNowOnly]);

  const target =
    ranked.find((spati) => spati.id === selectedId) ?? ranked[0] ?? null;
  const relativeDeg =
    target && heading !== null ? signedTurn(heading, target.bearingDeg) : null;
  const arrowDeg = target
    ? heading !== null
      ? normalizeHeading(target.bearingDeg - heading)
      : target.bearingDeg
    : 0;

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  const refreshData = useCallback(async (centre: LatLon, savedAreaOnly = false) => {
    const search = ++latestSearch.current;
    const showSavedResults = (message: string) => {
      const cache = loadCache();
      if (cache && cacheCovers(cache, centre)) {
        setData({ kind: "ready", source: "cache", ...cache });
      } else {
        setData({ kind: "error", message });
      }
    };
    if (savedAreaOnly || !navigator.onLine) {
      showSavedResults("No shops are saved for this area. Go online to search here.");
      return;
    }
    setData({ kind: "loading" });
    try {
      let radiusM = 2000;
      let spatis = await fetchSpatis(centre, radiusM);
      if (search !== latestSearch.current) return;
      if (spatis.length === 0) {
        radiusM = 6000;
        spatis = await fetchSpatis(centre, radiusM);
      }
      if (search !== latestSearch.current) return;
      const fetchedAt = Date.now();
      saveCache(centre, radiusM, spatis, localStorage, fetchedAt);
      setSaved(loadCache());
      setData({ kind: "ready", source: "live", centre, spatis, fetchedAt });
    } catch {
      if (search === latestSearch.current) {
        showSavedResults("Couldn't reach OpenStreetMap, and no shops are saved for this area.");
      }
    }
  }, []);

  const startLocation = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setLocation({
        kind: "denied",
        message: "This browser has no geolocation. Pick a neighbourhood below.",
      });
      setShowManual(true);
      return;
    }
    setLocation({ kind: "asking" });
    if (watchRef.current !== null) {
      navigator.geolocation.clearWatch(watchRef.current);
    }
    let firstFix = true;
    watchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const at = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        setLocation({
          kind: "live",
          at,
          accuracyM: pos.coords.accuracy ?? null,
        });
        if (firstFix) {
          firstFix = false;
          void refreshData(at);
        }
      },
      (err) => {
        setLocation({
          kind: "denied",
          message:
            err.code === err.PERMISSION_DENIED
              ? "Location permission denied. Allow it in your browser settings, or pick a neighbourhood below."
              : "Could not get your location. Pick a neighbourhood below, or try again outside.",
        });
        setShowManual(true);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
  }, [refreshData]);

  const pickManual = useCallback(
    (at: LatLon, label: string, savedAreaOnly = false) => {
      if (watchRef.current !== null) {
        navigator.geolocation.clearWatch(watchRef.current);
        watchRef.current = null;
      }
      setLocation({ kind: "manual", at, label });
      setSelectedId(null);
      void refreshData(at, savedAreaOnly);
    },
    [refreshData],
  );

  const enableCompass = useCallback(async () => {
    const ctor = window.DeviceOrientationEvent as CompassOrientation | undefined;
    if (!ctor) {
      setCompassState("unavailable");
      return;
    }
    if (typeof ctor.requestPermission === "function") {
      try {
        const answer = await ctor.requestPermission();
        if (answer !== "granted") {
          setCompassState("unavailable");
          return;
        }
      } catch {
        setCompassState("unavailable");
        return;
      }
    }
    setCompassState("on");
  }, []);

  useEffect(() => {
    if (!window.DeviceOrientationEvent) return;
    const onOrientation = (event: DeviceOrientationEvent) => {
      const compass = (event as OrientationEventWithCompass)
        .webkitCompassHeading;
      let next: number | null = null;
      if (typeof compass === "number" && Number.isFinite(compass)) {
        next = compass;
      } else if (event.alpha !== null && event.absolute !== false) {
        next = 360 - event.alpha;
      }
      if (next === null) return;
      headingRef.current = smoothHeading(headingRef.current, next);
      setHeading(headingRef.current);
    };
    window.addEventListener("deviceorientationabsolute", onOrientation);
    window.addEventListener("deviceorientation", onOrientation);
    return () => {
      window.removeEventListener("deviceorientationabsolute", onOrientation);
      window.removeEventListener("deviceorientation", onOrientation);
    };
  }, []);

  useEffect(
    () => () => {
      if (watchRef.current !== null) {
        navigator.geolocation.clearWatch(watchRef.current);
      }
    },
    [],
  );

  const hasPosition = position !== null;
  const usingSavedArea = location.kind === "manual" && location.label === SAVED_AREA;
  const locationLabel =
    location.kind === "manual" ? location.label : "Custom location";
  const currentArea = location.kind === "live" ? "Live location" : locationLabel;
  const useGpsLabel =
    location.kind === "asking"
      ? "Finding you…"
      : location.kind === "live"
        ? "Update location"
        : "Find my Späti";
  const headingLabel =
    relativeDeg !== null
      ? directionHint(relativeDeg)
      : target ? `Head ${cardinalDirection(target.bearingDeg)}` : "";

  return (
    <main className={`spaeti-shell${hasPosition ? " is-navigating" : ""}`}>
      <header className="masthead">
        <div className="brand"><span className="brand-mark" aria-hidden="true">✳</span> Späti Way</div>
        <span className="masthead-meta">BERLIN, DE <span>{APP_VERSION}</span></span>
      </header>

      <div className="spaeti-grid">
        <section className="kiosk-poster" aria-labelledby="poster-title">
          <div className="poster-kicker"><span aria-hidden="true" /> BERLIN'S CORNER-SHOP COMPASS</div>
          <h1 id="poster-title">SPÄTI{" "}<br /><span>OR BUST.</span></h1>
          <p>The compass for your nearest Späti.</p>
          <div className="poster-aside">Your bottle deposit won't spend itself.</div>
          <div className="poster-stamp" aria-hidden="true"><span>KEIN</span><span>STRESS.</span><b>✷</b></div>
        </section>

        <section className="radar" aria-labelledby="radar-title">
          <header className="radar-bar">
            <h2 id="radar-title"><span aria-hidden="true">◉</span> Späti radar</h2>
            <span className="radar-status">{target ? (heading === null ? "NORTH UP" : "PHONE COMPASS") : "STANDBY"}</span>
          </header>
          {!online && (
            <p role="status" className="px-3 pt-3 text-sm leading-snug text-amber-100">
              <strong>You're offline.</strong>{" "}
              {usingSavedArea ? "Using the last saved search." : saved ? "You can use your last saved search." : "No shops are saved yet. Go online to make your first search."}
            </p>
          )}
          <span className="sr-only" role="status">{target && `Selected shop: ${target.name}`}</span>
          <div className="radar-display">
            <RadarDial arrowDeg={arrowDeg} hasTarget={Boolean(target)} />
            {target ? (
              <div className="target-panel">
                <div className="direction-tag"><Compass size={15} aria-hidden="true" /> {headingLabel}</div>
                <h3>{target.name}</h3>
                <p>{formatDistance(target.distanceM)} away · about {walkingMinutes(target.distanceM)} min on foot</p>
                {target.street && <p>{target.street}</p>}
                <p className="shop-hours">
                  <strong>{openLabel(target.openingHours)}</strong>
                  {target.openingHours && target.openingHours.trim() !== "24/7" && <span> · {target.openingHours}</span>}
                </p>
                {heading === null && <p className="compass-note">No phone heading. The arrow uses north as up.</p>}
              </div>
            ) : (
              <div className="target-panel target-placeholder" role="status">
                {location.kind === "idle" ? (
                  <><h3>Point me at the snacks.</h3><p>Use your location or pick a Kiez.</p></>
                ) : location.kind === "asking" ? (
                  <><h3>Finding your corner…</h3><p>Allow location in your browser to start.</p></>
                ) : location.kind === "denied" ? (
                  <><h3>Location unavailable</h3><p>{location.message}</p></>
                ) : data.kind === "loading" ? (
                  <><h3>Checking the Kiez…</h3><p>Looking up nearby Spätis on OpenStreetMap.</p></>
                ) : data.kind === "error" ? (
                  <><h3>Couldn't load shops</h3><p>{data.message}{online ? " Try refreshing." : ""}</p></>
                ) : data.kind === "ready" ? (
                  <><h3>No Späti found nearby</h3><p>Try turning off Open now, or refresh.</p></>
                ) : (
                  <><h3>Ready when you are</h3><p>Tap Refresh to load nearby shops.</p></>
                )}
              </div>
            )}
          </div>
          <div className="radar-controls">
            <button type="button" onClick={startLocation} disabled={location.kind === "asking"} className="spaeti-button gps-button">
              <LocateFixed size={19} aria-hidden="true" /> {useGpsLabel}
            </button>
            {hasPosition ? (
              <button type="button" onClick={() => void refreshData(position)} disabled={!online || data.kind === "loading"} className="spaeti-button secondary-button">
                <RefreshCw size={17} aria-hidden="true" /> Refresh
              </button>
            ) : (
              <button type="button" onClick={() => setShowManual((value) => !value)} aria-expanded={showManual} aria-controls="manual-location" className="spaeti-button secondary-button">
                <MapPin size={18} aria-hidden="true" /> Pick a Kiez
              </button>
            )}
            {hasPosition && compassState === "needs-permission" && (
              <button type="button" onClick={() => void enableCompass()} className="spaeti-button secondary-button compass-button">
                <Compass size={18} aria-hidden="true" /> Enable phone compass
              </button>
            )}
          </div>
          {saved && (!online || data.kind === "error" || location.kind === "idle" || location.kind === "denied") && !usingSavedArea && (
            <div className="px-3 pb-3">
              <button type="button" className="spaeti-button secondary-button w-full" onClick={() => pickManual(saved.centre, SAVED_AREA, true)}>
                Use last saved search
              </button>
            </div>
          )}
          {hasPosition && (
            <div className="radar-context">
              <label className="hours-filter">
                <input type="checkbox" checked={openNowOnly} onChange={(event) => {
                  setOpenNowOnly(event.target.checked);
                  setSelectedId(null);
                }} aria-describedby="hours-note" />
                <span><strong>Open now</strong><small id="hours-note">Unknown hours still shown</small></span>
              </label>
              <button type="button" onClick={() => setShowManual((value) => !value)} aria-expanded={showManual} aria-controls="manual-location" className="location-switch">
                <MapPin size={15} aria-hidden="true" /> <span>{currentArea}<small>Change area</small></span>
              </button>
            </div>
          )}
          <div className="manual-location" id="manual-location" hidden={!showManual}>
            <h3>Pick a Kiez</h3>
            <div className="kiez-list">
              {NEIGHBOURHOODS.map((place) => (
                <button key={place.name} type="button" onClick={() => pickManual(place.at, place.name)} aria-pressed={location.kind === "manual" && location.label === place.name} className="kiez-button">
                  {place.name}
                </button>
              ))}
            </div>
            <form className="coordinates" onSubmit={(event) => {
              event.preventDefault();
              const lat = Number(latInput);
              const lon = Number(lonInput);
              if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
                pickManual({ lat, lon }, "Custom coordinates");
              }
            }}>
              <label>Latitude<input type="number" min={-90} max={90} step="any" required inputMode="decimal" value={latInput} onChange={(event) => setLatInput(event.target.value)} /></label>
              <label>Longitude<input type="number" min={-180} max={180} step="any" required inputMode="decimal" value={lonInput} onChange={(event) => setLonInput(event.target.value)} /></label>
              <button className="kiez-button" type="submit">Go</button>
            </form>
          </div>
          {hasPosition && data.kind === "ready" && (
            <div className="data-note" aria-live="polite">
              <p>{data.spatis.length} shops · Last fetched <time dateTime={new Date(data.fetchedAt).toISOString()}>{fetchTime.format(data.fetchedAt)}</time></p>
              {(data.source === "cache" || !online) && <p className="mt-1 text-xs leading-snug">Saved results. Shops and hours may have changed.</p>}
            </div>
          )}
        </section>

        {ranked.length > 1 && (
          <section className="alternatives" aria-labelledby="alternatives-title">
            <div className="alternatives-header"><h2 id="alternatives-title">Plan B, C, D…</h2><p>More shops nearby</p></div>
            <ul>
              {ranked.slice(0, 6).map((spati) => (
                <li key={spati.id}>
                  <button type="button" onClick={() => setSelectedId(spati.id)} aria-pressed={target?.id === spati.id}>
                    <span><strong>{spati.name}</strong><small>{openLabel(spati.openingHours)}{spati.street ? ` · ${spati.street}` : ""}</small></span>
                    <span className="alternative-distance">{formatDistance(spati.distanceM)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <footer className="spaeti-footer">
        <span>NO ACCOUNT. JUST A SPÄTI.</span>
        <p>Shop data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>. Finding shops sends a search area to OpenStreetMap's Overpass service.</p>
      </footer>
    </main>
  );
}

function RadarDial({ arrowDeg, hasTarget }: { arrowDeg: number; hasTarget: boolean }) {
  return (
    <svg className="radar-dial" viewBox="0 0 240 240" aria-hidden="true">
      <circle cx="120" cy="120" r="115" className="dial-rim" />
      <circle cx="120" cy="120" r="87" className="dial-guide" />
      <circle cx="120" cy="120" r="65" className="dial-guide" />
      {Array.from({ length: 36 }, (_, i) => (
        <line key={i} x1="120" y1="7" x2="120" y2={i % 9 === 0 ? 16 : 12} className={i % 9 === 0 ? "dial-major" : "dial-minor"} transform={`rotate(${i * 10} 120 120)`} />
      ))}
      <g className="dial-labels" textAnchor="middle" dominantBaseline="central">
        <text x="120" y="29">N</text><text x="212" y="120">E</text>
        <text x="120" y="211">S</text><text x="28" y="120">W</text>
      </g>
      {hasTarget && (
        <g className="compass-arrow" style={{ transform: `rotate(${arrowDeg}deg)` }}>
          <path d="M120 43 145 91 128 84 128 112 112 112 112 84 95 91Z" className="dial-pointer" />
        </g>
      )}
      <circle cx="120" cy="120" r="49" className="kiosk-disc" />
      <g className="kiosk-drawing" strokeLinejoin="round" strokeWidth="2.6">
        <path d="M90 111h60v40H90z" fill="#f9e8cb" />
        <path d="M95 91h50v14H95z" fill="#ff826d" />
        <path d="m95 105-9 14q4 7 12 2 7 5 14 0 8 5 16 0 7 5 14 0 8 5 12-2l-9-14z" fill="#b1ffcf" />
        <path d="m106 105-3 14m15-14v14m13-14 3 14" fill="none" />
        <path d="M98 129h21v12H98zm28 0h15v22h-15z" fill="#30244f" />
        <path d="M105 129v12m7-12v12" stroke="#f9e8cb" strokeWidth="1.2" />
        <path d="M80 145h6m-3-3v6m72-52h8m-4-4v8" stroke="#f9e8cb" strokeWidth="1.8" />
      </g>
      <text x="120" y="100.5" className="kiosk-sign" textAnchor="middle">SPÄTI</text>
    </svg>
  );
}
