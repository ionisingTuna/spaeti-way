import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Compass,
  LocateFixed,
  MapPin,
  Navigation,
  RefreshCw,
  Store,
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
  fetchSpatis,
  filterOpenNow,
  loadCache,
  rankSpatis,
  saveCache,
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
  | { kind: "ready"; spatis: Spati[]; source: "live" | "cache"; fetchedAt: number }
  | { kind: "error"; message: string };

interface OrientationEventWithCompass extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
}

export default function App() {
  const [location, setLocation] = useState<LocationState>({ kind: "idle" });
  const [data, setData] = useState<DataState>(() => {
    const cache = loadCache();
    return cache
      ? {
          kind: "ready",
          spatis: cache.spatis,
          source: "cache",
          fetchedAt: cache.fetchedAt,
        }
      : { kind: "none" };
  });
  const [heading, setHeading] = useState<number | null>(null);
  const [compassState, setCompassState] = useState<
    "unknown" | "on" | "needs-permission" | "unavailable"
  >("unknown");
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

  const refreshData = useCallback(async (centre: LatLon) => {
    setData((prev) =>
      prev.kind === "ready" ? prev : { kind: "loading" },
    );
    try {
      let spatis = await fetchSpatis(centre, 2000);
      let radius = 2000;
      if (spatis.length === 0) {
        radius = 6000;
        spatis = await fetchSpatis(centre, radius);
      }
      saveCache(centre, radius, spatis);
      setData({
        kind: "ready",
        spatis,
        source: "live",
        fetchedAt: Date.now(),
      });
    } catch (error) {
      setData((prev) =>
        prev.kind === "ready"
          ? prev
          : {
              kind: "error",
              message:
                error instanceof Error
                  ? error.message
                  : "Could not load Spati data.",
            },
      );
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
    (at: LatLon, label: string) => {
      if (watchRef.current !== null) {
        navigator.geolocation.clearWatch(watchRef.current);
        watchRef.current = null;
      }
      setLocation({ kind: "manual", at, label });
      setSelectedId(null);
      void refreshData(at);
    },
    [refreshData],
  );

  const enableCompass = useCallback(async () => {
    const ctor = window.DeviceOrientationEvent as
      | (typeof DeviceOrientationEvent & {
          requestPermission?: () => Promise<string>;
        })
      | undefined;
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
    const ctor = window.DeviceOrientationEvent as
      | (typeof DeviceOrientationEvent & {
          requestPermission?: () => Promise<string>;
        })
      | undefined;
    if (!ctor) {
      setCompassState("unavailable");
      return;
    }
    if (typeof ctor.requestPermission === "function") {
      setCompassState("needs-permission");
    } else {
      setCompassState("on");
    }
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

  return (
    <main className="min-h-dvh bg-amber-50 text-stone-900 dark:bg-stone-950 dark:text-amber-50">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pb-8 pt-4">
        <header className="flex items-baseline justify-between">
          <h1 className="font-display text-2xl font-bold tracking-tight">
            Spaeti Way
          </h1>
          <span className="text-sm text-stone-500 dark:text-stone-400">
            {APP_VERSION}
          </span>
        </header>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-300">
          The compass points to your nearest Spati.
        </p>

        <section
          aria-label="Compass"
          className="relative mx-auto mt-6 aspect-square w-full max-w-[320px]"
        >
          <div className="absolute inset-0 rounded-full border-4 border-stone-900/80 bg-white/60 shadow-inner dark:border-amber-50/70 dark:bg-stone-900" />
          {["N", "E", "S", "W"].map((label, i) => (
            <span
              key={label}
              className="absolute left-1/2 top-1/2 text-sm font-bold text-stone-500 dark:text-stone-400"
              style={{
                transform: `translate(-50%, -50%) rotate(${i * 90}deg) translateY(-132px) rotate(${-i * 90}deg)`,
              }}
            >
              {label}
            </span>
          ))}
          <div
            className="compass-arrow absolute inset-0 flex items-center justify-center"
            style={{ transform: `rotate(${arrowDeg}deg)` }}
            aria-hidden="true"
          >
            <Navigation
              className="h-36 w-36 fill-amber-500 text-amber-600 drop-shadow"
              strokeWidth={1}
            />
          </div>
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-stone-900 text-amber-50 dark:bg-amber-50 dark:text-stone-900">
              <Store className="h-6 w-6" aria-hidden="true" />
            </span>
          </div>
        </section>

        <section aria-live="polite" className="mt-6 text-center">
          {target ? (
            <>
              <p className="text-lg font-semibold">
                {relativeDeg !== null
                  ? directionHint(relativeDeg)
                  : `Head ${cardinalDirection(target.bearingDeg)}`}
              </p>
              <p className="font-display text-3xl font-bold">{target.name}</p>
              <p className="mt-1 text-stone-600 dark:text-stone-300">
                {formatDistance(target.distanceM)} away, about{" "}
                {walkingMinutes(target.distanceM)} min walk
                {target.street ? `, ${target.street}` : ""}
              </p>
              <p className="mt-1 text-sm font-medium text-amber-700 dark:text-amber-400">
                {openLabel(target.openingHours)}
                {target.openingHours ? ` (${target.openingHours})` : ""}
              </p>
            </>
          ) : (
            <p className="text-stone-600 dark:text-stone-300">
              {location.kind === "idle" &&
                "Tap Find my Spati and allow location. No account, nothing tracked."}
              {location.kind === "asking" && "Asking for your location..."}
              {location.kind === "denied" && location.message}
              {(location.kind === "live" || location.kind === "manual") &&
                data.kind === "loading" &&
                "Loading Spatis from OpenStreetMap..."}
              {(location.kind === "live" || location.kind === "manual") &&
                data.kind === "error" &&
                `Spati data failed to load: ${data.message}`}
              {(location.kind === "live" || location.kind === "manual") &&
                data.kind === "ready" &&
                "No Spati found nearby. Try turning off the open-now filter, or refresh."}
              {(location.kind === "live" || location.kind === "manual") &&
                data.kind === "none" &&
                "Tap Refresh to load Spatis near you."}
            </p>
          )}
          {heading === null && target && (
            <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">
              Compass heading unavailable, so the arrow points north-up.
              Hold the phone flat and turn until north on the dial matches
              real north, then follow the arrow.
            </p>
          )}
        </section>

        <section className="mt-6 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={startLocation}
            className="flex min-h-12 items-center justify-center gap-2 rounded-full bg-stone-900 px-4 py-3 font-semibold text-amber-50 dark:bg-amber-500 dark:text-stone-950"
          >
            <LocateFixed className="h-5 w-5" aria-hidden="true" />
            Find my Spati
          </button>
          <button
            type="button"
            onClick={() => position && void refreshData(position)}
            disabled={!position || data.kind === "loading"}
            className="flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-stone-900 px-4 py-3 font-semibold disabled:opacity-40 dark:border-amber-50"
          >
            <RefreshCw className="h-5 w-5" aria-hidden="true" />
            Refresh
          </button>
          {compassState === "needs-permission" && (
            <button
              type="button"
              onClick={() => void enableCompass()}
              className="col-span-2 flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-amber-600 px-4 py-3 font-semibold text-amber-800 dark:text-amber-300"
            >
              <Compass className="h-5 w-5" aria-hidden="true" />
              Enable compass
            </button>
          )}
          <label className="col-span-2 flex min-h-12 cursor-pointer items-center justify-between rounded-full border border-stone-300 px-4 py-3 dark:border-stone-700">
            <span className="font-medium">
              Open now{" "}
              <span className="text-sm text-stone-500 dark:text-stone-400">
                (unknown hours still shown)
              </span>
            </span>
            <input
              type="checkbox"
              checked={openNowOnly}
              onChange={(event) => {
                setOpenNowOnly(event.target.checked);
                setSelectedId(null);
              }}
              className="h-6 w-6 accent-amber-600"
            />
          </label>
        </section>

        <p className="mt-3 text-center text-sm text-stone-500 dark:text-stone-400">
          {location.kind === "live" &&
            `Location live${location.accuracyM ? `, accurate to about ${Math.round(location.accuracyM)} m` : ""}.`}
          {location.kind === "manual" && `Showing from ${location.label}.`}
          {data.kind === "ready" &&
            ` ${data.spatis.length} Spatis loaded (${data.source === "cache" ? "saved on device" : "fresh from OpenStreetMap"}).`}
          {compassState === "on" && heading !== null &&
            ` Heading ${Math.round(heading)} degrees.`}
          {compassState === "unavailable" && " No compass on this device."}
        </p>

        {ranked.length > 1 && (
          <section aria-label="Next nearest Spatis" className="mt-6">
            <h2 className="text-sm font-bold uppercase tracking-wide text-stone-500 dark:text-stone-400">
              Next nearest
            </h2>
            <ul className="mt-2 divide-y divide-stone-200 rounded-2xl border border-stone-200 bg-white/70 dark:divide-stone-800 dark:border-stone-800 dark:bg-stone-900">
              {ranked.slice(0, 6).map((spati) => (
                <li key={spati.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(spati.id)}
                    aria-pressed={target?.id === spati.id}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left ${
                      target?.id === spati.id
                        ? "bg-amber-100 font-semibold dark:bg-stone-800"
                        : ""
                    }`}
                  >
                    <span>
                      <span className="block">{spati.name}</span>
                      <span className="block text-sm text-stone-500 dark:text-stone-400">
                        {openLabel(spati.openingHours)}
                        {spati.street ? `, ${spati.street}` : ""}
                      </span>
                    </span>
                    <span className="shrink-0 font-medium">
                      {formatDistance(spati.distanceM)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-6">
          <button
            type="button"
            onClick={() => setShowManual((value) => !value)}
            aria-expanded={showManual}
            className="flex min-h-11 items-center gap-2 font-semibold text-amber-800 underline underline-offset-4 dark:text-amber-300"
          >
            <MapPin className="h-5 w-5" aria-hidden="true" />
            No location? Pick a place instead
          </button>
          {showManual && (
            <div className="mt-3">
              <div className="flex flex-wrap gap-2">
                {NEIGHBOURHOODS.map((place) => (
                  <button
                    key={place.name}
                    type="button"
                    onClick={() => pickManual(place.at, place.name)}
                    className="min-h-11 rounded-full border border-stone-300 bg-white/70 px-4 py-2 font-medium dark:border-stone-700 dark:bg-stone-900"
                  >
                    {place.name}
                  </button>
                ))}
              </div>
              <form
                className="mt-4 grid grid-cols-[1fr_1fr_auto] gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const lat = Number(latInput);
                  const lon = Number(lonInput);
                  if (
                    Number.isFinite(lat) &&
                    Number.isFinite(lon) &&
                    Math.abs(lat) <= 90 &&
                    Math.abs(lon) <= 180
                  ) {
                    pickManual({ lat, lon }, "entered coordinates");
                  }
                }}
              >
                <label className="sr-only" htmlFor="lat">
                  Latitude
                </label>
                <input
                  id="lat"
                  inputMode="decimal"
                  placeholder="Latitude"
                  value={latInput}
                  onChange={(event) => setLatInput(event.target.value)}
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 dark:border-stone-700 dark:bg-stone-900"
                />
                <label className="sr-only" htmlFor="lon">
                  Longitude
                </label>
                <input
                  id="lon"
                  inputMode="decimal"
                  placeholder="Longitude"
                  value={lonInput}
                  onChange={(event) => setLonInput(event.target.value)}
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 dark:border-stone-700 dark:bg-stone-900"
                />
                <button
                  type="submit"
                  className="min-h-11 rounded-xl bg-stone-900 px-4 font-semibold text-amber-50 dark:bg-amber-500 dark:text-stone-950"
                >
                  Go
                </button>
              </form>
            </div>
          )}
        </section>

        <footer className="mt-auto pt-8 text-center text-xs text-stone-500 dark:text-stone-400">
          Spati data from OpenStreetMap contributors. Your location stays on
          your device, only the search area is sent to OpenStreetMap.
        </footer>
      </div>
    </main>
  );
}
