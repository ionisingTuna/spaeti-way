import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Banknote,
  Check,
  ChevronDown,
  Compass,
  CreditCard,
  Download,
  Flag,
  LocateFixed,
  MapPin,
  Moon,
  RefreshCw,
  Share2,
  Star,
  Store,
  Sunset,
  TreePine,
  Undo2,
  Users,
  Vibrate,
  Volume2,
  X,
} from "lucide-react";
import {
  bearingDegrees,
  cardinalDirection,
  directionHint,
  distanceMeters,
  formatDistance,
  normalizeHeading,
  signedTurn,
  smoothHeading,
  walkingMinutes,
  type LatLon,
} from "./lib/geo";
import { confidenceLabel, lateNightActive } from "./lib/confidence";
import {
  cardLabel,
  fetchSpatis,
  filterCard,
  filterOpenNow,
  loadCache,
  rankSpatis,
  saveCache,
  sortRanked,
  type RankedSpati,
  type Spati,
} from "./lib/spati";
import {
  fetchPlaces,
  loadPlaceCache,
  rankPlaces,
  type Place,
  type PlaceKind,
  type RankedPlace,
} from "./lib/places";
import { inBerlin, loadBerlinPack } from "./lib/pack";
import {
  buildMeetUrl,
  buildTargetUrl,
  decodeMeetParam,
  readShareParams,
  MEET_TTL_MS,
  type MeetState,
} from "./lib/share";
import {
  addVisit,
  ageLabel,
  dayKey,
  exportReports,
  loadLastLocation,
  loadPersonal,
  neighbourhoodsCovered,
  saveLastLocation,
  savePersonal,
  visitStreak,
  type PersonalState,
} from "./lib/personal";
import { facingCue, headingUnreliable, nearCue, tickIntervalMs } from "./lib/cues";
import { stepSmoothedHeading } from "./lib/compass";
import { RING_DISTANCES_M, RING_MAX_M, ringFraction, ringPoint } from "./lib/rings";
import {
  fetchWeather,
  loadWeatherCache,
  weatherSuggestion,
  weatherWords,
  type WeatherStrip,
} from "./lib/weather";
import { APP_VERSION } from "./lib/version";
import {
  anticipationDeg,
  arcLift,
  bumpUsage,
  chunk,
  derivePose,
  easeFollowThrough,
  easeSlowInOut,
  loadUsage,
  planMotion,
  resolveReducedMotion,
  saveUsage,
  squashAt,
  type MotionAction,
  type Pose,
  type UsageCounts,
} from "./lib/motion";
import {
  matchesSearch,
  parseCoordinatePair,
  parseLooseNumber,
} from "./lib/input";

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
  | { kind: "stale"; at: LatLon; savedAt: number }
  | { kind: "manual"; at: LatLon; label: string }
  | { kind: "denied"; message: string };

// Hide the extra compass features for now, keep the
// code. One clear needle pointing at the nearest Späti. Flip to true to
// bring back the distance rings, nearby-shop dots and lime target dot.
const SHOW_COMPASS_EXTRAS = false;

type DataState =
  | { kind: "none" }
  | { kind: "loading" }
  | {
      kind: "ready";
      spatis: Spati[];
      source: "live" | "cache" | "pack";
      fetchedAt: number;
      packDate?: string;
    }
  | { kind: "error"; message: string };

type Mode = "spati" | "toilets" | "atm";

/** Anything the compass can point at, unified for display. */
interface TargetView {
  id: string;
  name: string;
  lat: number;
  lon: number;
  distanceM: number;
  bearingDeg: number;
  openingHours?: string;
  street?: string;
  suburb?: string;
  card?: "yes" | "no";
  /** Why the compass points here, when it is not simply nearest. */
  pinnedLabel?: string;
}

type ParkLookup =
  | { origin: string; state: "loading" | "none" | "error" }
  | { origin: string; state: "ready"; place: RankedPlace };

interface OverrideTarget {
  id: string;
  name: string;
  lat: number;
  lon: number;
  openingHours?: string;
  street?: string;
  suburb?: string;
  card?: "yes" | "no";
  pinnedLabel: string;
}

interface OrientationEventWithCompass extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

function nearestNeighbourhood(at: LatLon): string {
  let best = "Berlin";
  let bestDistance = Infinity;
  for (const place of NEIGHBOURHOODS) {
    const d = distanceMeters(at, place.at);
    if (d < bestDistance) {
      bestDistance = d;
      best = place.name;
    }
  }
  return best;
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
  const [calibrationHint, setCalibrationHint] = useState(false);
  const [openNowOnly, setOpenNowOnly] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("spati");
  const [places, setPlaces] = useState<{
    kind: PlaceKind;
    origin: string;
    list: Place[];
    state: "loading" | "ready" | "error";
  } | null>(null);
  const [placesRefresh, setPlacesRefresh] = useState(0);
  const [parkLookup, setParkLookup] = useState<ParkLookup | null>(null);
  const [override, setOverride] = useState<OverrideTarget | null>(null);
  const [meet, setMeet] = useState<MeetState | null>(null);
  const [meetExpired, setMeetExpired] = useState(false);
  const [personal, setPersonal] = useState<PersonalState>(() => loadPersonal());
  const [weather, setWeather] = useState<WeatherStrip | null>(() => loadWeatherCache());
  const [weatherSaved, setWeatherSaved] = useState(true);
  const [showMore, setShowMore] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [latInput, setLatInput] = useState("");
  const [lonInput, setLonInput] = useState("");
  const [reportNote, setReportNote] = useState("");
  const [toast, setToast] = useState<{ message: string; undo?: () => void } | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [updateWorker, setUpdateWorker] = useState<ServiceWorker | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [usage, setUsage] = useState<UsageCounts>(() => loadUsage());
  const [systemReducedMotion, setSystemReducedMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [refreshing, setRefreshing] = useState(false);
  const [weatherTried, setWeatherTried] = useState(false);
  const [compassNote, setCompassNote] = useState<string | null>(null);
  const [pasteInput, setPasteInput] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);
  const [hoodQuery, setHoodQuery] = useState("");
  const [hoodInput, setHoodInput] = useState("");
  const [lockPulse, setLockPulse] = useState(0);
  const [arrivalPulse, setArrivalPulse] = useState(0);
  const [arrowFrame, setArrowFrame] = useState({
    deg: 0,
    scaleX: 1,
    scaleY: 1,
    arcX: 0,
    arcY: 0,
  });

  const headingRef = useRef<number | null>(null);
  const headingTargetRef = useRef<number | null>(null);
  const headingAnimRef = useRef<number | null>(null);
  const headingFrameAtRef = useRef<number | null>(null);
  const reducedMotionRef = useRef(false);
  const headingSamplesRef = useRef<number[]>([]);
  const watchRef = useRef<number | null>(null);
  const shopLookupRef = useRef(0);
  const facingRef = useRef(false);
  const nearCuedRef = useRef<string | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const packTriedRef = useRef(false);
  const weatherKeyRef = useRef<string>("");
  const toastTimerRef = useRef<number | null>(null);
  const usageRef = useRef(usage);
  const arrowDegRef = useRef(0);
  const arrowAnimRef = useRef<number | null>(null);
  const arrowSwingRef = useRef(false);
  const latestArrowDegRef = useRef(0);
  const prevTargetIdRef = useRef<string | null>(null);
  const prevPoseRef = useRef<Pose>("searching");
  const morePushedRef = useRef(false);
  const suppressPopRef = useRef(false);

  const settings = personal.settings;
  const lateNight = lateNightActive(settings.lateNight, now);
  // Reduced motion: device setting or the in-app toggle, either wins.
  const reducedMotion = resolveReducedMotion(
    systemReducedMotion,
    settings.reduceMotion,
  );
  reducedMotionRef.current = reducedMotion;

  // Compass display smoothing: sensor readings land in a target ref
  // whenever they arrive, and a requestAnimationFrame loop eases the
  // shown heading towards it with a time-based low-pass filter
  // (src/lib/compass.ts). Jumpy or sparse sensor data still looks
  // like a calm, continuous glide, crossing north the short way.
  // The loop stops once settled, so it costs nothing at rest.
  // Reduced motion snaps straight to the reading, no glide.
  const kickHeadingLoop = useCallback(() => {
    if (headingAnimRef.current !== null) return;
    const frame = (nowMs: number) => {
      const target = headingTargetRef.current;
      if (target === null) {
        headingAnimRef.current = null;
        headingFrameAtRef.current = null;
        return;
      }
      const last = headingFrameAtRef.current;
      headingFrameAtRef.current = nowMs;
      const dtMs = last === null ? 16 : Math.min(100, nowMs - last);
      const current = headingRef.current;
      if (current === null || reducedMotionRef.current) {
        headingRef.current = target;
        setHeading(target);
        headingAnimRef.current = null;
        headingFrameAtRef.current = null;
        return;
      }
      const step = stepSmoothedHeading(current, target, dtMs);
      headingRef.current = step.heading;
      setHeading(step.heading);
      if (step.settled) {
        headingAnimRef.current = null;
        headingFrameAtRef.current = null;
        return;
      }
      headingAnimRef.current = requestAnimationFrame(frame);
    };
    headingAnimRef.current = requestAnimationFrame(frame);
  }, []);

  useEffect(
    () => () => {
      if (headingAnimRef.current !== null) {
        cancelAnimationFrame(headingAnimRef.current);
      }
      if (arrowAnimRef.current !== null) {
        cancelAnimationFrame(arrowAnimRef.current);
      }
    },
    [],
  );

  // Neighbourhood search: the input updates instantly, filtering
  // waits for a short pause in typing so fast typing never stutters.
  useEffect(() => {
    const timer = window.setTimeout(() => setHoodQuery(hoodInput), 120);
    return () => window.clearTimeout(timer);
  }, [hoodInput]);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (event: MediaQueryListEvent) =>
      setSystemReducedMotion(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  // Principle 20: count uses on device, so repeated actions calm down.
  const recordUse = useCallback((action: MotionAction) => {
    // Synchronous, so the animation plan for this very action and
    // the next one already see the new count.
    const next = bumpUsage(usageRef.current, action);
    usageRef.current = next;
    saveUsage(next);
    setUsage(next);
  }, []);

  const updatePersonal = useCallback(
    (change: (prev: PersonalState) => PersonalState) => {
      setPersonal((prev) => {
        const next = change(prev);
        savePersonal(next);
        return next;
      });
    },
    [],
  );

  const showToast = useCallback((message: string, undo?: () => void) => {
    setToast({ message, undo });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 8000);
  }, []);

  const position: LatLon | null =
    location.kind === "live" ||
    location.kind === "manual" ||
    location.kind === "stale"
      ? location.at
      : null;

  const secondaryOrigin = location.kind === "manual"
    ? `manual:${location.at.lat},${location.at.lon}`
    : location.kind;
  const activePlaces = places?.kind === mode && places.origin === secondaryOrigin ? places : null;

  const rankedPlaces = useMemo(
    () => position && activePlaces ? rankPlaces(activePlaces.list, position) : [],
    [position, activePlaces],
  );

  const hiddenIds = useMemo(
    () => new Set(personal.hidden.map((report) => report.id)),
    [personal.hidden],
  );

  const ranked: RankedSpati[] = useMemo(() => {
    if (!position || data.kind !== "ready") return [];
    const visible = data.spatis.filter((spati) => !hiddenIds.has(spati.id));
    const open = filterOpenNow(rankSpatis(visible, position, now), openNowOnly);
    return sortRanked(filterCard(open, settings.cardOnly), now, lateNight);
  }, [position, data, hiddenIds, openNowOnly, settings.cardOnly, now, lateNight]);

  const target: TargetView | null = useMemo(() => {
    if (!position) return null;
    if (mode !== "spati") {
      const picked = rankedPlaces.find((place) => place.id === selectedId) ?? rankedPlaces[0];
      return picked ? { ...picked } : null;
    }
    if (override) {
      return {
        ...override,
        distanceM: distanceMeters(position, override),
        bearingDeg: bearingDegrees(position, override),
      };
    }
    const picked = ranked.find((spati) => spati.id === selectedId) ?? ranked[0];
    return picked ? { ...picked } : null;
  }, [position, mode, rankedPlaces, selectedId, override, ranked]);

  const RadarTargetIcon = mode === "toilets" ? MapPin : mode === "atm" ? Banknote : Store;
  const radarGuidance = !target
    ? "Choose a target to use the compass."
    : mode === "toilets"
      ? "Follow the needle to the selected toilet."
      : mode === "atm"
        ? "Follow the needle to the selected cash machine."
        : "The needle points straight at your Späti.";

  const parkOrigin = mode === "spati" && target
    ? JSON.stringify([target.id, target.lat, target.lon])
    : null;
  const activePark = parkLookup?.origin === parkOrigin ? parkLookup : null;
  const park = activePark?.state === "ready" ? activePark.place : null;
  const parkState = activePark?.state;

  const relativeDeg =
    target && heading !== null ? signedTurn(heading, target.bearingDeg) : null;
  const arrowDeg = target
    ? heading !== null
      ? normalizeHeading(target.bearingDeg - heading)
      : target.bearingDeg
    : 0;
  const northMark = ringPoint(RING_MAX_M, -(heading ?? 0));
  // Principle 4, pose to pose: searching, locked, arrived.
  const pose = derivePose({
    hasTarget: target !== null,
    distanceM: target?.distanceM ?? null,
  });
  const lookupState = mode === "spati"
    ? data.kind
    : activePlaces?.state;
  const activeRefreshing = mode === "spati" ? refreshing : lookupState === "loading";
  const radarStatus = pose === "arrived"
    ? { header: "ARRIVED", badge: "You are basically there" }
    : pose === "locked"
      ? { header: "LOCKED", badge: "Locked on" }
      : location.kind === "asking"
        ? { header: "LOCATING", badge: "Finding your location" }
        : location.kind === "denied"
          ? { header: "NO LOCATION", badge: "Location unavailable" }
          : position === null
            ? { header: "STANDBY", badge: "Ready to search" }
            : lookupState === "loading" || (mode === "spati" && refreshing)
              ? { header: "SCANNING", badge: "Searching" }
              : lookupState === "error"
                ? { header: "LOAD FAILED", badge: "Could not load results" }
                : lookupState === "ready"
                  ? { header: "NO MATCH", badge: "No results nearby" }
                  : { header: "STANDBY", badge: "Ready to search" };
  const panelPlan = planMotion({
    action: "panel",
    useCount: usage.panel ?? 0,
    reducedMotion,
  });

  const refreshData = useCallback(
    async (centre: LatLon) => {
      const lookup = ++shopLookupRef.current;
      setRefreshing(true);
      setData((prev) => (prev.kind === "ready" ? prev : { kind: "loading" }));
      try {
        let spatis = await fetchSpatis(centre, 2000);
        if (lookup !== shopLookupRef.current) return;
        let radius = 2000;
        if (spatis.length === 0) {
          radius = 6000;
          spatis = await fetchSpatis(centre, radius);
        }
        if (lookup !== shopLookupRef.current) return;
        saveCache(centre, radius, spatis);
        setData({ kind: "ready", spatis, source: "live", fetchedAt: Date.now() });
      } catch (error) {
        if (lookup !== shopLookupRef.current) return;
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
      } finally {
        if (lookup === shopLookupRef.current) setRefreshing(false);
      }
    },
    [],
  );

  /** Instant results from the bundled Berlin pack, live data replaces it. */
  const loadPack = useCallback(async (centre: LatLon) => {
    if (packTriedRef.current || !inBerlin(centre)) return;
    packTriedRef.current = true;
    try {
      const pack = await loadBerlinPack();
      setData((prev) => {
        if (prev.kind === "ready" && prev.source === "live") return prev;
        if (prev.kind === "ready" && prev.source === "cache") {
          // Keep a fresh nearby cache; use the pack when the cache is
          // for somewhere else (nearest cached place far away).
          const nearest = Math.min(
            ...prev.spatis.map((spati) => distanceMeters(centre, spati)),
            Infinity,
          );
          if (nearest < 3000) return prev;
        }
        return {
          kind: "ready",
          spatis: pack.spatis,
          source: "pack",
          fetchedAt: Date.now(),
          packDate: pack.generatedAt,
        };
      });
    } catch {
      // Pack is a bonus; live fetch still runs.
    }
  }, []);

  const startLocation = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setLocation({
        kind: "denied",
        message: "This browser has no geolocation. Pick a neighbourhood below.",
      });
      setShowManual(true);
      setShowMore(true);
      return;
    }
    setLocation((prev) => (prev.kind === "stale" ? prev : { kind: "asking" }));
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
        saveLastLocation({ ...at, at: Date.now() });
        if (firstFix) {
          firstFix = false;
          void loadPack(at);
          void refreshData(at);
        }
      },
      (err) => {
        setLocation((prev) =>
          prev.kind === "stale"
            ? prev
            : {
                kind: "denied",
                message:
                  err.code === err.PERMISSION_DENIED
                    ? "Location permission denied. Allow it in your browser settings, or pick a neighbourhood below."
                    : "Could not get your location. Pick a neighbourhood below, or try again outside.",
              },
        );
        setShowManual(true);
        setShowMore(true);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
  }, [loadPack, refreshData]);

  const pickManual = useCallback(
    (at: LatLon, label: string) => {
      if (watchRef.current !== null) {
        navigator.geolocation.clearWatch(watchRef.current);
        watchRef.current = null;
      }
      setLocation({ kind: "manual", at, label });
      setSelectedId(null);
      setOverride(null);
      void loadPack(at);
      void refreshData(at);
    },
    [loadPack, refreshData],
  );

  const enableCompass = useCallback(async () => {
    const ctor = window.DeviceOrientationEvent as
      | (typeof DeviceOrientationEvent & {
          requestPermission?: () => Promise<string>;
        })
      | undefined;
    if (!ctor) {
      setCompassState("unavailable");
      setCompassNote(
        "No compass on this device. The arrow points north-up instead, and the direction hint still works.",
      );
      return;
    }
    if (typeof ctor.requestPermission === "function") {
      try {
        const answer = await ctor.requestPermission();
        if (answer !== "granted") {
          setCompassState("unavailable");
          setCompassNote(
            "Compass permission was declined, no problem. The arrow points north-up; allow motion access in your browser settings if you change your mind.",
          );
          return;
        }
      } catch {
        setCompassState("unavailable");
        setCompassNote(
          "The compass could not start. The arrow points north-up and the direction hint still works.",
        );
        return;
      }
    }
    setCompassNote(null);
    setCompassState("on");
  }, []);

  // Share and meet links, last known location, install and update hooks.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shareParams = readShareParams(params);
    const meetParam = shareParams.meet;
    if (meetParam) {
      const decoded = decodeMeetParam(meetParam);
      if (decoded.kind === "ok") {
        setMeet(decoded.state);
        setOverride({
          id: "meet/sender",
          name: decoded.state.target
            ? `Meet at ${decoded.state.target.name}`
            : "Meet point",
          lat: decoded.state.sender.lat,
          lon: decoded.state.sender.lon,
          pinnedLabel:
            "Meet link: pointing at where the sender was when they made it. It does not update live.",
        });
      } else if (decoded.kind === "expired") {
        setMeetExpired(true);
      }
    } else {
      const shared = shareParams.target;
      if (shared) {
        setOverride({
          id: shared.id ?? "shared/target",
          name: shared.name,
          lat: shared.lat,
          lon: shared.lon,
          pinnedLabel: "Shared Spati from a link.",
        });
      }
    }
    const last = loadLastLocation();
    if (last) {
      const at = { lat: last.lat, lon: last.lon };
      setLocation({ kind: "stale", at, savedAt: last.at });
      void loadPack(at);
      startLocation();
    }
    const onInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const onUpdate = (event: Event) => {
      setUpdateWorker((event as CustomEvent<ServiceWorker>).detail);
    };
    window.addEventListener("beforeinstallprompt", onInstall);
    window.addEventListener("spaeti-way:update-ready", onUpdate);
    return () => {
      window.removeEventListener("beforeinstallprompt", onInstall);
      window.removeEventListener("spaeti-way:update-ready", onUpdate);
    };
    // Runs once on mount by design.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Minute ticker so late-night mode and confidence labels stay honest.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000);
    return () => window.clearInterval(timer);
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
      const samples = headingSamplesRef.current;
      samples.push(next);
      if (samples.length > 24) samples.shift();
      setCalibrationHint(headingUnreliable(samples));
      // Low-pass the raw reading, then let the frame loop glide the
      // display heading to it. First reading shows immediately.
      headingTargetRef.current = smoothHeading(headingTargetRef.current, next);
      if (headingRef.current === null) {
        headingRef.current = headingTargetRef.current;
        setHeading(headingRef.current);
      } else {
        kickHeadingLoop();
      }
    };
    window.addEventListener("deviceorientationabsolute", onOrientation);
    window.addEventListener("deviceorientation", onOrientation);
    return () => {
      window.removeEventListener("deviceorientationabsolute", onOrientation);
      window.removeEventListener("deviceorientation", onOrientation);
    };
  }, [kickHeadingLoop]);

  useEffect(
    () => () => {
      if (watchRef.current !== null) {
        navigator.geolocation.clearWatch(watchRef.current);
      }
    },
    [],
  );

  // Weather strip, once per rounded position.
  useEffect(() => {
    if (!position) return;
    const key = `${position.lat.toFixed(2)},${position.lon.toFixed(2)}`;
    if (weatherKeyRef.current === key) return;
    weatherKeyRef.current = key;
    void fetchWeather(position).then((strip) => {
      setWeatherTried(true);
      if (strip) {
        setWeather(strip);
        setWeatherSaved(false);
      }
    });
  }, [position]);

  // Secondary targets (toilets, cash machines).
  useEffect(() => {
    if (mode === "spati" || !position) return;
    const kind = mode;
    const cached = loadPlaceCache(kind, position);
    setPlaces({ kind, origin: secondaryOrigin, list: cached ?? [], state: "loading" });
    let cancelled = false;
    fetchPlaces(kind, position, 1500)
      .then(async (found) => {
        const list = found.length > 0 ? found : await fetchPlaces(kind, position, 4000);
        if (!cancelled) {
          setPlaces({ kind, origin: secondaryOrigin, list, state: "ready" });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPlaces((prev) =>
            prev?.kind === kind && prev.origin === secondaryOrigin && prev.list.length > 0
              ? { ...prev, state: "ready" }
              : { kind, origin: secondaryOrigin, list: [], state: "error" },
          );
        }
      });
    return () => {
      cancelled = true;
    };
    // Refetch when mode or location source changes, after explicit refresh,
    // or when a manual location is picked. Do not refetch on every GPS tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, secondaryOrigin, placesRefresh]);

  // Vibration cues: facing the target, and arriving within 50 m.
  useEffect(() => {
    const facing = facingCue(facingRef.current, relativeDeg);
    facingRef.current = facing.facing;
    const near = nearCue(nearCuedRef.current, target?.id ?? null, target?.distanceM ?? null);
    nearCuedRef.current = near.cuedFor;
    if (!settings.vibrate || !("vibrate" in navigator)) return;
    if (near.cue) navigator.vibrate([90, 60, 90]);
    else if (facing.cue) navigator.vibrate(60);
  }, [relativeDeg, target?.id, target?.distanceM, settings.vibrate]);

  // Principles 1, 2, 5, 6, 7, 9 and 20 on the arrow itself.
  // Target switch: anticipation wind-up, then an arcing swing with
  // slow in and out, follow-through overshoot and squash on landing.
  // Heading drift on the same target: no tween here at all, the
  // displayed heading is already smoothed per frame (compass.ts),
  // so the arrow simply follows it. Restarting a tween on every
  // sensor tick was what made it crawl and stutter.
  // Reduced motion or heavy use: instant, no animation at all.
  useEffect(() => {
    latestArrowDegRef.current = arrowDeg;
    const targetId = target?.id ?? null;
    const targetChanged = prevTargetIdRef.current !== targetId;
    prevTargetIdRef.current = targetId;
    const from = arrowDegRef.current;
    const turn = signedTurn(from, arrowDeg);
    const to = from + turn;
    const settle = () => {
      // Land on the freshest arrow angle, not the one captured when
      // a swing started, so heading drift during a swing is kept.
      const latest =
        arrowDegRef.current +
        signedTurn(arrowDegRef.current, latestArrowDegRef.current);
      arrowDegRef.current = latest;
      arrowSwingRef.current = false;
      setArrowFrame({ deg: latest, scaleX: 1, scaleY: 1, arcX: 0, arcY: 0 });
    };
    if (!targetChanged) {
      // A target-switch swing owns the arrow until it lands.
      if (!arrowSwingRef.current) settle();
      return;
    }
    if (arrowAnimRef.current !== null) {
      cancelAnimationFrame(arrowAnimRef.current);
      arrowAnimRef.current = null;
    }
    if (reducedMotion || Math.abs(turn) < 0.05) {
      settle();
      return;
    }
    const plan = planMotion({
      action: "target-switch",
      useCount: usageRef.current["target-switch"] ?? 0,
      reducedMotion,
      turnDeg: turn,
    });
    if (!plan.animate) {
      settle();
      return;
    }
    const durationMs = plan.durationMs;
    const anticipationMs = plan.anticipationMs;
    const windDeg = anticipationDeg(turn, plan);
    const overshoot = plan.overshootDeg;
    const strength = 0.6 + Math.min(1.4, overshoot / 6);
    const startedAt = performance.now();
    const frame = (nowMs: number) => {
      const elapsed = nowMs - startedAt;
      if (elapsed < anticipationMs) {
        // Wind-up: counter-rotate and crouch before the swing.
        const t = easeSlowInOut(elapsed / anticipationMs);
        const deg = from + windDeg * t;
        arrowDegRef.current = deg;
        setArrowFrame({
          deg,
          scaleX: 1 + 0.03 * t,
          scaleY: 1 - 0.04 * t,
          arcX: 0,
          arcY: 2 * t,
        });
        arrowAnimRef.current = requestAnimationFrame(frame);
        return;
      }
      const swingMs = Math.max(1, durationMs - anticipationMs);
      const t = Math.min(1, (elapsed - anticipationMs) / swingMs);
      const startDeg = from + windDeg;
      const eased = easeFollowThrough(t, strength);
      const deg = startDeg + (to - startDeg) * eased;
      const squash = squashAt(t, plan.squash);
      const lift = plan ? arcLift(t, plan.arcPx) : 0;
      arrowDegRef.current = deg;
      setArrowFrame({
        deg,
        scaleX: squash.scaleX,
        scaleY: squash.scaleY,
        arcX: Math.sign(turn) * lift,
        arcY: -lift * 0.4,
      });
      if (t < 1) {
        arrowAnimRef.current = requestAnimationFrame(frame);
      } else {
        arrowAnimRef.current = null;
        settle();
      }
    };
    arrowSwingRef.current = true;
    arrowAnimRef.current = requestAnimationFrame(frame);
    // No cleanup cancel here: heading updates re-run this effect
    // every frame, and cancelling would kill the swing. Unmount
    // cleanup lives with the heading loop above.
  }, [arrowDeg, target?.id, reducedMotion]);

  // Principle 10, exaggerated feedback: a pulse ring on lock and a
  // bigger one on arrival. Pose changes only, never on repeat.
  useEffect(() => {
    const previous = prevPoseRef.current;
    prevPoseRef.current = pose;
    if (reducedMotion || previous === pose) return;
    if (pose === "locked" && previous === "searching") {
      setLockPulse((value) => value + 1);
    }
    if (pose === "arrived") {
      setArrivalPulse((value) => value + 1);
    }
  }, [pose, reducedMotion]);

  // Principle 19, Jakob: the browser Back button and Escape close
  // the More panel, like every other app.
  useEffect(() => {
    const onPop = () => {
      if (suppressPopRef.current) {
        suppressPopRef.current = false;
        return;
      }
      if (morePushedRef.current) {
        morePushedRef.current = false;
        setShowMore(false);
        setShowManual(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setToast(null);
      if (showMore) closeMoreRef.current();
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onKey);
    };
  }, [showMore]);

  // Sound ticks for pocket use. Off by default; rate follows alignment.
  useEffect(() => {
    if (!settings.sound) return;
    let timer: number | null = null;
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      const ctx = audioRef.current;
      const interval = tickIntervalMs(relativeDeg);
      if (ctx && interval !== null) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = relativeDeg !== null && Math.abs(relativeDeg) <= 15 ? 1320 : 880;
        gain.gain.setValueAtTime(0.08, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.05);
        osc.connect(gain).connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.06);
      }
      timer = window.setTimeout(tick, interval ?? 1000);
    };
    tick();
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [settings.sound, relativeDeg]);

  // Auto visit: standing within 30 m of the target Spati counts.
  useEffect(() => {
    if (mode !== "spati" || !target || target.distanceM > 30) return;
    if (target.id.startsWith("meet/") || target.id.startsWith("shared/")) return;
    const visit = {
      id: target.id,
      name: target.name,
      neighbourhood: target.suburb ?? nearestNeighbourhood(target),
      day: dayKey(new Date()),
    };
    updatePersonal((prev) => ({ ...prev, visits: addVisit(prev.visits, visit) }));
  }, [mode, target, updatePersonal]);

  const shareText = useCallback(
    async (title: string, url: string, copiedMessage: string) => {
      try {
        if (navigator.share) {
          await navigator.share({ title, url });
          return;
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
      try {
        await navigator.clipboard.writeText(url);
        showToast(copiedMessage);
      } catch {
        showToast(url);
      }
    },
    [showToast],
  );

  const findPark = useCallback(async () => {
    if (!target || !parkOrigin || parkState === "loading") return;
    const pending: ParkLookup = { origin: parkOrigin, state: "loading" };
    setParkLookup(pending);
    const finish = (result: ParkLookup) => {
      setParkLookup((current) => current === pending ? result : current);
    };
    const centre = { lat: target.lat, lon: target.lon };
    try {
      const cached = loadPlaceCache("park", centre);
      const found = cached ?? (await fetchPlaces("park", centre, 1200));
      const place = rankPlaces(found, centre)[0];
      finish(place
        ? { origin: parkOrigin, state: "ready", place }
        : { origin: parkOrigin, state: "none" });
    } catch {
      finish({ origin: parkOrigin, state: "error" });
    }
  }, [target, parkOrigin, parkState]);

  const openMore = useCallback(() => {
    setShowMore(true);
    recordUse("panel");
    if (!morePushedRef.current) {
      window.history.pushState({ spaetiMore: true }, "");
      morePushedRef.current = true;
    }
  }, [recordUse]);

  const closeMore = useCallback(() => {
    setShowMore(false);
    setShowManual(false);
    if (morePushedRef.current) {
      morePushedRef.current = false;
      suppressPopRef.current = true;
      window.history.back();
    }
  }, []);
  const closeMoreRef = useRef(closeMore);
  closeMoreRef.current = closeMore;

  const isFavourite = target !== null && personal.favouriteId === target.id;
  const streak = visitStreak(personal.visits, now);
  const hoods = neighbourhoodsCovered(personal.visits);
  const uniqueVisited = new Set(personal.visits.map((visit) => visit.id)).size;
  const standalone =
    typeof window !== "undefined" &&
    window.matchMedia("(display-mode: standalone)").matches;
  const vibrateSupported = typeof navigator !== "undefined" && "vibrate" in navigator;

  const dialDots = useMemo(() => {
    if (mode !== "spati") return [];
    return ranked
      .filter((spati) => spati.id !== target?.id)
      .slice(0, 6)
      .map((spati) => ({
        id: spati.id,
        name: spati.name,
        point: ringPoint(
          spati.distanceM,
          heading !== null ? signedTurn(heading, spati.bearingDeg) : spati.bearingDeg,
        ),
      }));
  }, [mode, ranked, target?.id, heading]);

  const targetDot = target
    ? ringPoint(
        target.distanceM,
        heading !== null ? signedTurn(heading, target.bearingDeg) : target.bearingDeg,
      )
    : null;

  const shellClasses = lateNight
    ? "min-h-dvh bg-[#171126] text-[#f9ebd1]"
    : "min-h-dvh bg-[#f9ebd1] text-[#21192f] dark:bg-[#171126] dark:text-[#f9ebd1]";
  const mutedClasses = lateNight
    ? "text-[#a58fc0]"
    : "text-[#715e8b] dark:text-[#a58fc0]";
  const cardClasses = lateNight
    ? "border-[#362951] bg-[#21192f]"
    : "border-[#e5d9bd] bg-white/70 dark:border-[#362951] dark:bg-[#21192f]";

  return (
    <main className={`${shellClasses}${reducedMotion ? " reduce-motion" : ""}`}>
      <div className="spaeti-app-shell mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pb-32 pt-4">
        <header className="masthead">
          <span className="flex items-center gap-2 font-black tracking-tight">
            <span className="brand-mark" aria-hidden="true">✳</span>
            Spaeti Way
          </span>
          <span className="masthead-meta">
            BERLIN, DE <span>{APP_VERSION}</span>
          </span>
        </header>
        <div className="spaeti-grid">
          <section className="kiosk-poster" aria-label="Späti Way poster">
            <p className="poster-kicker">
              <span aria-hidden="true" />
              BERLIN'S CORNER-SHOP COMPASS
            </p>
            <h1>
              SPÄTI
              <br />
              OR BUST.
            </h1>
            <p>The compass for your nearest Späti.</p>
            <p className="poster-aside">Your bottle deposit won't spend itself.</p>
            <div className="poster-stamp" aria-hidden="true">
              <span>KEIN</span>
              <b>STRESS.</b>
            </div>
          </section>
          <div>


        {updateWorker && (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-[#ff826d] px-4 py-3">
            <span className="text-sm font-medium">A new version is ready.</span>
            <button
              type="button"
              className="min-h-12 rounded-full bg-[#edfd57] px-4 font-semibold text-[#171126]"
              onClick={() => {
                updateWorker.postMessage("SKIP_WAITING");
                window.setTimeout(() => window.location.reload(), 300);
              }}
            >
              Update
            </button>
          </div>
        )}

        {meetExpired && (
          <p className="mt-3 rounded-2xl border border-[#ff826d] px-4 py-3 text-sm">
            That meet link has expired, so it is not pointing anywhere.
            Ask for a fresh one. Meet links are snapshots, they never
            update live.
          </p>
        )}
        {meet && !meetExpired && (
          <p className="mt-3 rounded-2xl border border-[#ff826d] px-4 py-3 text-sm">
            Meet link, valid until{" "}
            {new Date(meet.expiresAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
            . The arrow points at where the sender was when they made
            the link. It does not update live, there is no tracking.
          </p>
        )}

        <nav aria-label="Compass target" className="mt-4 grid grid-cols-3 gap-2">
          {(
            [
              ["spati", "Spati", Store],
              ["toilets", "Toilets", MapPin],
              ["atm", "Cash machine", Banknote],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => {
                recordUse("mode-switch");
                setMode(value);
                setSelectedId(null);
              }}
              className={`chip-motion flex min-h-12 items-center justify-center gap-1.5 rounded-full border px-2 text-sm font-semibold ${
                mode === value
                  ? "border-[#21192f] bg-[#21192f] text-[#f9ebd1] dark:border-[#edfd57] dark:bg-[#edfd57] dark:text-[#171126]"
                  : `border-[#d8c9a8] ${lateNight ? "border-[#715e8b]" : "dark:border-[#715e8b]"}`
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>

        <section className="radar mt-4" aria-label="Späti radar">
          <div className="radar-bar">
            <h2>
              <span aria-hidden="true">◉</span> Späti Radar
            </h2>
            <span className="radar-status">
              {radarStatus.header}
            </span>
          </div>
          <div className="radar-display">
          <div>
        <section
          aria-label={
            target
              ? `Compass pointing to ${target.name}, ${formatDistance(target.distanceM)} away`
              : "Compass"
          }
          data-pose={pose}
          className="dial-stage relative mx-auto mt-2 aspect-square w-full max-w-[300px]"
        >
          <div
            className="dial-3d absolute inset-0"
            style={
              reducedMotion
                ? undefined
                : {
                    transform: "rotateX(6deg)",
                    boxShadow: `${
                      relativeDeg !== null
                        ? Math.round(-Math.sin((relativeDeg * Math.PI) / 180) * 10)
                        : 0
                    }px 18px 28px rgba(33, 25, 47, 0.28)`,
                  }
            }
          >
          <div
            className={`absolute inset-0 rounded-full border-4 shadow-inner ${
              lateNight
                ? "border-[#f9ebd1]/70 bg-[#21192f]"
                : "border-[#21192f]/80 bg-white/60 dark:border-[#f9ebd1]/70 dark:bg-[#21192f]"
            }`}
          />
          {/* Distance rings stay as quiet guides, no labels on the
              dial. One clear arrow, one lime target dot, north. */}
          {SHOW_COMPASS_EXTRAS && RING_DISTANCES_M.map((distance) => (
            <div
              key={distance}
              aria-hidden="true"
              className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed opacity-60 ${
                lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"
              }`}
              style={{
                width: `${ringFraction(distance) * 100}%`,
                height: `${ringFraction(distance) * 100}%`,
              }}
            />
          ))}
          <span
            aria-hidden="true"
            className={`absolute -translate-x-1/2 -translate-y-1/2 text-base font-black ${mutedClasses}`}
            style={{ left: `${50 + northMark.x * 38}%`, top: `${50 + northMark.y * 38}%` }}
          >
            N
          </span>
          {SHOW_COMPASS_EXTRAS && dialDots.map((dot) => (
            <span
              key={dot.id}
              title={dot.name}
              aria-hidden="true"
              className={`dial-dot absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-50 ${
                dot.point.clamped
                  ? "bg-[#a58fc0]/60 dark:bg-[#715e8b]/60"
                  : "bg-[#715e8b] dark:bg-[#d8c9a8]"
              }`}
              style={{
                left: `${50 + dot.point.x * 48}%`,
                top: `${50 + dot.point.y * 48}%`,
              }}
            />
          ))}
          {SHOW_COMPASS_EXTRAS && targetDot && (
            <span
              aria-hidden="true"
              className="dial-dot target-dot absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#21192f] bg-[#edfd57] dark:border-[#f9ebd1]"
              style={{
                left: `${50 + targetDot.x * 48}%`,
                top: `${50 + targetDot.y * 48}%`,
              }}
            />
          )}
          {lockPulse > 0 && (
            <span
              key={`lock-${lockPulse}`}
              aria-hidden="true"
              className="pose-pulse absolute inset-6 rounded-full border-4 border-[#edfd57]"
            />
          )}
          {arrivalPulse > 0 && (
            <span
              key={`arrived-${arrivalPulse}`}
              aria-hidden="true"
              className="pose-pulse pose-pulse-big absolute inset-2 rounded-full border-4 border-[#b1ffcf]"
            />
          )}
          <div
            className="compass-arrow absolute inset-0 flex items-center justify-center"
            style={{
              transform: `translate(${arrowFrame.arcX}px, ${arrowFrame.arcY}px) rotate(${arrowFrame.deg}deg) scale(${arrowFrame.scaleX}, ${arrowFrame.scaleY})`,
            }}
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 240 240"
              aria-hidden="true"
              className={`${lateNight ? "h-48 w-48" : "h-40 w-40"} drop-shadow ${
                pose === "searching" ? "opacity-60" : ""
              }`}
            >
              <path
                d="M120 34 L152 134 L120 112 L88 134 Z"
                fill={pose === "searching" ? "#a58fc0" : "#ff826d"}
                stroke={lateNight ? "#f9ebd1" : "#21192f"}
                strokeWidth="5"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <div className="absolute inset-0 flex items-center justify-center">
            <span
              className={`centre-badge flex h-10 w-10 items-center justify-center rounded-full ${
                pose === "arrived"
                  ? "scale-110 bg-[#b1ffcf] text-[#21192f]"
                  : lateNight
                    ? "bg-[#f9ebd1] text-[#21192f]"
                    : "bg-[#21192f] text-[#f9ebd1] dark:bg-[#f9ebd1] dark:text-[#21192f]"
              }`}
            >
              <RadarTargetIcon className="h-5 w-5" aria-hidden="true" />
            </span>
          </div>
          </div>
        </section>
        <p className="mt-1 text-center text-xs font-semibold text-[#f9ebd1]/85">
          {radarGuidance}
        </p>
          </div>
        <section aria-live="polite" className="target-panel self-center text-center">
          <p className="mb-2">
            <span
              className={`inline-flex min-h-8 items-center rounded-full px-3 py-1 text-sm font-bold ${
                pose === "arrived"
                  ? "bg-[#b1ffcf] text-[#21192f]"
                  : pose === "locked"
                    ? "bg-[#edfd57] text-[#21192f]"
                    : lateNight
                      ? "bg-[#362951] text-[#d8c9a8]"
                      : "bg-[#e2d4f0] text-[#362951] dark:bg-[#362951] dark:text-[#d8c9a8]"
              }`}
            >
              {radarStatus.badge}
            </span>
          </p>
          {target ? (
            <>
              <p className="text-base font-semibold">
                {relativeDeg !== null
                  ? directionHint(relativeDeg)
                  : `Head ${cardinalDirection(target.bearingDeg)}`}
              </p>
              <p className="text-4xl font-black leading-tight tracking-tight">
                {target.name}
                {isFavourite && (
                  <Star
                    className="ml-2 inline h-6 w-6 fill-[#ff826d] text-[#21192f]"
                    aria-label="Your Stammspati"
                  />
                )}
              </p>
              <p className="mt-1">
                <span className="text-5xl font-black tracking-tight">
                  {formatDistance(target.distanceM)}
                </span>
              </p>
              <p className={`mt-1 text-sm panel-muted`}>
                about {walkingMinutes(target.distanceM)} min walk
                {target.street ? ` · ${target.street}` : ""}
              </p>
              {mode === "spati" && (
                <p className={`mt-0.5 text-xs panel-muted`}>
                  {confidenceLabel(target.openingHours, now)}
                  {target.openingHours ? ` (${target.openingHours})` : ""}
                  {" · "}
                  {cardLabel(target.card)}
                </p>
              )}
              {mode !== "spati" && target.openingHours && (
                <p className={`mt-0.5 text-xs panel-muted`}>
                  {confidenceLabel(target.openingHours, now)} ({target.openingHours})
                </p>
              )}
              {target.pinnedLabel && (
                <p className={`mt-1 text-sm panel-muted`}>
                  {target.pinnedLabel}{" "}
                  <button
                    type="button"
                    className="inline-flex min-h-12 items-center px-2 font-semibold underline underline-offset-4"
                    onClick={() => {
                      recordUse("target-switch");
                      setOverride(null);
                      setMeet(null);
                      setSelectedId(null);
                    }}
                  >
                    Back to nearest
                  </button>
                </p>
              )}
              {personal.notes[target.id] && (
                <p className={`mt-1 text-sm italic panel-muted`}>
                  Your note: {personal.notes[target.id]}
                </p>
              )}
            </>
          ) : (
            <p className={lateNight ? "text-[#d8c9a8]" : "text-[#4a3f5e] dark:text-[#d8c9a8]"}>
              {location.kind === "idle" &&
                "Tap Find my Spati and allow location. No account, nothing tracked."}
              {location.kind === "asking" && "Asking for your location..."}
              {location.kind === "denied" && location.message}
              {position !== null &&
                mode !== "spati" &&
                lookupState === "loading" &&
                "Loading from OpenStreetMap..."}
              {position !== null &&
                mode !== "spati" &&
                lookupState === "error" &&
                "Could not load that from OpenStreetMap. Check your connection and try again."}
              {position !== null &&
                mode !== "spati" &&
                lookupState === "ready" &&
                "None found nearby in OpenStreetMap."}
              {position !== null &&
                mode === "spati" &&
                data.kind === "loading" &&
                "Loading Spatis from OpenStreetMap..."}
              {position !== null &&
                mode === "spati" &&
                data.kind === "error" &&
                `Spati data failed to load: ${data.message}`}
              {position !== null &&
                mode === "spati" &&
                data.kind === "ready" &&
                "No Spati found nearby. Try turning off the filters, or refresh."}
              {position !== null &&
                mode === "spati" &&
                data.kind === "none" &&
                "Tap Refresh to load Spatis near you."}
            </p>
          )}
          {!target &&
            position !== null &&
            ((mode === "spati" && data.kind === "loading") ||
              (mode !== "spati" && lookupState === "loading")) && (
              <div className="mx-auto mt-4 min-h-[5.5rem] max-w-xs space-y-2" aria-hidden="true">
                <span className="skeleton-line block h-5 w-3/4 rounded" />
                <span className="skeleton-line block h-5 w-1/2 rounded" />
                <span className="skeleton-line block h-5 w-2/3 rounded" />
              </div>
            )}
          {heading === null && target && (
            <p className={`mt-2 text-sm panel-muted`}>
              Compass heading unavailable, so the arrow points north-up.
              Hold the phone flat and turn until north on the dial matches
              real north, then follow the arrow.
            </p>
          )}
          {lateNight && (
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[#ff826d] px-3 py-1 text-sm font-medium text-[#b1ffcf]">
              <Moon className="h-4 w-4" aria-hidden="true" />
              Late-night mode: late and 24/7 places first
            </p>
          )}
        </section>
          </div>
        </section>

        {!weather && position !== null && !weatherTried && (
          <p className="mt-2" aria-label="Weather loading">
            <span className="skeleton-line block h-4 w-44 rounded" aria-hidden="true" />
            <span className="sr-only">Weather loading</span>
          </p>
        )}
        {weather && (
          <p
            className={`mt-2 flex flex-wrap items-center gap-x-2 text-sm ${mutedClasses} ${
              pose === "searching" ? "" : "opacity-70"
            }`}
            aria-label="Weather"
          >
            <span>
              {weather.tempC}°C, {weatherWords(weather.code).toLowerCase()}
            </span>
            {weather.sunset && (
              <span className="inline-flex items-center gap-1">
                <Sunset className="h-4 w-4" aria-hidden="true" />
                Sunset {weather.sunset}
              </span>
            )}
            {weatherSaved && <span>(saved weather, offline)</span>}
            {weatherSuggestion(weather) && (
              <span className="w-full">{weatherSuggestion(weather)}</span>
            )}
          </p>
        )}
          </div>
        </div>
        {calibrationHint && heading !== null && (
          <p className="mt-2 rounded-2xl border border-[#ff826d] px-4 py-3 text-center text-sm">
            The compass heading looks jumpy. Wave the phone in a figure
            of eight, away from metal and magnets, to calibrate it.
          </p>
        )}


        {/*
          Principles 13 and 19: the two primary actions live in a
          familiar bottom bar, big and thumb-reachable, Find biggest.
          Everything else is a smaller secondary choice (Hick, 15).
        */}
        <section
          aria-label="Primary actions"
          className={`fixed inset-x-0 bottom-0 z-10 border-t backdrop-blur ${
            lateNight
              ? "border-[#362951] bg-[#171126]/90"
              : "border-[#e5d9bd] bg-[#f9ebd1]/90 dark:border-[#362951] dark:bg-[#171126]/90"
          }`}
          style={{
            paddingBottom: "max(12px, env(safe-area-inset-bottom))",
          }}
        >
          <div className="mx-auto flex w-full max-w-md gap-3 px-5 pt-3">
            <button
              type="button"
              onClick={() => {
                recordUse("find");
                startLocation();
              }}
              className="flex min-h-14 flex-[1.5] items-center justify-center gap-2 rounded-full bg-[#21192f] px-4 py-3 text-lg font-bold text-[#f9ebd1] shadow-md dark:bg-[#edfd57] dark:text-[#171126]"
            >
              <LocateFixed className="h-6 w-6" aria-hidden="true" />
              Find my Spati
            </button>
            <button
              type="button"
              aria-busy={activeRefreshing}
              onClick={() => {
                if (!position) return;
                recordUse("refresh");
                if (mode === "spati") void refreshData(position);
                else setPlacesRefresh((previous) => previous + 1);
              }}
              disabled={!position || (mode === "spati" ? data.kind === "loading" : activeRefreshing)}
              className={`flex min-h-14 flex-1 items-center justify-center gap-2 rounded-full border-2 px-4 py-3 font-semibold disabled:opacity-40 ${
                lateNight ? "border-[#f9ebd1]" : "border-[#21192f] dark:border-[#f9ebd1]"
              }`}
            >
              <RefreshCw
                className={`h-5 w-5 ${activeRefreshing ? "spin-slow" : ""}`}
                aria-hidden="true"
              />
              {activeRefreshing ? "Refreshing" : "Refresh"}
            </button>
          </div>
        </section>

        <section aria-label="Filters" className="mt-6">
          <h2 className={`text-sm font-bold uppercase tracking-wide ${mutedClasses}`}>
            Filters
          </h2>
          {compassState === "needs-permission" && (
            <button
              type="button"
              onClick={() => void enableCompass()}
              className={`mt-2 flex min-h-14 w-full items-center justify-center gap-2 rounded-full border-2 border-[#ff826d] px-4 py-3 font-semibold ${lateNight ? "text-[#b1ffcf]" : "text-[#362951] dark:text-[#b1ffcf]"}`}
            >
              <Compass className="h-5 w-5" aria-hidden="true" />
              Enable compass
            </button>
          )}
          {compassNote && (
            <p className="mt-2 rounded-2xl border border-[#ff826d] px-4 py-3 text-sm">
              {compassNote}
            </p>
          )}
          <div className="mt-2 grid grid-cols-2 gap-3">
          <label
            className={`flex min-h-12 cursor-pointer items-center justify-between gap-2 rounded-full border px-4 py-3 ${
              lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"
            }`}
          >
            <span className="font-medium">
              Open now{" "}
              <span className={`text-sm ${mutedClasses}`}>(likely counts)</span>
            </span>
            <input
              type="checkbox"
              checked={openNowOnly}
              onChange={(event) => {
                recordUse("filter");
                setOpenNowOnly(event.target.checked);
                setSelectedId(null);
              }}
              className="h-7 w-7 shrink-0 accent-[#362951]"
            />
          </label>
          <label
            className={`flex min-h-12 cursor-pointer items-center justify-between gap-2 rounded-full border px-4 py-3 ${
              lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"
            }`}
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              <CreditCard className="h-4 w-4" aria-hidden="true" />
              Card payment
            </span>
            <input
              type="checkbox"
              checked={settings.cardOnly}
              onChange={(event) => {
                recordUse("filter");
                updatePersonal((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, cardOnly: event.target.checked },
                }));
                setSelectedId(null);
              }}
              className="h-7 w-7 shrink-0 accent-[#362951]"
            />
          </label>
          </div>
        </section>

        <p className={`mt-3 text-center text-xs ${mutedClasses} ${pose === "searching" ? "" : "opacity-70"}`}>
          {location.kind === "live" &&
            `Location live${location.accuracyM ? `, accurate to about ${Math.round(location.accuracyM)} m` : ""}.`}
          {location.kind === "stale" &&
            `Last known location from ${ageLabel(location.savedAt)}, updating. The arrow may move once a fresh fix lands.`}
          {location.kind === "manual" && `Showing from ${location.label}.`}
          {data.kind === "ready" &&
            data.source === "pack" &&
            ` Offline Berlin pack: ${data.spatis.length} Spatis from OpenStreetMap, ${data.packDate ?? "bundled"}. Refresh for live data.`}
          {data.kind === "ready" &&
            data.source !== "pack" &&
            ` ${data.spatis.length} Spatis loaded (${data.source === "cache" ? "saved on device" : "fresh from OpenStreetMap"}).`}
          {compassState === "on" && heading !== null &&
            ` Heading ${Math.round(heading)} degrees.`}
          {compassState === "unavailable" && " No compass on this device."}
        </p>

        {mode === "spati" && ranked.length > 1 && (
          <section aria-label="Next nearest Spatis" className="mt-6">
            <h2 className={`text-sm font-bold uppercase tracking-wide ${mutedClasses}`}>
              Next nearest
            </h2>
            <ul className={`mt-2 divide-y rounded-2xl border ${cardClasses} ${lateNight ? "divide-[#362951]" : "divide-[#e5d9bd] dark:divide-[#362951]"}`}>
              {ranked.slice(0, 5).map((spati) => (
                <li key={spati.id}>
                  <button
                    type="button"
                    onClick={() => {
                      recordUse("target-switch");
                      setSelectedId(spati.id);
                      setOverride(null);
                    }}
                    aria-pressed={target?.id === spati.id}
                    className={`row-motion flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left ${
                      target?.id === spati.id
                        ? lateNight
                          ? "bg-[#362951] font-semibold"
                          : "bg-[#e2d4f0] font-semibold dark:bg-[#362951]"
                        : ""
                    }`}
                  >
                    <span>
                      <span className="block">
                        {spati.name}
                        {personal.favouriteId === spati.id && (
                          <Star className="ml-1.5 inline h-4 w-4 fill-[#ff826d] text-[#21192f]" aria-label="Stammspati" />
                        )}
                      </span>
                      <span className={`block text-sm ${mutedClasses}`}>
                        {confidenceLabel(spati.openingHours, now)}
                        {" · "}
                        {cardLabel(spati.card)}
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

        {rankedPlaces.length > 1 && (
          <section aria-label="Next nearest" className="mt-6">
            <h2 className={`text-sm font-bold uppercase tracking-wide ${mutedClasses}`}>
              Next nearest
            </h2>
            <ul className={`mt-2 divide-y rounded-2xl border ${cardClasses} ${lateNight ? "divide-[#362951]" : "divide-[#e5d9bd] dark:divide-[#362951]"}`}>
              {rankedPlaces.slice(0, 5).map((place) => (
                <li key={place.id}>
                  <button
                    type="button"
                    onClick={() => {
                      recordUse("target-switch");
                      setSelectedId(place.id);
                    }}
                    aria-pressed={target?.id === place.id}
                    className={`row-motion flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left ${
                      target?.id === place.id ? "bg-[#e2d4f0] font-semibold dark:bg-[#362951]" : ""
                    }`}
                  >
                    <span>{place.name}</span>
                    <span className="shrink-0 font-medium">
                      {formatDistance(place.distanceM)}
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
            onClick={() => (showMore ? closeMore() : openMore())}
            aria-expanded={showMore}
            className="flex min-h-12 items-center gap-2 font-semibold text-[#362951] underline underline-offset-4 dark:text-[#b1ffcf]"
          >
            More: favourite, notes, share, history, settings
            <ChevronDown
              className={`h-5 w-5 transition-transform ${showMore ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>

          {showMore && (
            <div
              className="panel-in mt-3 space-y-6"
              style={
                panelPlan.animate
                  ? { animationDuration: `${panelPlan.durationMs}ms` }
                  : undefined
              }
            >
              {target && mode === "spati" && (
                <div>
                  <h2 className={`text-sm font-bold uppercase tracking-wide ${mutedClasses}`}>
                    This Spati
                  </h2>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      className={`flex min-h-12 items-center justify-center gap-2 rounded-full border px-3 font-medium ${lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"}`}
                      onClick={() => {
                        updatePersonal((prev) => ({
                          ...prev,
                          favouriteId: isFavourite ? null : target.id,
                        }));
                        showToast(
                          isFavourite
                            ? "Stammspati removed."
                            : `${target.name} is your Stammspati now.`,
                        );
                      }}
                    >
                      <Star className={`h-4 w-4 ${isFavourite ? "fill-[#ff826d] text-[#21192f]" : ""}`} aria-hidden="true" />
                      {isFavourite ? "Unpin Stammspati" : "Pin as Stammspati"}
                    </button>
                    <button
                      type="button"
                      className={`flex min-h-12 items-center justify-center gap-2 rounded-full border px-3 font-medium ${lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"}`}
                      onClick={() => {
                        const visit = {
                          id: target.id,
                          name: target.name,
                          neighbourhood:
                            target.suburb ?? nearestNeighbourhood(target),
                          day: dayKey(new Date()),
                        };
                        updatePersonal((prev) => ({
                          ...prev,
                          visits: addVisit(prev.visits, visit),
                        }));
                        showToast(`Visit to ${target.name} saved on this device.`);
                      }}
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      Mark visited
                    </button>
                    <button
                      type="button"
                      className={`flex min-h-12 items-center justify-center gap-2 rounded-full border px-3 font-medium ${lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"}`}
                      onClick={() =>
                        void shareText(
                          `Spati: ${target.name}`,
                          buildTargetUrl(window.location.href, target),
                          "Link copied. It opens the compass on this Spati.",
                        )
                      }
                    >
                      <Share2 className="h-4 w-4" aria-hidden="true" />
                      Share this Spati
                    </button>
                    <button
                      type="button"
                      disabled={!position}
                      className={`flex min-h-12 items-center justify-center gap-2 rounded-full border px-3 font-medium disabled:opacity-40 ${lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"}`}
                      onClick={() => {
                        if (!position) return;
                        const url = buildMeetUrl(window.location.href, {
                          sender: position,
                          target,
                          expiresAt: Date.now() + MEET_TTL_MS,
                        });
                        void shareText(
                          "Meet at the Spati",
                          url,
                          "Meet link copied. It points at where you are now and expires in 2 hours. It does not update live.",
                        );
                      }}
                    >
                      <Users className="h-4 w-4" aria-hidden="true" />
                      Meet at the Spati
                    </button>
                    <button
                      type="button"
                      className={`flex min-h-12 items-center justify-center gap-2 rounded-full border px-3 font-medium ${lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"}`}
                      disabled={parkState === "loading"}
                      onClick={() => void findPark()}
                    >
                      <TreePine className="h-4 w-4" aria-hidden="true" />
                      {parkState === "loading" ? "Finding a park..." : "Park after the Spati"}
                    </button>
                    {personal.favouriteId && !isFavourite && (
                      <button
                        type="button"
                        className={`flex min-h-12 items-center justify-center gap-2 rounded-full border px-3 font-medium ${lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"}`}
                        onClick={() => {
                          const favourite =
                            data.kind === "ready"
                              ? data.spatis.find(
                                  (spati) => spati.id === personal.favouriteId,
                                )
                              : undefined;
                          if (favourite) {
                            setOverride({
                              ...favourite,
                              pinnedLabel: "Your Stammspati.",
                            });
                            setSelectedId(null);
                          } else {
                            showToast(
                              "Stammspati is not in the loaded data. Refresh near it, or it is in the Berlin pack.",
                            );
                          }
                        }}
                      >
                        <Star className="h-4 w-4 fill-[#ff826d] text-[#21192f]" aria-hidden="true" />
                        Point to Stammspati
                      </button>
                    )}
                  </div>
                  <p className={`mt-2 text-sm ${mutedClasses}`}>
                    Meet links are a snapshot of where you are, valid for
                    2 hours. Without accounts or a server they cannot
                    update live, and that is deliberate.
                  </p>

                  {park && (
                    <div className={`mt-3 rounded-2xl border px-4 py-3 ${cardClasses}`}>
                      <p className="font-semibold">
                        <TreePine className="mr-1.5 inline h-4 w-4" aria-hidden="true" />
                        {park.name}
                      </p>
                      <p className={`text-sm ${mutedClasses}`}>
                        {formatDistance(park.distanceM)} from {target.name},
                        about {walkingMinutes(park.distanceM)} min walk.
                      </p>
                      <button
                        type="button"
                        className="mt-2 min-h-12 rounded-full bg-[#21192f] px-4 font-semibold text-[#f9ebd1] dark:bg-[#edfd57] dark:text-[#171126]"
                        onClick={() =>
                          setOverride({
                            id: park.id,
                            name: park.name,
                            lat: park.lat,
                            lon: park.lon,
                            pinnedLabel: `Park after ${target.name}.`,
                          })
                        }
                      >
                        Point compass at the park
                      </button>
                    </div>
                  )}
                  {parkState === "none" && (
                    <p className={`mt-2 text-sm ${mutedClasses}`}>
                      No park or garden found within 1.2 km of this Spati
                      in OpenStreetMap.
                    </p>
                  )}
                  {parkState === "error" && (
                    <p className={`mt-2 text-sm ${mutedClasses}`}>
                      Park lookup failed. Check your connection and try again.
                    </p>
                  )}

                  <label className="mt-4 block">
                    <span className="font-medium">
                      Your note for {target.name}{" "}
                      <span className={`text-sm ${mutedClasses}`}>
                        (prices, stock, only on this device)
                      </span>
                    </span>
                    <textarea
                      value={personal.notes[target.id] ?? ""}
                      onChange={(event) =>
                        updatePersonal((prev) => ({
                          ...prev,
                          notes: { ...prev.notes, [target.id]: event.target.value },
                        }))
                      }
                      placeholder="e.g. Sterni 1.20, Club Mate usually in stock"
                      rows={2}
                      className={`mt-1 w-full rounded-xl border px-3 py-2 ${lateNight ? "border-[#715e8b] bg-[#21192f]" : "border-[#d8c9a8] bg-white dark:border-[#715e8b] dark:bg-[#21192f]"}`}
                    />
                  </label>

                  <div className="mt-4">
                    <label className="block">
                      <span className="font-medium">Not a Spati?</span>
                      <input
                        value={reportNote}
                        onChange={(event) => setReportNote(event.target.value)}
                        placeholder="Optional note, e.g. closed for good"
                        className={`mt-1 w-full rounded-xl border px-3 py-2 ${lateNight ? "border-[#715e8b] bg-[#21192f]" : "border-[#d8c9a8] bg-white dark:border-[#715e8b] dark:bg-[#21192f]"}`}
                      />
                    </label>
                    <button
                      type="button"
                      className="mt-2 flex min-h-12 items-center gap-2 rounded-full border border-red-700 px-4 font-medium text-red-800 dark:text-red-300"
                      onClick={() => {
                        const report = {
                          id: target.id,
                          name: target.name,
                          lat: target.lat,
                          lon: target.lon,
                          note: reportNote,
                          at: Date.now(),
                        };
                        updatePersonal((prev) => ({
                          ...prev,
                          hidden: [
                            ...prev.hidden.filter((r) => r.id !== report.id),
                            report,
                          ],
                        }));
                        setReportNote("");
                        setSelectedId(null);
                        setOverride(null);
                        showToast(`${target.name} hidden on this device.`, () =>
                          updatePersonal((prev) => ({
                            ...prev,
                            hidden: prev.hidden.filter((r) => r.id !== report.id),
                          })),
                        );
                      }}
                    >
                      <Flag className="h-4 w-4" aria-hidden="true" />
                      Hide it and save a correction note
                    </button>
                  </div>
                </div>
              )}

              <div>
                <h2 className={`text-sm font-bold uppercase tracking-wide ${mutedClasses}`}>
                  Your Spati history (this device only)
                </h2>
                {personal.visits.length === 0 ? (
                  <p className={`mt-2 text-sm ${mutedClasses}`}>
                    No visits yet. Walk within 30 m of your target Spati,
                    or tap Mark visited, and it counts here.
                  </p>
                ) : (
                  <div className="mt-2 text-sm">
                    <p>
                      {uniqueVisited} Spati{uniqueVisited === 1 ? "" : "s"} visited,{" "}
                      {personal.visits.length} visit
                      {personal.visits.length === 1 ? "" : "s"} total
                      {streak > 0 && `, ${streak} day streak`}.
                    </p>
                    {hoods.length > 0 && (
                      <p className={`mt-1 ${mutedClasses}`}>
                        Neighbourhoods covered ({hoods.length}): {hoods.join(", ")}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div>
                <h2 className={`text-sm font-bold uppercase tracking-wide ${mutedClasses}`}>
                  Settings
                </h2>
                <div className="mt-2 space-y-2">
                  <h3 className={`pt-1 text-sm font-semibold ${mutedClasses}`}>
                    Finding
                  </h3>
                  <label className={`flex min-h-12 cursor-pointer items-center justify-between gap-2 rounded-2xl border px-4 py-3 ${lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"}`}>
                    <span className="inline-flex items-center gap-2 font-medium">
                      <Moon className="h-4 w-4" aria-hidden="true" />
                      Late-night mode
                    </span>
                    <select
                      value={settings.lateNight}
                      onChange={(event) =>
                        updatePersonal((prev) => ({
                          ...prev,
                          settings: {
                            ...prev.settings,
                            lateNight: event.target.value as typeof settings.lateNight,
                          },
                        }))
                      }
                      className={`min-h-12 rounded-xl border px-2 ${lateNight ? "border-[#715e8b] bg-[#21192f]" : "border-[#d8c9a8] bg-white dark:border-[#715e8b] dark:bg-[#21192f]"}`}
                    >
                      <option value="auto">Auto after 22:00</option>
                      <option value="on">Always on</option>
                      <option value="off">Off</option>
                    </select>
                  </label>
                  <h3 className={`pt-2 text-sm font-semibold ${mutedClasses}`}>
                    Cues
                  </h3>
                  <label className={`flex min-h-12 cursor-pointer items-center justify-between gap-2 rounded-2xl border px-4 py-3 ${lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"}`}>
                    <span className="font-medium">
                      <Vibrate className="mr-2 inline h-4 w-4" aria-hidden="true" />
                      Vibration cues
                      <span className={`block text-sm font-normal ${mutedClasses}`}>
                        {vibrateSupported
                          ? "Buzz when you face the target, and within 50 m."
                          : "Not supported in this browser."}
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={settings.vibrate}
                      disabled={!vibrateSupported}
                      onChange={(event) =>
                        updatePersonal((prev) => ({
                          ...prev,
                          settings: { ...prev.settings, vibrate: event.target.checked },
                        }))
                      }
                      className="h-7 w-7 shrink-0 accent-[#362951]"
                    />
                  </label>
                  <label className={`flex min-h-12 cursor-pointer items-center justify-between gap-2 rounded-2xl border px-4 py-3 ${lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"}`}>
                    <span className="font-medium">
                      <Volume2 className="mr-2 inline h-4 w-4" aria-hidden="true" />
                      Sound ticks for pocket use
                      <span className={`block text-sm font-normal ${mutedClasses}`}>
                        Faster ticks as you turn towards the target. Off by default.
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={settings.sound}
                      onChange={(event) => {
                        if (event.target.checked && !audioRef.current) {
                          const Ctor =
                            window.AudioContext ??
                            (window as unknown as { webkitAudioContext?: typeof AudioContext })
                              .webkitAudioContext;
                          if (Ctor) audioRef.current = new Ctor();
                        }
                        void audioRef.current?.resume();
                        updatePersonal((prev) => ({
                          ...prev,
                          settings: { ...prev.settings, sound: event.target.checked },
                        }));
                      }}
                      className="h-7 w-7 shrink-0 accent-[#362951]"
                    />
                  </label>
                </div>

                <div className="mt-2 space-y-2">
                  <h3 className={`pt-1 text-sm font-semibold ${mutedClasses}`}>
                    Motion
                  </h3>
                  <label className={`flex min-h-12 cursor-pointer items-center justify-between gap-2 rounded-2xl border px-4 py-3 ${lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"}`}>
                    <span className="font-medium">
                      Reduce motion
                      <span className={`block text-sm font-normal ${mutedClasses}`}>
                        Auto follows your device. On stops non-essential
                        animation; state changes stay instant either way.
                      </span>
                    </span>
                    <select
                      value={settings.reduceMotion}
                      onChange={(event) => {
                        recordUse("toggle");
                        updatePersonal((prev) => ({
                          ...prev,
                          settings: {
                            ...prev.settings,
                            reduceMotion: event.target
                              .value as typeof settings.reduceMotion,
                          },
                        }));
                      }}
                      className={`min-h-12 shrink-0 rounded-xl border px-2 ${lateNight ? "border-[#715e8b] bg-[#21192f]" : "border-[#d8c9a8] bg-white dark:border-[#715e8b] dark:bg-[#21192f]"}`}
                    >
                      <option value="auto">Auto</option>
                      <option value="on">On</option>
                      <option value="off">Off</option>
                    </select>
                  </label>
                  <p className={`text-sm ${mutedClasses}`}>
                    Animations also calm down on their own the more you
                    use each action, so the app gets out of your way.
                  </p>
                </div>

                {!standalone && (
                  <div className={`mt-3 rounded-2xl border px-4 py-3 ${cardClasses}`}>
                    <p className="font-medium">Install Spaeti Way</p>
                    <p className={`text-sm ${mutedClasses}`}>
                      Installed, it opens straight to the arrow and works
                      offline with the Berlin pack.
                    </p>
                    {installPrompt ? (
                      <button
                        type="button"
                        className="mt-2 flex min-h-12 items-center gap-2 rounded-full bg-[#21192f] px-4 font-semibold text-[#f9ebd1] dark:bg-[#edfd57] dark:text-[#171126]"
                        onClick={() => void installPrompt.prompt()}
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                        Install app
                      </button>
                    ) : (
                      <p className={`mt-1 text-sm ${mutedClasses}`}>
                        On Android Chrome: menu, then Install app. On
                        iPhone Safari: Share, then Add to Home Screen.
                      </p>
                    )}
                  </div>
                )}

                {personal.hidden.length > 0 && (
                  <div className="mt-3">
                    <p className="font-medium">
                      Correction notes ({personal.hidden.length})
                    </p>
                    <p className={`text-sm ${mutedClasses}`}>
                      Hidden on this device. Export them to fix
                      OpenStreetMap for everyone.
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={`min-h-12 rounded-full border px-4 font-medium ${lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"}`}
                        onClick={() => {
                          void navigator.clipboard
                            .writeText(exportReports(personal.hidden))
                            .then(() => showToast("Correction notes copied."))
                            .catch(() => showToast(exportReports(personal.hidden)));
                        }}
                      >
                        Copy correction notes
                      </button>
                      <button
                        type="button"
                        className={`min-h-12 rounded-full border px-4 font-medium ${lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"}`}
                        onClick={() => {
                          const blob = new Blob([exportReports(personal.hidden)], {
                            type: "text/plain",
                          });
                          const link = document.createElement("a");
                          link.href = URL.createObjectURL(blob);
                          link.download = "spaeti-way-corrections.txt";
                          link.click();
                          URL.revokeObjectURL(link.href);
                        }}
                      >
                        Download as text file
                      </button>
                      <button
                        type="button"
                        className={`min-h-12 rounded-full border px-4 font-medium ${lateNight ? "border-[#715e8b]" : "border-[#d8c9a8] dark:border-[#715e8b]"}`}
                        onClick={() =>
                          updatePersonal((prev) => ({ ...prev, hidden: [] }))
                        }
                      >
                        Unhide all
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowManual((value) => !value)}
                  aria-expanded={showManual}
                  className="flex min-h-12 items-center gap-2 font-semibold text-[#362951] underline underline-offset-4 dark:text-[#b1ffcf]"
                >
                  <MapPin className="h-5 w-5" aria-hidden="true" />
                  No location? Pick a place instead
                </button>
                {showManual && (
                  <div className="mt-3">
                    <label className="block">
                      <span className="sr-only">Search neighbourhoods</span>
                      <input
                        type="search"
                        placeholder="Search neighbourhoods, umlauts optional"
                        value={hoodInput}
                        onChange={(event) => setHoodInput(event.target.value)}
                        className={`min-h-12 w-full rounded-xl border px-3 ${lateNight ? "border-[#715e8b] bg-[#21192f]" : "border-[#d8c9a8] bg-white dark:border-[#715e8b] dark:bg-[#21192f]"}`}
                      />
                    </label>
                    {chunk(
                      NEIGHBOURHOODS.filter((place) =>
                        matchesSearch(hoodQuery, place.name),
                      ),
                      5,
                    ).map((group, groupIndex) => (
                      <div
                        key={groupIndex}
                        className="mt-2 flex flex-wrap gap-2"
                      >
                        {group.map((place) => (
                          <button
                            key={place.name}
                            type="button"
                            onClick={() => {
                              setManualError(null);
                              pickManual(place.at, place.name);
                            }}
                            className={`chip-motion min-h-12 rounded-full border px-4 py-2 font-medium ${lateNight ? "border-[#715e8b] bg-[#21192f]" : "border-[#d8c9a8] bg-white/70 dark:border-[#715e8b] dark:bg-[#21192f]"}`}
                          >
                            {place.name}
                          </button>
                        ))}
                      </div>
                    ))}
                    {NEIGHBOURHOODS.every(
                      (place) => !matchesSearch(hoodQuery, place.name),
                    ) && (
                      <p className={`mt-2 text-sm ${mutedClasses}`}>
                        No neighbourhood matches that. Try Mitte, or paste
                        coordinates below.
                      </p>
                    )}
                    <form
                      className="mt-4 flex gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const parsed = parseCoordinatePair(pasteInput);
                        if (parsed) {
                          setManualError(null);
                          pickManual(parsed, "pasted coordinates");
                        } else {
                          setManualError(
                            "Could not read those coordinates. Paste a pair like 52.5200, 13.4050 or 52,5200 13,4050.",
                          );
                        }
                      }}
                    >
                      <label className="sr-only" htmlFor="paste-coords">
                        Paste coordinates
                      </label>
                      <input
                        id="paste-coords"
                        placeholder="Paste coordinates, any format"
                        value={pasteInput}
                        onChange={(event) => setPasteInput(event.target.value)}
                        className={`min-h-12 min-w-0 flex-1 rounded-xl border px-3 ${lateNight ? "border-[#715e8b] bg-[#21192f]" : "border-[#d8c9a8] bg-white dark:border-[#715e8b] dark:bg-[#21192f]"}`}
                      />
                      <button
                        type="submit"
                        className="min-h-12 shrink-0 rounded-xl bg-[#21192f] px-4 font-semibold text-[#f9ebd1] dark:bg-[#edfd57] dark:text-[#171126]"
                      >
                        Go
                      </button>
                    </form>
                    <form
                      className="mt-3 grid grid-cols-[1fr_1fr_auto] gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const lat = parseLooseNumber(latInput);
                        const lon = parseLooseNumber(lonInput);
                        if (
                          lat !== null &&
                          lon !== null &&
                          Math.abs(lat) <= 90 &&
                          Math.abs(lon) <= 180
                        ) {
                          setManualError(null);
                          pickManual({ lat, lon }, "entered coordinates");
                        } else {
                          setManualError(
                            "Latitude and longitude need to be numbers, for example 52,5200 and 13,4050. Comma decimals are fine.",
                          );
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
                        className={`min-h-12 min-w-0 rounded-xl border px-3 ${lateNight ? "border-[#715e8b] bg-[#21192f]" : "border-[#d8c9a8] bg-white dark:border-[#715e8b] dark:bg-[#21192f]"}`}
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
                        className={`min-h-12 min-w-0 rounded-xl border px-3 ${lateNight ? "border-[#715e8b] bg-[#21192f]" : "border-[#d8c9a8] bg-white dark:border-[#715e8b] dark:bg-[#21192f]"}`}
                      />
                      <button
                        type="submit"
                        className="min-h-12 rounded-xl bg-[#21192f] px-4 font-semibold text-[#f9ebd1] dark:bg-[#edfd57] dark:text-[#171126]"
                      >
                        Go
                      </button>
                    </form>
                    {manualError && (
                      <p role="alert" className="mt-2 text-sm font-medium">
                        {manualError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {toast && (
          <div
            role="status"
            className="toast-in fixed inset-x-4 bottom-28 z-20 mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl bg-[#21192f] px-4 py-3 text-[#f9ebd1] shadow-lg dark:bg-[#edfd57] dark:text-[#171126]"
          >
            <span className="text-sm font-medium">{toast.message}</span>
            <span className="flex shrink-0 gap-1">
              {toast.undo && (
                <button
                  type="button"
                  className="flex min-h-12 items-center gap-1 rounded-full px-3 font-semibold underline underline-offset-4"
                  onClick={() => {
                    toast.undo?.();
                    setToast(null);
                  }}
                >
                  <Undo2 className="h-4 w-4" aria-hidden="true" />
                  Undo
                </button>
              )}
              <button
                type="button"
                aria-label="Dismiss"
                className="flex min-h-12 min-w-12 items-center justify-center rounded-full"
                onClick={() => setToast(null)}
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </span>
          </div>
        )}

        <footer className={`mt-auto pt-8 text-center text-xs ${mutedClasses}`}>
          Spati, park, toilet and cash machine data from OpenStreetMap
          contributors (ODbL). Weather from Open-Meteo. Your location,
          notes and history stay on your device; only the search area
          is sent to OpenStreetMap, and a rounded position for weather.
        </footer>
      </div>
    </main>
  );
}
