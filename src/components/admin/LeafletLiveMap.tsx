import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MAASIN_CENTER } from '../../data/maasinBarangays';
import { FieldActivity } from '../../types/fieldWork';

export type LiveMapLayerMode = 'hybrid' | 'satellite' | 'roadmap';

export interface BarangayFeatureInfo {
  name: string;
  psgc: string;
  areaKm2: number;
}

export interface CityBoundsRect {
  north: number;
  south: number;
  east: number;
  west: number;
}

interface LeafletLiveMapProps {
  activities: FieldActivity[];
  activitiesKey: string;
  workerColorMap: Record<string, string>;
  defaultColor: string;
  cityBounds: CityBoundsRect;
  mapTypeId: LiveMapLayerMode;
  showBoundaries: boolean;
  highlightedBarangay: string | null;
  activeBarangayName: string | null;
  selectedActivityId: string | null;
  openInfoId: string | null;
  fitCityTrigger: number;
  loadBarangaysGeoJson: () => Promise<object>;
  normalizeBarangayKey: (name: string) => string;
  onHoverBarangay: (info: BarangayFeatureInfo | null) => void;
  onClickBarangay: (info: BarangayFeatureInfo) => void;
  onSelectActivity: (activity: FieldActivity) => void;
  onCloseInfo: () => void;
  onInspectPhoto: (activity: FieldActivity) => void;
}

function getFeatureProps(feature: unknown): BarangayFeatureInfo {
  const props =
    (feature as { properties?: Record<string, unknown> } | null)?.properties ||
    {};
  return {
    name: String(props.adm4_en || ''),
    psgc: String(props.adm4_psgc || ''),
    areaKm2: Number(props.area_km2 || 0),
  };
}

function buildPopupElement(
  activity: FieldActivity,
  markerColor: string,
  onInspectPhoto: () => void
): HTMLElement {
  const root = document.createElement('div');
  root.className = 'p-0.5 text-slate-900 space-y-1 min-w-[195px] font-sans';

  const header = document.createElement('div');
  header.className = 'flex items-center gap-2';

  const dot = document.createElement('span');
  dot.style.display = 'inline-block';
  dot.style.width = '10px';
  dot.style.height = '10px';
  dot.style.borderRadius = '9999px';
  dot.style.backgroundColor = markerColor;
  dot.style.border = '1px solid #0f172a';
  dot.style.flexShrink = '0';

  const title = document.createElement('span');
  title.className = 'text-xs font-bold text-slate-900';
  title.textContent = `Brgy. ${activity.barangay}`;

  header.appendChild(dot);
  header.appendChild(title);
  root.appendChild(header);

  const workerLine = document.createElement('div');
  workerLine.className = 'text-[11px] font-medium text-slate-800';
  workerLine.textContent = `${activity.workerName} · ${activity.activityType}`;
  root.appendChild(workerLine);

  const timeLine = document.createElement('div');
  timeLine.className = 'text-[11px] font-mono text-slate-500';
  timeLine.textContent = `${activity.activityDate} ${activity.timeLogged}`;
  root.appendChild(timeLine);

  const coordsLine = document.createElement('div');
  coordsLine.className = 'text-[11px] font-mono text-slate-600';
  coordsLine.textContent = `${activity.latitude.toFixed(6)}, ${activity.longitude.toFixed(6)}`;
  root.appendChild(coordsLine);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className =
    'mt-1 inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-800 cursor-pointer';
  btn.textContent = 'View GPS Photo';
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    onInspectPhoto();
  });
  root.appendChild(btn);

  return root;
}

export const LeafletLiveMap: React.FC<LeafletLiveMapProps> = ({
  activities,
  activitiesKey,
  workerColorMap,
  defaultColor,
  cityBounds,
  mapTypeId,
  showBoundaries,
  highlightedBarangay,
  activeBarangayName,
  selectedActivityId,
  openInfoId,
  fitCityTrigger,
  loadBarangaysGeoJson,
  normalizeBarangayKey,
  onHoverBarangay,
  onClickBarangay,
  onSelectActivity,
  onCloseInfo,
  onInspectPhoto,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayersRef = useRef<L.TileLayer[]>([]);
  const geoLayerRef = useRef<L.GeoJSON | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const markersByIdRef = useRef<Record<string, L.CircleMarker>>({});
  const isTearingDownMarkersRef = useRef(false);
  const prevFitTriggerRef = useRef(fitCityTrigger);
  const [geoLoaded, setGeoLoaded] = useState(false);

  const callbacksRef = useRef({
    onHoverBarangay,
    onClickBarangay,
    onSelectActivity,
    onCloseInfo,
    onInspectPhoto,
    normalizeBarangayKey,
  });
  callbacksRef.current = {
    onHoverBarangay,
    onClickBarangay,
    onSelectActivity,
    onCloseInfo,
    onInspectPhoto,
    normalizeBarangayKey,
  };

  const activitiesRef = useRef(activities);
  activitiesRef.current = activities;

  const cityBoundsRef = useRef(cityBounds);
  cityBoundsRef.current = cityBounds;

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const map = L.map(el, {
      center: [MAASIN_CENTER.lat, MAASIN_CENTER.lng],
      zoom: 12,
      zoomControl: true,
    });
    mapRef.current = map;

    const markersGroup = L.layerGroup().addTo(map);
    markersLayerRef.current = markersGroup;

    const rafId = window.requestAnimationFrame(() => {
      map.invalidateSize({ animate: false });
    });
    const settleTimer = window.setTimeout(() => {
      map.invalidateSize({ animate: false });
    }, 250);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.invalidateSize({ animate: false });
          })
        : null;
    resizeObserver?.observe(el);

    let cancelled = false;
    loadBarangaysGeoJson()
      .then((geoJson) => {
        if (cancelled || !mapRef.current) return;
        const geoLayer = L.geoJSON(
          geoJson as Parameters<typeof L.geoJSON>[0],
          {
            style: () => ({
              color: '#38bdf8',
              weight: 1.75,
              opacity: 0.9,
              fillColor: '#38bdf8',
              fillOpacity: 0.06,
            }),
            onEachFeature: (feature, layer) => {
              const info = getFeatureProps(feature);
              if (!info.name) return;

              layer.on('mouseover', () => {
                callbacksRef.current.onHoverBarangay(info);
                if (typeof (layer as L.Path).setStyle === 'function') {
                  (layer as L.Path).setStyle({
                    color: '#facc15',
                    weight: 3,
                    opacity: 1,
                    fillColor: '#facc15',
                    fillOpacity: 0.18,
                  });
                }
              });

              layer.on('mouseout', () => {
                callbacksRef.current.onHoverBarangay(null);
                geoLayer.resetStyle(layer as L.Path);
              });

              layer.on('click', () => {
                callbacksRef.current.onClickBarangay(info);
              });
            },
          }
        ).addTo(map);

        geoLayerRef.current = geoLayer;
        setGeoLoaded(true);
      })
      .catch((err) => {
        console.warn('Could not load Maasin barangay boundaries:', err);
      });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
      resizeObserver?.disconnect();
      isTearingDownMarkersRef.current = true;
      tileLayersRef.current = [];
      geoLayerRef.current = null;
      markersLayerRef.current = null;
      markersByIdRef.current = {};
      map.remove();
      mapRef.current = null;
      isTearingDownMarkersRef.current = false;
      setGeoLoaded(false);
    };
  }, [loadBarangaysGeoJson]);

  // Switch tile layers when mapTypeId changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    tileLayersRef.current.forEach((layer) => {
      try {
        map.removeLayer(layer);
      } catch {
        // ignore
      }
    });
    tileLayersRef.current = [];

    if (mapTypeId === 'roadmap') {
      const osm = L.tileLayer(
        'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        {
          maxZoom: 19,
          attribution: '&copy; OpenStreetMap contributors',
        }
      ).addTo(map);
      tileLayersRef.current = [osm];
      return;
    }

    let fellBackToOsm = false;
    let errorCount = 0;
    const imagery = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 19,
        attribution:
          'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics',
      }
    );

    imagery.on('tileerror', () => {
      errorCount += 1;
      if (errorCount >= 4 && !fellBackToOsm && mapRef.current) {
        fellBackToOsm = true;
        tileLayersRef.current.forEach((l) => {
          try {
            mapRef.current?.removeLayer(l);
          } catch {
            // ignore
          }
        });
        const osmFallback = L.tileLayer(
          'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
          {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap contributors',
          }
        ).addTo(mapRef.current);
        tileLayersRef.current = [osmFallback];
      }
    });

    imagery.addTo(map);

    if (mapTypeId === 'hybrid') {
      const labels = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 19,
          pane: 'tilePane',
          zIndex: 300,
        }
      ).addTo(map);
      tileLayersRef.current = [imagery, labels];
    } else {
      tileLayersRef.current = [imagery];
    }
  }, [mapTypeId]);

  // Toggle and restyle Barangay GeoJSON boundaries
  useEffect(() => {
    const map = mapRef.current;
    const geoLayer = geoLayerRef.current;
    if (!map || !geoLayer || !geoLoaded) return;

    if (!showBoundaries) {
      if (map.hasLayer(geoLayer)) {
        map.removeLayer(geoLayer);
      }
      return;
    }

    if (!map.hasLayer(geoLayer)) {
      geoLayer.addTo(map);
    }

    const isRoadmap = mapTypeId === 'roadmap';
    const normalize = callbacksRef.current.normalizeBarangayKey;
    const filterKey = highlightedBarangay ? normalize(highlightedBarangay) : '';
    const activeKey = activeBarangayName ? normalize(activeBarangayName) : '';

    geoLayer.setStyle((feature) => {
      const info = getFeatureProps(feature);
      const featureKey = normalize(info.name);
      const isHighlighted =
        (filterKey !== '' && featureKey === filterKey) ||
        (activeKey !== '' && featureKey === activeKey);

      if (isHighlighted) {
        return {
          color: '#facc15',
          weight: 3,
          opacity: 1,
          fillColor: '#facc15',
          fillOpacity: 0.2,
        };
      }

      return {
        color: isRoadmap ? '#0284c7' : '#38bdf8',
        weight: 1.75,
        opacity: isRoadmap ? 0.85 : 0.9,
        fillColor: isRoadmap ? '#0284c7' : '#38bdf8',
        fillOpacity: isRoadmap ? 0.08 : 0.06,
      };
    });
  }, [geoLoaded, showBoundaries, mapTypeId, highlightedBarangay, activeBarangayName]);

  // Render activity circle markers (without tearing down on popup state changes)
  useEffect(() => {
    const group = markersLayerRef.current;
    if (!group) return;

    isTearingDownMarkersRef.current = true;
    group.clearLayers();
    markersByIdRef.current = {};
    isTearingDownMarkersRef.current = false;

    activitiesRef.current.forEach((act) => {
      if (!Number.isFinite(act.latitude) || !Number.isFinite(act.longitude)) {
        return;
      }
      const markerColor = workerColorMap[act.workerId] || defaultColor;
      const isSelected = act.id === selectedActivityId;

      if (isSelected) {
        L.circleMarker([act.latitude, act.longitude], {
          radius: 13,
          color: '#ffffff',
          weight: 2,
          opacity: 0.9,
          fillOpacity: 0,
          interactive: false,
        }).addTo(group);
      }

      const marker = L.circleMarker([act.latitude, act.longitude], {
        radius: isSelected ? 9 : 7,
        color: '#ffffff',
        weight: 2.5,
        opacity: 1,
        fillColor: markerColor,
        fillOpacity: 0.95,
      }).addTo(group);

      marker.bindTooltip(
        `${act.workerName} · Brgy. ${act.barangay} (${act.activityDate})`,
        { direction: 'top', offset: [0, -6] }
      );

      marker.bindPopup(
        () =>
          buildPopupElement(act, markerColor, () =>
            callbacksRef.current.onInspectPhoto(act)
          ),
        { maxWidth: 260 }
      );

      marker.on('click', () => {
        callbacksRef.current.onSelectActivity(act);
      });

      marker.on('popupclose', () => {
        if (!isTearingDownMarkersRef.current) {
          callbacksRef.current.onCloseInfo();
        }
      });

      markersByIdRef.current[act.id] = marker;
    });
  }, [activitiesKey, workerColorMap, defaultColor, selectedActivityId]);

  // Open or close popup cleanly when openInfoId changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (openInfoId && markersByIdRef.current[openInfoId]) {
      markersByIdRef.current[openInfoId].openPopup();
    } else if (!openInfoId) {
      map.closePopup();
    }
  }, [openInfoId, activitiesKey, selectedActivityId]);

  // Synchronize camera / bounds
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const bounds = cityBoundsRef.current;
    const leafletCityBounds: L.LatLngBoundsExpression = [
      [bounds.south, bounds.west],
      [bounds.north, bounds.east],
    ];

    if (fitCityTrigger !== prevFitTriggerRef.current) {
      prevFitTriggerRef.current = fitCityTrigger;
      map.fitBounds(leafletCityBounds, { padding: [24, 24] });
      return;
    }

    const list = activitiesRef.current.filter(
      (a) => Number.isFinite(a.latitude) && Number.isFinite(a.longitude)
    );

    if (selectedActivityId) {
      const target = list.find((a) => a.id === selectedActivityId);
      if (target) {
        const currentZoom = map.getZoom();
        const nextZoom = currentZoom < 16 ? 16 : currentZoom;
        map.setView([target.latitude, target.longitude], nextZoom, {
          animate: true,
        });
        return;
      }
    }

    if (list.length === 0) {
      map.fitBounds(leafletCityBounds, { padding: [24, 24] });
      return;
    }

    if (list.length === 1) {
      map.setView([list[0].latitude, list[0].longitude], 15, {
        animate: true,
      });
      return;
    }

    const pts: L.LatLngExpression[] = list.map((act) => [
      act.latitude,
      act.longitude,
    ]);
    map.fitBounds(L.latLngBounds(pts), { padding: [48, 48], maxZoom: 17 });
  }, [activitiesKey, selectedActivityId, fitCityTrigger]);

  return <div ref={containerRef} className="w-full h-full min-h-[380px] sm:min-h-[460px] z-0" />;
};
