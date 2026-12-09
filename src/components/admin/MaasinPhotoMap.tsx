import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useAdvancedMarkerRef,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  ExternalLink,
  Loader2,
  MapPin,
  Maximize2,
  Satellite,
  X,
} from 'lucide-react';
import { MAASIN_CENTER } from '../../data/maasinBarangays';
import { auth } from '../../lib/firebase';
import { FieldActivity, WorkerProfile } from '../../types/fieldWork';
import type { BarangayFeatureInfo, LiveMapLayerMode } from './LeafletLiveMap';

const LeafletLiveMap = lazy(() =>
  import('./LeafletLiveMap').then((m) => ({ default: m.LeafletLiveMap }))
);

interface MaasinPhotoMapProps {
  activities: FieldActivity[];
  workers?: WorkerProfile[];
  highlightedBarangay?: string | null;
  selectedActivityId: string | null;
  onSelectActivity: (activity: FieldActivity) => void;
  onInspectPhoto: (activity: FieldActivity) => void;
}

type MapLayerMode = LiveMapLayerMode;

interface DataFeatureLike {
  getProperty(name: string): unknown;
}

interface DataMouseEventLike {
  feature: DataFeatureLike;
}

const MAASIN_CITY_BOUNDS = {
  north: 10.2626,
  south: 10.1128,
  east: 124.9496,
  west: 124.7548,
};

const REGISTRANT_COLOR_PALETTE = [
  '#10b981', // Emerald
  '#3b82f6', // Blue
  '#f59e0b', // Amber
  '#f43f5e', // Rose
  '#8b5cf6', // Violet
  '#06b6d4', // Cyan
  '#f97316', // Orange
  '#ec4899', // Pink
  '#84cc16', // Lime
  '#6366f1', // Indigo
  '#eab308', // Yellow
  '#14b8a6', // Teal
  '#d946ef', // Fuchsia
  '#ef4444', // Red
  '#0ea5e9', // Sky
  '#a855f7', // Purple
  '#22c55e', // Green
  '#fb7185', // Coral
  '#38bdf8', // Light Blue
  '#facc15', // Gold
];

function getUniqueColorByIndex(index: number): string {
  if (index < REGISTRANT_COLOR_PALETTE.length) {
    return REGISTRANT_COLOR_PALETTE[index];
  }
  const extraIndex = index - REGISTRANT_COLOR_PALETTE.length + 1;
  const hue = Math.round((extraIndex * 137.508) % 360);
  const lightness = extraIndex % 2 === 0 ? 58 : 48;
  return `hsl(${hue}, 82%, ${lightness}%)`;
}

function normalizeBarangayKey(name: string): string {
  return name
    .replace(/\s*\(.*?\)\s*/g, '')
    .trim()
    .toLowerCase();
}

let cachedBarangaysGeoJson: object | null = null;

async function fetchMaasinBarangaysGeoJson(): Promise<object> {
  if (cachedBarangaysGeoJson) return cachedBarangaysGeoJson;
  const baseUrl = import.meta.env.BASE_URL || '/';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const res = await fetch(`${normalizedBase}data/maasin-barangays.geojson`);
  if (!res.ok) {
    throw new Error('Failed to load Maasin City barangay boundaries');
  }
  const data = (await res.json()) as object;
  cachedBarangaysGeoJson = data;
  return data;
}

interface RegistrantLegendItem {
  workerId: string;
  workerName: string;
  color: string;
  count: number;
}

interface MapControllerProps {
  activities: FieldActivity[];
  activitiesKey: string;
  selectedActivityId: string | null;
  fitCityTrigger: number;
}

const SatelliteMapController: React.FC<
  MapControllerProps & { onMapUnavailable?: () => void }
> = ({
  activities,
  activitiesKey,
  selectedActivityId,
  fitCityTrigger,
  onMapUnavailable,
}) => {
  const map = useMap();
  const activitiesRef = useRef<FieldActivity[]>(activities);
  activitiesRef.current = activities;
  const prevFitTriggerRef = useRef(fitCityTrigger);

  useEffect(() => {
    if (map || !onMapUnavailable) return;
    const timer = window.setTimeout(() => {
      onMapUnavailable();
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [map, onMapUnavailable]);

  useEffect(() => {
    if (!map) return;
    if (fitCityTrigger !== prevFitTriggerRef.current) {
      prevFitTriggerRef.current = fitCityTrigger;
      map.fitBounds(MAASIN_CITY_BOUNDS, 24);
      return;
    }

    const list = activitiesRef.current;

    if (selectedActivityId) {
      const target = list.find((a) => a.id === selectedActivityId);
      if (target) {
        map.panTo({ lat: target.latitude, lng: target.longitude });
        const currentZoom = map.getZoom();
        if (typeof currentZoom === 'number' && currentZoom < 16) {
          map.setZoom(16);
        }
        return;
      }
    }

    if (list.length === 0) {
      map.fitBounds(MAASIN_CITY_BOUNDS, 24);
      return;
    }

    if (list.length === 1) {
      map.panTo({ lat: list[0].latitude, lng: list[0].longitude });
      map.setZoom(15);
      return;
    }

    let north = -90;
    let south = 90;
    let east = -180;
    let west = 180;
    list.forEach((act) => {
      if (act.latitude > north) north = act.latitude;
      if (act.latitude < south) south = act.latitude;
      if (act.longitude > east) east = act.longitude;
      if (act.longitude < west) west = act.longitude;
    });
    map.fitBounds({ north, south, east, west }, 48);
  }, [map, activitiesKey, selectedActivityId, fitCityTrigger]);

  return null;
};

interface BarangayBoundaryLayerProps {
  visible: boolean;
  mapTypeId: MapLayerMode;
  highlightedBarangay: string | null;
  activeBarangayName: string | null;
  onHoverBarangay: (info: BarangayFeatureInfo | null) => void;
  onClickBarangay: (info: BarangayFeatureInfo) => void;
}

const BarangayBoundaryLayer: React.FC<BarangayBoundaryLayerProps> = ({
  visible,
  mapTypeId,
  highlightedBarangay,
  activeBarangayName,
  onHoverBarangay,
  onClickBarangay,
}) => {
  const map = useMap();
  const addedFeaturesRef = useRef<unknown[]>([]);
  const hoveredNameRef = useRef<string | null>(null);
  const hoverCbRef = useRef(onHoverBarangay);
  const clickCbRef = useRef(onClickBarangay);
  hoverCbRef.current = onHoverBarangay;
  clickCbRef.current = onClickBarangay;

  const [geoLoaded, setGeoLoaded] = useState(false);

  // Load GeoJSON once when map instance is ready
  useEffect(() => {
    if (!map) return;
    let cancelled = false;

    fetchMaasinBarangaysGeoJson()
      .then((geoJson) => {
        if (cancelled) return;
        // Remove any previously added features before re-adding
        addedFeaturesRef.current.forEach((f) => {
          try {
            map.data.remove(f as never);
          } catch {
            // Ignore cleanup errors
          }
        });
        const features = map.data.addGeoJson(geoJson);
        addedFeaturesRef.current = features;
        setGeoLoaded(true);
      })
      .catch((err) => {
        console.warn('Could not load Maasin barangay boundaries:', err);
      });

    const overListener = map.data.addListener(
      'mouseover',
      (event: DataMouseEventLike) => {
        const name = String(event.feature.getProperty('adm4_en') || '');
        const psgc = String(event.feature.getProperty('adm4_psgc') || '');
        const areaKm2 = Number(event.feature.getProperty('area_km2') || 0);
        if (name) {
          hoveredNameRef.current = name;
          hoverCbRef.current({ name, psgc, areaKm2 });
          map.data.revertStyle();
          map.data.overrideStyle(event.feature as never, {
            strokeColor: '#facc15',
            strokeWeight: 3,
            strokeOpacity: 1,
            fillColor: '#facc15',
            fillOpacity: 0.18,
            zIndex: 4,
          });
        }
      }
    );

    const outListener = map.data.addListener('mouseout', () => {
      hoveredNameRef.current = null;
      hoverCbRef.current(null);
      map.data.revertStyle();
    });

    const clickListener = map.data.addListener(
      'click',
      (event: DataMouseEventLike) => {
        const name = String(event.feature.getProperty('adm4_en') || '');
        const psgc = String(event.feature.getProperty('adm4_psgc') || '');
        const areaKm2 = Number(event.feature.getProperty('area_km2') || 0);
        if (name) {
          clickCbRef.current({ name, psgc, areaKm2 });
        }
      }
    );

    return () => {
      cancelled = true;
      overListener.remove();
      outListener.remove();
      clickListener.remove();
      addedFeaturesRef.current.forEach((f) => {
        try {
          map.data.remove(f as never);
        } catch {
          // Ignore cleanup errors
        }
      });
      addedFeaturesRef.current = [];
      setGeoLoaded(false);
    };
  }, [map]);

  // Apply reactive Data Layer styling when visibility, map type, or highlighted barangay changes
  useEffect(() => {
    if (!map || !geoLoaded) return;
    const isRoadmap = mapTypeId === 'roadmap';
    const filterKey = highlightedBarangay
      ? normalizeBarangayKey(highlightedBarangay)
      : '';
    const activeKey = activeBarangayName
      ? normalizeBarangayKey(activeBarangayName)
      : '';

    map.data.setStyle((feature: DataFeatureLike) => {
      if (!visible) {
        return { visible: false };
      }
      const featureName = String(feature.getProperty('adm4_en') || '');
      const featureKey = normalizeBarangayKey(featureName);
      const isHighlighted =
        (filterKey !== '' && featureKey === filterKey) ||
        (activeKey !== '' && featureKey === activeKey);

      if (isHighlighted) {
        return {
          visible: true,
          clickable: true,
          strokeColor: '#facc15',
          strokeOpacity: 1,
          strokeWeight: 3,
          fillColor: '#facc15',
          fillOpacity: 0.2,
          zIndex: 3,
        };
      }

      return {
        visible: true,
        clickable: true,
        strokeColor: isRoadmap ? '#0284c7' : '#38bdf8',
        strokeOpacity: isRoadmap ? 0.85 : 0.9,
        strokeWeight: 1.75,
        fillColor: isRoadmap ? '#0284c7' : '#38bdf8',
        fillOpacity: isRoadmap ? 0.08 : 0.06,
        zIndex: 1,
      };
    });
  }, [map, geoLoaded, visible, mapTypeId, highlightedBarangay, activeBarangayName]);

  return null;
};

interface ActivityMarkerProps {
  activity: FieldActivity;
  markerColor: string;
  isSelected: boolean;
  isInfoOpen: boolean;
  onSelect: () => void;
  onCloseInfo: () => void;
  onInspectPhoto: () => void;
}

const ActivityAdvancedMarker: React.FC<ActivityMarkerProps> = ({
  activity,
  markerColor,
  isSelected,
  isInfoOpen,
  onSelect,
  onCloseInfo,
  onInspectPhoto,
}) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const size = isSelected ? 26 : 18;

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: activity.latitude, lng: activity.longitude }}
        onClick={onSelect}
        zIndex={isSelected ? 30 : 10}
        title={`${activity.workerName} · Brgy. ${activity.barangay} (${activity.activityDate})`}
      >
        <div className="translate-y-1/2 cursor-pointer transition-transform hover:scale-110">
          <svg
            width={size}
            height={size}
            viewBox="0 0 28 28"
            className="drop-shadow-[0_2px_4px_rgba(0,0,0,0.6)]"
            aria-hidden="true"
          >
            {isSelected && (
              <circle
                cx="14"
                cy="14"
                r="13"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2"
                strokeOpacity="0.9"
              />
            )}
            <circle
              cx="14"
              cy="14"
              r={isSelected ? 10 : 11}
              fill={markerColor}
              stroke="#ffffff"
              strokeWidth="3"
            />
          </svg>
        </div>
      </AdvancedMarker>

      {isInfoOpen && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={260}
          onCloseClick={onCloseInfo}
        >
          <div className="p-1 text-slate-900 space-y-1.5 min-w-[200px]">
            <div className="flex items-center gap-2">
              <svg
                width="12"
                height="12"
                viewBox="0 0 12 12"
                className="shrink-0"
                aria-hidden="true"
              >
                <circle
                  cx="6"
                  cy="6"
                  r="5"
                  fill={markerColor}
                  stroke="#0f172a"
                  strokeWidth="1"
                />
              </svg>
              <span className="text-xs font-bold text-slate-900">
                Brgy. {activity.barangay}
              </span>
            </div>
            <div className="text-[11px] font-medium text-slate-800">
              {activity.workerName} · {activity.activityType}
            </div>
            <div className="text-[11px] font-mono text-slate-500 tabular-nums">
              {activity.activityDate} {activity.timeLogged}
            </div>
            <div className="text-[11px] font-mono text-slate-600 tabular-nums">
              {activity.latitude.toFixed(6)}, {activity.longitude.toFixed(6)}
            </div>
            <button
              type="button"
              onClick={onInspectPhoto}
              className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-800"
            >
              View GPS Photo
            </button>
          </div>
        </InfoWindow>
      )}
    </>
  );
};

export const MaasinPhotoMap: React.FC<MaasinPhotoMapProps> = ({
  activities,
  workers = [],
  highlightedBarangay = null,
  selectedActivityId,
  onSelectActivity,
  onInspectPhoto,
}) => {
  const [mapTypeId, setMapTypeId] = useState<MapLayerMode>('hybrid');
  const [showBoundaries, setShowBoundaries] = useState(true);
  const [hoveredBarangay, setHoveredBarangay] =
    useState<BarangayFeatureInfo | null>(null);
  const [selectedBoundary, setSelectedBoundary] =
    useState<BarangayFeatureInfo | null>(null);
  const [fitCityTrigger, setFitCityTrigger] = useState(0);
  const [openInfoId, setOpenInfoId] = useState<string | null>(null);
  const [mapsApiKey, setMapsApiKey] = useState<string | null>(null);
  const [loadingMapsConfig, setLoadingMapsConfig] = useState(true);
  const [googleMapsFallback, setGoogleMapsFallback] = useState(() => {
    try {
      return (
        typeof window !== 'undefined' &&
        sessionStorage.getItem('oca_gmp_fallback_origin') === window.location.origin
      );
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const handleFallback = () => {
      try {
        if (typeof window !== 'undefined') {
          sessionStorage.setItem('oca_gmp_fallback_origin', window.location.origin);
        }
      } catch {
        // Ignore storage restrictions
      }
      setGoogleMapsFallback(true);
    };
    window.addEventListener('gmp-map-fallback', handleFallback);
    window.addEventListener('gmp-quota-exceeded', handleFallback);
    return () => {
      window.removeEventListener('gmp-map-fallback', handleFallback);
      window.removeEventListener('gmp-quota-exceeded', handleFallback);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 2500);

    const loadMapsConfig = async () => {
      setLoadingMapsConfig(true);
      const envApiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

      try {
        const currentUser = auth.currentUser;
        if (currentUser) {
          const idToken = await currentUser.getIdToken();
          const res = await fetch('/api/maps/config', {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${idToken}`,
            },
            signal: controller.signal,
          });
          const contentType = res.headers.get('content-type') || '';
          if (res.ok && contentType.includes('application/json')) {
            const data = (await res.json()) as {
              configured?: boolean;
              apiKey?: string | null;
            };
            if (data.configured && data.apiKey) {
              if (active) {
                setMapsApiKey(data.apiKey);
                setLoadingMapsConfig(false);
              }
              return;
            }
          }
        }
      } catch {
        // Static/GitHub Pages hosts do not serve /api/maps/config; fall back cleanly.
      } finally {
        window.clearTimeout(timeoutId);
      }

      if (active) {
        setMapsApiKey(envApiKey || null);
        setLoadingMapsConfig(false);
      }
    };

    void loadMapsConfig();
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timeoutId);
    };
  }, []);

  const validActivities = useMemo(
    () =>
      activities.filter(
        (a) => Number.isFinite(a.latitude) && Number.isFinite(a.longitude)
      ),
    [activities]
  );

  // Assign a deterministic, unique color to each registrant across all filters
  const workerColorMap = useMemo(() => {
    const orderedWorkerIds: string[] = [];
    const seen: Record<string, boolean> = {};

    const sortedWorkers = [...workers].sort((a, b) =>
      a.uid.localeCompare(b.uid)
    );
    for (const w of sortedWorkers) {
      if (!seen[w.uid]) {
        seen[w.uid] = true;
        orderedWorkerIds.push(w.uid);
      }
    }

    const extraIds = Array.from(
      new Set(validActivities.map((a) => a.workerId))
    ).sort();
    for (const id of extraIds) {
      if (!seen[id]) {
        seen[id] = true;
        orderedWorkerIds.push(id);
      }
    }

    const colorMap: Record<string, string> = {};
    orderedWorkerIds.forEach((id, idx) => {
      colorMap[id] = getUniqueColorByIndex(idx);
    });
    return colorMap;
  }, [workers, validActivities]);

  // Build legend items for registrants appearing in the current map view
  const registrantLegend = useMemo(() => {
    const byId: Record<string, RegistrantLegendItem> = {};
    for (const act of validActivities) {
      if (!byId[act.workerId]) {
        byId[act.workerId] = {
          workerId: act.workerId,
          workerName: act.workerName,
          color: workerColorMap[act.workerId] || REGISTRANT_COLOR_PALETTE[0],
          count: 0,
        };
      }
      byId[act.workerId].count += 1;
    }
    return Object.values(byId).sort((a, b) =>
      a.workerName.localeCompare(b.workerName)
    );
  }, [validActivities, workerColorMap]);

  // Count logged activities per normalized barangay name
  const activityCountByBarangay = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const act of validActivities) {
      const key = normalizeBarangayKey(act.barangay);
      counts[key] = (counts[key] || 0) + 1;
    }
    return counts;
  }, [validActivities]);

  const activitiesKey = useMemo(
    () =>
      validActivities
        .map(
          (a) =>
            `${a.id}:${a.latitude.toFixed(5)}:${a.longitude.toFixed(5)}:${a.workerId}`
        )
        .join('|'),
    [validActivities]
  );

  const selected =
    validActivities.find((a) => a.id === selectedActivityId) ||
    validActivities[0];

  const displayedBoundary = hoveredBarangay || selectedBoundary;
  const displayedBoundaryLogCount = displayedBoundary
    ? activityCountByBarangay[normalizeBarangayKey(displayedBoundary.name)] || 0
    : 0;

  const usingGoogleMaps = Boolean(mapsApiKey) && !googleMapsFallback;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <div className="lg:col-span-2 bg-white border border-[#D9E2D6] rounded-2xl overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b border-[#D9E2D6] bg-[#F5F9F2] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 font-semibold text-[#0F1F14]">
            <Satellite className="w-4 h-4 text-[#166B1A] shrink-0" />
            <span>
              {usingGoogleMaps
                ? `Maasin City Google Satellite — Registrant Markings (${validActivities.length})`
                : `Maasin City Live Satellite — Registrant Markings (${validActivities.length})`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowBoundaries((v) => !v)}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                showBoundaries
                  ? 'border-[#0891C7] bg-[#EFF8FC] text-[#075985]'
                  : 'border-[#CBDAC7] bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {showBoundaries ? 'Barangay Boundaries: On' : 'Barangay Boundaries: Off'}
            </button>

            <button
              type="button"
              onClick={() => setFitCityTrigger((n) => n + 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#CBDAC7] bg-white text-[11px] font-semibold text-[#145318] hover:bg-[#EFF7EF] whitespace-nowrap shrink-0"
              title="Zoom to full Maasin City boundary"
            >
              <Maximize2 className="w-3 h-3" />
              All 70 Barangays
            </button>

            <div
              className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#E6EFE3] border border-[#CBDAC7]"
              role="group"
              aria-label="Map layer mode"
            >
              {(
                [
                  { id: 'hybrid', label: 'Satellite + Labels' },
                  { id: 'satellite', label: 'Satellite' },
                  { id: 'roadmap', label: 'Street Map' },
                ] as const
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setMapTypeId(mode.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    mapTypeId === mode.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="w-full h-[380px] sm:h-[460px] bg-slate-900 relative">
          {showBoundaries && displayedBoundary && (
            <div className="absolute top-3 left-3 z-20 bg-slate-950/85 text-white border border-sky-400/50 rounded-xl px-3 py-2 text-xs shadow-lg backdrop-blur-xs flex items-center gap-3 pointer-events-auto">
              <div>
                <div className="font-bold text-sky-200">
                  Brgy. {displayedBoundary.name}, Maasin City
                </div>
                <div className="text-[11px] text-slate-300 tabular-nums">
                  {displayedBoundaryLogCount}{' '}
                  {displayedBoundaryLogCount === 1 ? 'activity' : 'activities'} logged
                  {displayedBoundary.areaKm2 > 0
                    ? ` · ${displayedBoundary.areaKm2} km²`
                    : ''}
                </div>
              </div>
              {selectedBoundary && !hoveredBarangay && (
                <button
                  type="button"
                  onClick={() => setSelectedBoundary(null)}
                  className="p-1 rounded hover:bg-slate-800 text-slate-300 hover:text-white"
                  aria-label="Clear selected barangay boundary"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {loadingMapsConfig ? (
            <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-slate-300 gap-2">
              <Loader2 className="w-7 h-7 animate-spin text-teal-400" />
              <div className="text-xs font-medium">
                Loading Live Map...
              </div>
            </div>
          ) : usingGoogleMaps && mapsApiKey ? (
            <APIProvider
              apiKey={mapsApiKey}
              language="en"
              region="PH"
              libraries={['marker']}
              onError={() => {
                try {
                  if (typeof window !== 'undefined') {
                    sessionStorage.setItem('oca_gmp_fallback_origin', window.location.origin);
                  }
                } catch {
                  // Ignore
                }
                setGoogleMapsFallback(true);
              }}
            >
              <GoogleMap
                mapId="DEMO_MAP_ID"
                mapTypeId={mapTypeId}
                defaultCenter={MAASIN_CENTER}
                defaultZoom={12}
                gestureHandling="greedy"
                mapTypeControl={false}
                streetViewControl={true}
                fullscreenControl={true}
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                className="w-full h-full"
              >
                <SatelliteMapController
                  activities={validActivities}
                  activitiesKey={activitiesKey}
                  selectedActivityId={selectedActivityId}
                  fitCityTrigger={fitCityTrigger}
                  onMapUnavailable={() => setGoogleMapsFallback(true)}
                />

                <BarangayBoundaryLayer
                  visible={showBoundaries}
                  mapTypeId={mapTypeId}
                  highlightedBarangay={highlightedBarangay}
                  activeBarangayName={selectedBoundary?.name || null}
                  onHoverBarangay={setHoveredBarangay}
                  onClickBarangay={setSelectedBoundary}
                />

                {validActivities.map((act) => (
                  <ActivityAdvancedMarker
                    key={act.id}
                    activity={act}
                    markerColor={
                      workerColorMap[act.workerId] ||
                      REGISTRANT_COLOR_PALETTE[0]
                    }
                    isSelected={act.id === selectedActivityId}
                    isInfoOpen={openInfoId === act.id}
                    onSelect={() => {
                      onSelectActivity(act);
                      setOpenInfoId(act.id);
                    }}
                    onCloseInfo={() => setOpenInfoId(null)}
                    onInspectPhoto={() => onInspectPhoto(act)}
                  />
                ))}
              </GoogleMap>
            </APIProvider>
          ) : (
            <Suspense
              fallback={
                <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-slate-300 gap-2">
                  <Loader2 className="w-7 h-7 animate-spin text-teal-400" />
                  <div className="text-xs font-medium">
                    Initializing Maasin City Live Map...
                  </div>
                </div>
              }
            >
              <LeafletLiveMap
                activities={validActivities}
                activitiesKey={activitiesKey}
                workerColorMap={workerColorMap}
                defaultColor={REGISTRANT_COLOR_PALETTE[0]}
                cityBounds={MAASIN_CITY_BOUNDS}
                mapTypeId={mapTypeId}
                showBoundaries={showBoundaries}
                highlightedBarangay={highlightedBarangay}
                activeBarangayName={selectedBoundary?.name || null}
                selectedActivityId={selectedActivityId}
                openInfoId={openInfoId}
                fitCityTrigger={fitCityTrigger}
                loadBarangaysGeoJson={fetchMaasinBarangaysGeoJson}
                normalizeBarangayKey={normalizeBarangayKey}
                onHoverBarangay={setHoveredBarangay}
                onClickBarangay={setSelectedBoundary}
                onSelectActivity={(act) => {
                  onSelectActivity(act);
                  setOpenInfoId(act.id);
                }}
                onCloseInfo={() => setOpenInfoId(null)}
                onInspectPhoto={onInspectPhoto}
              />
            </Suspense>
          )}
        </div>

        {registrantLegend.length > 0 && (
          <div className="px-4 py-3 border-t border-[#D9E2D6] bg-[#F5F9F2] flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <span className="font-semibold text-[#145318] shrink-0">
              Registrant Legend:
            </span>
            {registrantLegend.map((item) => (
              <div
                key={item.workerId}
                className="inline-flex items-center gap-1.5 text-slate-700"
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  className="shrink-0"
                  aria-hidden="true"
                >
                  <circle
                    cx="6"
                    cy="6"
                    r="5"
                    fill={item.color}
                    stroke="#ffffff"
                    strokeWidth="1.5"
                  />
                </svg>
                <span className="font-medium text-slate-900">
                  {item.workerName}
                </span>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  ({item.count})
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bg-white border border-[#D9E2D6] rounded-2xl flex flex-col overflow-hidden max-h-[560px]">
        <div className="px-4 py-3 border-b border-[#D9E2D6] bg-[#EFF8FC]">
          <div className="text-sm font-bold text-[#0C4A6E]">
            Geotagged Photo Feed
          </div>
          <p className="text-xs text-[#075985]">
            Each circle color uniquely identifies its registrant. Click to focus.
          </p>
        </div>

        <div className="overflow-y-auto divide-y divide-[#E5ECE2] flex-1">
          {validActivities.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 text-center">
              No uploaded photo coordinates match the current filter.
            </div>
          ) : (
            validActivities.map((act) => {
              const active = selected?.id === act.id;
              const markerColor =
                workerColorMap[act.workerId] || REGISTRANT_COLOR_PALETTE[0];
              return (
                <div
                  key={act.id}
                  onClick={() => {
                    onSelectActivity(act);
                    setOpenInfoId(act.id);
                  }}
                  className={`p-3.5 cursor-pointer transition-colors ${
                    active ? 'bg-[#EFF7EF]' : 'hover:bg-[#F7FAF5]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <svg
                          width="11"
                          height="11"
                          viewBox="0 0 12 12"
                          className="shrink-0"
                          aria-hidden="true"
                        >
                          <circle
                            cx="6"
                            cy="6"
                            r="5"
                            fill={markerColor}
                            stroke="#0f172a"
                            strokeWidth="1"
                          />
                        </svg>
                        <span className="text-xs font-semibold text-slate-900 truncate">
                          Brgy. {act.barangay}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 truncate pl-4">
                        {act.workerName} · {act.activityType}
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-semibold capitalize shrink-0 ${
                        act.verificationStatus === 'verified'
                          ? 'text-[#166B1A]'
                          : act.verificationStatus === 'flagged'
                            ? 'text-red-700'
                            : 'text-[#075985]'
                      }`}
                    >
                      {act.verificationStatus}
                    </span>
                  </div>

                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-[#166B1A]" />
                      {act.latitude.toFixed(5)}, {act.longitude.toFixed(5)}
                    </span>
                    <span>
                      {act.activityDate} {act.timeLogged}
                    </span>
                  </div>

                  <div className="mt-2 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInspectPhoto(act);
                      }}
                      className="text-xs font-semibold text-[#166B1A] hover:text-[#115515]"
                    >
                      View GPS Photo
                    </button>
                    <a
                      href={`https://maps.google.com/?q=${act.latitude},${act.longitude}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
                    >
                      Maps
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
