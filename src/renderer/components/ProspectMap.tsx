import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { Home } from 'lucide-react';
import 'maplibre-gl/dist/maplibre-gl.css';
import Supercluster from 'supercluster';
import type { Offer, ProspectStatus, ProspectWithSummary } from '../../shared/types';
import { formatDistanceEstimate } from '../../main/geo/distance';

export interface ProspectMapProps {
  prospects: ProspectWithSummary[];
  selectedProspectId: number | null;
  onSelectProspect: (id: number) => void;
  homeLat: number;
  homeLng: number;
  homeLabel: string;
  activeStatusFilter: ProspectStatus | 'all' | 'action_needed';
  onStatusFilterChange: (f: ProspectStatus | 'all' | 'action_needed') => void;
  activeNicheFilter: string;
  onNicheFilterChange: (n: string) => void;
  activeOfferFilter: number | 'all';
  onOfferFilterChange: (id: number | 'all') => void;
  offers: Offer[];
}

// Fond clair (CARTO light_all) ; le nom historique est conservé pour les imports.
export const DARK_MATTER_MAP_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    'carto-dark': {
      type: 'raster',
      // Servi par le processus principal, qui ajoute la clé (src/main/cartoProtocol.ts)
      tiles: ['carto://tiles/{z}/{x}/{y}'],
      tileSize: 256,
      maxzoom: 20,
      attribution: '© OpenStreetMap · © CARTO',
    },
  },
  layers: [
    {
      id: 'mailmap-bg',
      type: 'background',
      paint: {
        'background-color': '#f2f2f3',
      },
    },
    {
      id: 'carto-dark-tiles',
      type: 'raster',
      source: 'carto-dark',
      minzoom: 0,
      maxzoom: 22,
    },
  ],
};

export const STATUS_PIN_COLORS: Record<ProspectStatus, string> = {
  draft: 'var(--neutre)',
  scheduled: 'var(--violet)',
  sent: 'var(--bleu)',
  followed_up_1: 'var(--ciel)',
  followed_up_2: 'var(--ciel)',
  followup_due: 'var(--orange)',
  replied: 'var(--positif)',
  meeting: 'var(--or)',
  won: 'var(--or)',
  rejected: 'var(--negatif)',
  bounced: 'var(--neutre)',
  archived: 'var(--neutre)',
};

// Icône « house » de lucide, pour les marqueurs créés hors React.
export const HOME_ICON_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>'

const STATUS_LABELS: Record<ProspectStatus, string> = {
  draft: 'Brouillon',
  scheduled: 'Programmé',
  sent: 'Envoyé',
  followed_up_1: 'Relancé (1)',
  followed_up_2: 'Relancé (2)',
  followup_due: 'À relancer',
  replied: 'A répondu',
  meeting: 'RDV prévu',
  won: 'Client signé',
  rejected: 'Refus',
  bounced: 'Email invalide',
  archived: 'Archivé',
};

const CLUSTER_RING_STATUS_ORDER: ProspectStatus[] = [
  'replied',
  'followup_due',
  'won',
  'meeting',
  'scheduled',
  'sent',
  'followed_up_1',
  'followed_up_2',
  'draft',
  'rejected',
  'bounced',
  'archived',
];

interface PointFeatureProps {
  prospectId: number;
  status: ProspectStatus;
}

interface ClusterCountProps {
  [key: string]: number;
  draft: number;
  scheduled: number;
  sent: number;
  followup_due: number;
  followed_up_1: number;
  followed_up_2: number;
  replied: number;
  meeting: number;
  won: number;
  rejected: number;
  bounced: number;
  archived: number;
}

interface HoveredPinState {
  prospect: ProspectWithSummary;
  x: number;
  y: number;
}

const PROSPECT_MAP_CSS = `
.mailmap-map-root {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 360px;
  background: var(--surface-2);
  overflow: hidden;
  user-select: none;
  font-family: 'Inter Variable', 'Inter', system-ui, -apple-system, sans-serif;
}

.mailmap-map-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  background: var(--surface-2);
}

.mailmap-map-root .maplibregl-ctrl-group {
  background: var(--surface) !important;
  border: 1px solid var(--bordure) !important;
  border-radius: var(--rayon-petit) !important;
  box-shadow: none !important;
  overflow: hidden;
}

.mailmap-map-root .maplibregl-ctrl-group button {
  background-color: transparent !important;
  border-bottom: 1px solid var(--bordure) !important;
}

.mailmap-map-root .maplibregl-ctrl-group button:last-child {
  border-bottom: none !important;
}


.mailmap-map-root .maplibregl-ctrl-attrib {
  background: var(--surface) !important;
  color: var(--texte-2) !important;
  font-size: 10px !important;
  border-radius: 6px !important;
}

.mailmap-map-root .maplibregl-ctrl-attrib a {
  color: var(--texte-2) !important;
}

.mailmap-pin-wrapper {
  position: relative;
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.mailmap-pin-core {
  width: 12px;
  height: 12px;
  border-radius: 9999px;
  border: 2px solid var(--surface);
  box-shadow: 0 0 0 1px rgba(20, 22, 25, 0.25);
  transition: transform 0.16s ease;
  position: relative;
  z-index: 2;
}

.mailmap-pin-wrapper:hover .mailmap-pin-core {
  transform: scale(1.2);
}

.mailmap-pin-approx .mailmap-pin-core {
  outline: 1px dashed var(--neutre);
  outline-offset: 2px;
}

.map-pin-pulse::before {
  content: '';
  position: absolute;
  width: 20px;
  height: 20px;
  border-radius: 9999px;
  border: 1px solid var(--orange);
  pointer-events: none;
}

.map-pin-replied .mailmap-pin-core {
  width: 14px;
  height: 14px;
}


.map-pin-selected .mailmap-pin-core {
  transform: scale(1.3) !important;
  box-shadow: 0 0 0 2px var(--accent) !important;
}

.mailmap-cluster-btn {
  background: transparent;
  border: none;
  padding: 0;
  margin: 0;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
  filter: drop-shadow(0 1px 3px rgba(20, 22, 25, 0.18));
}

.mailmap-cluster-btn:hover {
  transform: scale(1.1);
}

.mailmap-home-marker {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 9999px;
  background: var(--surface);
  border: 1px solid var(--bordure-forte);
  box-shadow: 0 1px 3px rgba(20, 22, 25, 0.15);
  cursor: default;
  color: var(--texte);
}

.mailmap-home-tooltip {
  position: absolute;
  bottom: calc(100% + 7px);
  left: 50%;
  transform: translateX(-50%);
  white-space: nowrap;
  padding: 4px 9px;
  border-radius: 7px;
  background: var(--surface);
  border: 1px solid var(--bordure);
  color: var(--texte);
  font-size: 11px;
  font-weight: 500;
  box-shadow: var(--ombre);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s ease;
}

.mailmap-home-marker:hover .mailmap-home-tooltip {
  opacity: 1;
}
`;

export function checkWebGLSupport(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2') ||
      canvas.getContext('webgl') ||
      canvas.getContext('experimental-webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

function createEmptyClusterCounts(): ClusterCountProps {
  return {
    draft: 0,
    scheduled: 0,
    sent: 0,
    followup_due: 0,
    followed_up_1: 0,
    followed_up_2: 0,
    replied: 0,
    meeting: 0,
    won: 0,
    rejected: 0,
    bounced: 0,
    archived: 0,
  };
}

function formatProspectTimingLine(prospect: ProspectWithSummary): string {
  if (prospect.next_scheduled_for) {
    const date = new Date(prospect.next_scheduled_for);
    if (!Number.isNaN(date.getTime())) {
      const formatted = new Intl.DateTimeFormat('fr-FR', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }).format(date);
      return `Programmé : ${formatted}`;
    }
  }

  if (prospect.status === 'replied' && prospect.replied_at) {
    const days = Math.max(
      0,
      Math.floor((Date.now() - new Date(prospect.replied_at).getTime()) / 86_400_000)
    );
    return days === 0 ? "Réponse reçue aujourd'hui" : `A répondu il y a ${days} j`;
  }

  if (prospect.last_contacted_at) {
    const days = Math.max(
      0,
      Math.floor((Date.now() - new Date(prospect.last_contacted_at).getTime()) / 86_400_000)
    );
    return days === 0 ? "Envoyé aujourd'hui" : `Envoyé il y a ${days} j`;
  }

  return 'Aucun envoi effectué';
}

function buildClusterSvgMarkup(
  pointCount: number,
  counts: ClusterCountProps
): { html: string; size: number } {
  const size = pointCount >= 30 ? 54 : pointCount >= 10 ? 48 : 42;
  const center = size / 2;
  const radius = center - 4;
  const circumference = 2 * Math.PI * radius;

  let total = 0;
  for (const st of CLUSTER_RING_STATUS_ORDER) {
    total += counts[st] ?? 0;
  }
  const safeTotal = total > 0 ? total : pointCount || 1;

  let dashOffset = 0;
  const segmentsSvg: string[] = [];

  for (const st of CLUSTER_RING_STATUS_ORDER) {
    const count = counts[st] ?? 0;
    if (count <= 0) continue;
    const segmentLength = (count / safeTotal) * circumference;
    const color = STATUS_PIN_COLORS[st];
    segmentsSvg.push(
      `<circle cx="${center}" cy="${center}" r="${radius}" fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="${segmentLength.toFixed(2)} ${circumference.toFixed(2)}" stroke-dashoffset="${(-dashOffset).toFixed(2)}" />`
    );
    dashOffset += segmentLength;
  }

  const html = `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="overflow: visible;">
      <circle cx="${center}" cy="${center}" r="${radius - 1.8}" fill="var(--surface)" />
      <g transform="rotate(-90 ${center} ${center})">
        ${segmentsSvg.join('')}
      </g>
      <text
        x="${center}"
        y="${center}"
        text-anchor="middle"
        dominant-baseline="central"
        fill="var(--texte)"
        font-size="${pointCount >= 100 ? 11 : 12.5}"
        font-weight="600"
        font-family="Inter, system-ui, sans-serif"
      >${pointCount}</text>
    </svg>
  `;

  return { html, size };
}

const QUICK_STATUS_FILTERS: Array<{
  value: ProspectStatus | 'all' | 'action_needed';
  label: string;
}> = [
  { value: 'all', label: 'Tous' },
  { value: 'action_needed', label: 'À traiter' },
  { value: 'replied', label: 'Réponses' },
  { value: 'followup_due', label: 'À relancer' },
  { value: 'scheduled', label: 'Programmés' },
];

export const ProspectMap: React.FC<ProspectMapProps> = ({
  prospects,
  selectedProspectId,
  onSelectProspect,
  homeLat,
  homeLng,
  homeLabel,
  activeStatusFilter,
  onStatusFilterChange,
  activeNicheFilter,
  onNicheFilterChange,
  activeOfferFilter,
  onOfferFilterChange,
  offers,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapDivRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const homeMarkerRef = useRef<maplibregl.Marker | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const onSelectProspectRef = useRef(onSelectProspect);
  onSelectProspectRef.current = onSelectProspect;

  // Mémorise la convention vide ('all' ou '') utilisée par le parent pour le filtre Niche
  const allNicheSentinelRef = useRef<string>(activeNicheFilter === '' ? '' : 'all');

  const [webglSupported, setWebglSupported] = useState<boolean>(() => checkWebGLSupport());
  const [mapReady, setMapReady] = useState<boolean>(false);
  const [cartoKeyMissing, setCartoKeyMissing] = useState<boolean>(false);

  useEffect(() => {
    window.mailmap?.carto.getStatus().then(
      (status) => setCartoKeyMissing(!status.hasApiKey),
      () => {}
    );
  }, []);
  const [hoveredPin, setHoveredPin] = useState<HoveredPinState | null>(null);
  const lastFlownKeyRef = useRef<string | null>(null);

  const availableNiches = useMemo(() => {
    const set = new Set<string>();
    for (const p of prospects) {
      const cleaned = p.niche?.trim();
      if (cleaned) set.add(cleaned);
    }
    if (activeNicheFilter && activeNicheFilter !== 'all') {
      set.add(activeNicheFilter);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [prospects, activeNicheFilter]);

  const filteredProspects = useMemo(() => {
    return prospects.filter((p) => {
      if (activeStatusFilter === 'action_needed') {
        if (
          p.status !== 'replied' &&
          p.status !== 'followup_due' &&
          p.status !== 'meeting'
        ) {
          return false;
        }
      } else if (activeStatusFilter !== 'all') {
        if (p.status !== activeStatusFilter) {
          return false;
        }
      }

      if (activeNicheFilter && activeNicheFilter !== 'all') {
        if ((p.niche?.trim() ?? '') !== activeNicheFilter) {
          return false;
        }
      }

      if (activeOfferFilter !== 'all') {
        if (p.offer_id !== activeOfferFilter) {
          return false;
        }
      }

      return true;
    });
  }, [prospects, activeStatusFilter, activeNicheFilter, activeOfferFilter]);

  const geolocatedProspects = useMemo(() => {
    return filteredProspects.filter(
      (p): p is ProspectWithSummary & { latitude: number; longitude: number } =>
        p.latitude !== null &&
        p.longitude !== null &&
        Number.isFinite(p.latitude) &&
        Number.isFinite(p.longitude)
    );
  }, [filteredProspects]);

  const unlocatedCount = filteredProspects.length - geolocatedProspects.length;

  const prospectById = useMemo(() => {
    const map = new Map<number, ProspectWithSummary>();
    for (const p of geolocatedProspects) {
      map.set(p.id, p);
    }
    return map;
  }, [geolocatedProspects]);

  const clusterIndex = useMemo(() => {
    const index = new Supercluster<PointFeatureProps, ClusterCountProps>({
      radius: 48,
      maxZoom: 15,
      map: (props) => {
        const counts = createEmptyClusterCounts();
        counts[props.status] = 1;
        return counts;
      },
      reduce: (accumulated, props) => {
        for (const st of CLUSTER_RING_STATUS_ORDER) {
          accumulated[st] += props[st];
        }
      },
    });

    const features: Array<Supercluster.PointFeature<PointFeatureProps>> =
      geolocatedProspects.map((p) => ({
        type: 'Feature',
        properties: {
          prospectId: p.id,
          status: p.status,
        },
        geometry: {
          type: 'Point',
          coordinates: [p.longitude, p.latitude],
        },
      }));

    index.load(features);
    return index;
  }, [geolocatedProspects]);

  const clearMarkers = useCallback(() => {
    for (const m of markersRef.current) {
      m.remove();
    }
    markersRef.current = [];
  }, []);

  const syncMarkers = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    clearMarkers();

    const bounds = map.getBounds();
    const bbox: [number, number, number, number] = [
      Math.max(-180, bounds.getWest() - 0.05),
      Math.max(-85, bounds.getSouth() - 0.05),
      Math.min(180, bounds.getEast() + 0.05),
      Math.min(85, bounds.getNorth() + 0.05),
    ];
    const zoom = Math.max(0, Math.floor(map.getZoom()));
    const clusters = clusterIndex.getClusters(bbox, zoom);

    for (const feature of clusters) {
      const [lng, lat] = feature.geometry.coordinates;
      const props = feature.properties;

      if ('cluster' in props && props.cluster) {
        const clusterId = props.cluster_id;
        const pointCount = props.point_count;
        const { html, size } = buildClusterSvgMarkup(pointCount, props);

        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'mailmap-cluster-btn';
        el.style.width = `${size}px`;
        el.style.height = `${size}px`;
        el.style.zIndex = '15';
        el.setAttribute('aria-label', `Regroupement de ${pointCount} prospects`);
        el.innerHTML = html;

        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          setHoveredPin(null);
          let expansionZoom = Math.min(map.getZoom() + 2.5, 16);
          try {
            expansionZoom = Math.min(clusterIndex.getClusterExpansionZoom(clusterId), 17);
          } catch {
            // Fallback zoom incrémental
          }
          map.flyTo({
            center: [lng, lat],
            zoom: expansionZoom,
            duration: 650,
          });
        });

        const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([lng, lat])
          .addTo(map);
        markersRef.current.push(marker);
      } else {
        const pointProps = props as PointFeatureProps;
        const prospect = prospectById.get(pointProps.prospectId);
        if (!prospect) continue;

        const isSelected = prospect.id === selectedProspectId;
        const color = STATUS_PIN_COLORS[prospect.status] ?? 'var(--neutre)';

        const wrapper = document.createElement('div');
        const classes = ['mailmap-pin-wrapper'];
        if (prospect.status === 'followup_due') classes.push('map-pin-pulse');
        if (prospect.status === 'replied') classes.push('map-pin-replied');
        if (prospect.geocode_precision === 'city_center') classes.push('mailmap-pin-approx');
        if (isSelected) classes.push('map-pin-selected');
        wrapper.className = classes.join(' ');
        wrapper.style.zIndex = isSelected
          ? '40'
          : prospect.status === 'replied'
            ? '30'
            : prospect.status === 'followup_due'
              ? '25'
              : '18';

        const core = document.createElement('div');
        core.className = 'mailmap-pin-core';
        core.style.backgroundColor = color;
        wrapper.appendChild(core);

        wrapper.addEventListener('mouseenter', () => {
          const currentMap = mapRef.current;
          if (!currentMap) return;
          const projected = currentMap.project([lng, lat]);
          setHoveredPin({
            prospect,
            x: projected.x,
            y: projected.y,
          });
        });

        wrapper.addEventListener('mouseleave', () => {
          setHoveredPin((prev) => (prev?.prospect.id === prospect.id ? null : prev));
        });

        wrapper.addEventListener('click', (ev) => {
          ev.stopPropagation();
          onSelectProspectRef.current(prospect.id);
        });

        const marker = new maplibregl.Marker({ element: wrapper, anchor: 'center' })
          .setLngLat([lng, lat])
          .addTo(map);
        markersRef.current.push(marker);
      }
    }
  }, [clearMarkers, clusterIndex, prospectById, selectedProspectId]);

  // Initialisation de la carte MapLibre + ResizeObserver
  useEffect(() => {
    if (!webglSupported || !mapDivRef.current) return;

    let map: maplibregl.Map | null = null;
    try {
      map = new maplibregl.Map({
        container: mapDivRef.current,
        style: DARK_MATTER_MAP_STYLE,
        center: [homeLng, homeLat],
        zoom: 12.5,
        attributionControl: false,
      });
    } catch {
      setWebglSupported(false);
      return;
    }

    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');

    const handleLoad = () => {
      setMapReady(true);
    };

    const handleMoveStart = () => {
      setHoveredPin(null);
    };

    map.on('load', handleLoad);
    map.on('movestart', handleMoveStart);

    // Certaines implémentations raster locales déclenchent le rendu immédiatement
    setMapReady(true);

    const resizeTarget = containerRef.current;
    let observer: ResizeObserver | null = null;
    if (resizeTarget && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        mapRef.current?.resize();
      });
      observer.observe(resizeTarget);
    }

    return () => {
      observer?.disconnect();
      clearMarkers();
      homeMarkerRef.current?.remove();
      homeMarkerRef.current = null;
      mapRef.current = null;
      setMapReady(false);
      map?.remove();
    };
    // Initialisation unique par montage ; homeLat/homeLng sont synchronisés dans un effet dédié
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglSupported, clearMarkers]);

  // Synchronisation du repère domicile
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !Number.isFinite(homeLat) || !Number.isFinite(homeLng)) return;

    homeMarkerRef.current?.remove();

    const homeEl = document.createElement('div');
    homeEl.className = 'mailmap-home-marker';
    homeEl.style.zIndex = '12';
    homeEl.innerHTML = HOME_ICON_SVG;

    const tooltip = document.createElement('div');
    tooltip.className = 'mailmap-home-tooltip';
    tooltip.textContent = homeLabel || 'Domicile';
    homeEl.appendChild(tooltip);

    const marker = new maplibregl.Marker({ element: homeEl, anchor: 'center' })
      .setLngLat([homeLng, homeLat])
      .addTo(map);

    homeMarkerRef.current = marker;

    return () => {
      marker.remove();
      if (homeMarkerRef.current === marker) {
        homeMarkerRef.current = null;
      }
    };
  }, [mapReady, homeLat, homeLng, homeLabel]);

  // Synchronisation des clusters & pins sur mouvement / changement de données
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    syncMarkers();

    const onViewportChange = () => {
      syncMarkers();
    };

    map.on('moveend', onViewportChange);
    map.on('zoomend', onViewportChange);
    map.on('resize', onViewportChange);

    return () => {
      map.off('moveend', onViewportChange);
      map.off('zoomend', onViewportChange);
      map.off('resize', onViewportChange);
    };
  }, [mapReady, syncMarkers]);

  // Zoom fluide vers le prospect sélectionné
  useEffect(() => {
    if (selectedProspectId === null) {
      lastFlownKeyRef.current = null;
      return;
    }

    const target = prospects.find((p) => p.id === selectedProspectId);
    if (
      !target ||
      target.latitude === null ||
      target.longitude === null ||
      !Number.isFinite(target.latitude) ||
      !Number.isFinite(target.longitude)
    ) {
      return;
    }

    const flyKey = `${target.id}:${target.latitude}:${target.longitude}`;
    if (lastFlownKeyRef.current === flyKey) return;
    lastFlownKeyRef.current = flyKey;

    const map = mapRef.current;
    if (!map) return;

    map.flyTo({
      center: [target.longitude, target.latitude],
      zoom: Math.max(map.getZoom(), 14),
      duration: 750,
    });
  }, [selectedProspectId, prospects]);

  const handleRecenterHome = useCallback(() => {
    setHoveredPin(null);
    const map = mapRef.current;
    if (!map) return;
    map.flyTo({
      center: [homeLng, homeLat],
      zoom: 12.5,
      duration: 650,
    });
  }, [homeLat, homeLng]);

  const handleNicheSelectChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const val = e.target.value;
      if (val === '__ALL__') {
        onNicheFilterChange(allNicheSentinelRef.current);
      } else {
        onNicheFilterChange(val);
      }
    },
    [onNicheFilterChange]
  );

  const handleOfferSelectChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const val = e.target.value;
      if (val === 'all') {
        onOfferFilterChange('all');
      } else {
        const parsed = Number.parseInt(val, 10);
        onOfferFilterChange(Number.isFinite(parsed) ? parsed : 'all');
      }
    },
    [onOfferFilterChange]
  );

  // Calcul du positionnement anti-débordement de l'info-bulle flottante
  const tooltipPosition = useMemo(() => {
    if (!hoveredPin) return null;
    const width = containerRef.current?.clientWidth ?? 640;
    const clampedLeft = Math.min(Math.max(hoveredPin.x, 145), Math.max(145, width - 145));
    const showBelow = hoveredPin.y < 140;
    return {
      left: clampedLeft,
      top: showBelow ? hoveredPin.y + 18 : hoveredPin.y - 16,
      showBelow,
    };
  }, [hoveredPin]);

  // Coordonnées relatives pour le repli visuel sans WebGL
  const fallbackProjection = useMemo(() => {
    if (webglSupported) return [];
    const lats = [homeLat, ...geolocatedProspects.map((p) => p.latitude)];
    const lngs = [homeLng, ...geolocatedProspects.map((p) => p.longitude)];
    const minLat = Math.min(...lats) - 0.012;
    const maxLat = Math.max(...lats) + 0.012;
    const minLng = Math.min(...lngs) - 0.018;
    const maxLng = Math.max(...lngs) + 0.018;
    const latSpan = Math.max(0.01, maxLat - minLat);
    const lngSpan = Math.max(0.01, maxLng - minLng);

    return geolocatedProspects.map((p) => ({
      prospect: p,
      xPct: 12 + ((p.longitude - minLng) / lngSpan) * 76,
      yPct: 84 - ((p.latitude - minLat) / latSpan) * 64,
      homeXPct: 12 + ((homeLng - minLng) / lngSpan) * 76,
      homeYPct: 84 - ((homeLat - minLat) / latSpan) * 64,
    }));
  }, [webglSupported, geolocatedProspects, homeLat, homeLng]);

  const selectNormalizedNiche =
    !activeNicheFilter || activeNicheFilter === 'all' ? '__ALL__' : activeNicheFilter;

  return (
    <div ref={containerRef} className="mailmap-map-root">
      <style>{PROSPECT_MAP_CSS}</style>

      {webglSupported ? (
        <div ref={mapDivRef} className="mailmap-map-canvas" />
      ) : (
        <div
          className="mailmap-map-canvas"
        >
          {/* Grille radar élégante de repli si WebGL est indisponible */}
          <svg
            width="100%"
            height="100%"
            style={{ position: 'absolute', inset: 0, opacity: 0.25, pointerEvents: 'none' }}
          >
            <defs>
              <pattern id="mailmap-fallback-grid" width="44" height="44" patternUnits="userSpaceOnUse">
                <path d="M 44 0 L 0 0 0 44" fill="none" stroke="var(--bordure)" strokeWidth="1" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#mailmap-fallback-grid)" />
          </svg>

          <div
            title={homeLabel}
            style={{
              position: 'absolute',
              left: `${fallbackProjection[0]?.homeXPct ?? 50}%`,
              top: `${fallbackProjection[0]?.homeYPct ?? 52}%`,
              transform: 'translate(-50%, -50%)',
              zIndex: 8,
            }}
            className="mailmap-home-marker"
          >
            <Home size={14} strokeWidth={1.75} />
            <div className="mailmap-home-tooltip">{homeLabel}</div>
          </div>

          {fallbackProjection.map(({ prospect, xPct, yPct }) => {
            const isSelected = prospect.id === selectedProspectId;
            const color = STATUS_PIN_COLORS[prospect.status] ?? 'var(--neutre)';
            const classes = ['mailmap-pin-wrapper'];
            if (prospect.status === 'followup_due') classes.push('map-pin-pulse');
            if (prospect.status === 'replied') classes.push('map-pin-replied');
            if (isSelected) classes.push('map-pin-selected');

            return (
              <div
                key={prospect.id}
                className={classes.join(' ')}
                style={{
                  position: 'absolute',
                  left: `${xPct}%`,
                  top: `${yPct}%`,
                  transform: 'translate(-50%, -50%)',
                  zIndex: isSelected ? 35 : 15,
                }}
                onMouseEnter={(e) => {
                  const rect = containerRef.current?.getBoundingClientRect();
                  if (!rect) return;
                  setHoveredPin({
                    prospect,
                    x: e.clientX - rect.left,
                    y: e.clientY - rect.top,
                  });
                }}
                onMouseLeave={() => setHoveredPin(null)}
                onClick={() => onSelectProspect(prospect.id)}
              >
                <div className="mailmap-pin-core" style={{ backgroundColor: color }} />
              </div>
            );
          })}

          <div
            style={{
              position: 'absolute',
              bottom: 12,
              right: 12,
              padding: '5px 10px',
              borderRadius: 8,
              background: 'var(--surface)',
              border: '1px solid var(--bordure)',
              color: 'var(--texte-2)',
              fontSize: 11,
            }}
          >
            Vue radar simplifiée (WebGL indisponible)
          </div>
        </div>
      )}

      {/* Barre flottante supérieure de filtres rapides */}
      <div
        style={{
          position: 'absolute',
          top: 12,
          left: 12,
          right: 12,
          zIndex: 25,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 5,
            padding: 4,
            borderRadius: 9999,
            background: 'var(--surface)',
            border: '1px solid var(--bordure)',
            pointerEvents: 'auto',
          }}
        >
          {QUICK_STATUS_FILTERS.map((item) => {
            const active = activeStatusFilter === item.value;
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => onStatusFilterChange(item.value)}
                style={{
                  border: '1px solid transparent',
                  background: active ? 'var(--accent)' : 'transparent',
                  color: active ? 'var(--sur-accent)' : 'var(--texte-2)',
                  fontSize: 12,
                  fontWeight: 500,
                  padding: '5px 11px',
                  borderRadius: 9999,
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                  whiteSpace: 'nowrap',
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 6,
            padding: '4px 6px',
            borderRadius: 12,
            background: 'var(--surface)',
            border: '1px solid var(--bordure)',
            pointerEvents: 'auto',
          }}
        >
          <select
            aria-label="Filtrer par niche"
            value={selectNormalizedNiche}
            onChange={handleNicheSelectChange}
            style={{
              background: 'var(--surface-2)',
              color: 'var(--texte)',
              border: '1px solid var(--bordure)',
              borderRadius: 8,
              padding: '4px 8px',
              fontSize: 11.5,
              maxWidth: 155,
              outline: 'none',
              cursor: 'pointer',
            }}
          >
            <option value="__ALL__">Toutes les niches</option>
            {availableNiches.map((niche) => (
              <option key={niche} value={niche}>
                {niche}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrer par offre"
            value={activeOfferFilter === 'all' ? 'all' : String(activeOfferFilter)}
            onChange={handleOfferSelectChange}
            style={{
              background: 'var(--surface-2)',
              color: 'var(--texte)',
              border: '1px solid var(--bordure)',
              borderRadius: 8,
              padding: '4px 8px',
              fontSize: 11.5,
              maxWidth: 165,
              outline: 'none',
              cursor: 'pointer',
            }}
          >
            <option value="all">Toutes les offres</option>
            {offers.map((offer) => (
              <option key={offer.id} value={String(offer.id)}>
                {offer.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleRecenterHome}
            title={`Recentrer sur ${homeLabel}`}
            style={{
              background: 'var(--surface-2)',
              color: 'var(--texte)',
              border: '1px solid var(--bordure)',
              borderRadius: 8,
              padding: '4px 9px',
              fontSize: 11.5,
              fontWeight: 500,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            Recentrer
          </button>
        </div>
      </div>

      {/* Mini info-bulle flottante au survol d'un pin */}
      {hoveredPin && tooltipPosition && (
        <div
          style={{
            position: 'absolute',
            left: tooltipPosition.left,
            top: tooltipPosition.top,
            transform: tooltipPosition.showBelow
              ? 'translate(-50%, 0)'
              : 'translate(-50%, -100%)',
            zIndex: 55,
            width: 276,
            padding: '10px 12px',
            borderRadius: 11,
            background: 'var(--surface)',
            border: '1px solid var(--bordure)',
            boxShadow: 'var(--ombre)',
            pointerEvents: 'none',
            color: 'var(--texte)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              marginBottom: 4,
            }}
          >
            <span
              style={{
                fontWeight: 600,
                fontSize: 13,
                color: 'var(--texte)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {hoveredPin.prospect.company_name}
            </span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 10.5,
                fontWeight: 600,
                padding: '2px 7px',
                borderRadius: 9999,
                background: 'var(--surface-2)',
                color: 'var(--texte)',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  background: STATUS_PIN_COLORS[hoveredPin.prospect.status],
                }}
              />
              {STATUS_LABELS[hoveredPin.prospect.status]}
            </span>
          </div>

          <div
            style={{
              fontSize: 11.5,
              color: 'var(--texte-2)',
              marginBottom: 6,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
            }}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {hoveredPin.prospect.niche || 'Secteur non classé'}
              {hoveredPin.prospect.city ? ` · ${hoveredPin.prospect.city}` : ''}
            </span>
            {hoveredPin.prospect.distance_km !== null && (
              <span style={{ color: 'var(--texte-2)', fontWeight: 500, flexShrink: 0 }}>
                {hoveredPin.prospect.distance_km.toFixed(1).replace('.', ',')} km
              </span>
            )}
          </div>

          <div
            style={{
              fontSize: 11.5,
              color: 'var(--texte)',
              padding: '5px 7px',
              borderRadius: 7,
              background: 'var(--surface-2)',
              border: '1px solid var(--bordure)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              marginBottom: 5,
            }}
          >
            {hoveredPin.prospect.last_subject
              ? hoveredPin.prospect.last_subject
              : 'Aucun mail'}
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              fontSize: 11,
              color: 'var(--texte-2)',
            }}
          >
            <span>{formatProspectTimingLine(hoveredPin.prospect)}</span>
            {hoveredPin.prospect.distance_km !== null && hoveredPin.prospect.distance_km < 5 && (
              <span style={{ color: 'var(--texte-2)', fontSize: 10.5 }}>
                {formatDistanceEstimate(hoveredPin.prospect.distance_km).split('·')[1]?.trim()}
              </span>
            )}
          </div>

          {hoveredPin.prospect.geocode_precision === 'city_center' && (
            <div
              style={{
                marginTop: 5,
                paddingTop: 4,
                borderTop: '1px dashed var(--bordure)',
                fontSize: 10.5,
                color: 'var(--orange)',
              }}
            >
              ≈ Position approximative (centre commune)
            </div>
          )}
        </div>
      )}

      {cartoKeyMissing && webglSupported && (
        <div
          role="status"
          style={{
            position: 'absolute',
            bottom: 52,
            left: 12,
            zIndex: 20,
            padding: '5px 10px',
            borderRadius: 8,
            background: 'rgba(11, 18, 32, 0.82)',
            border: '1px solid rgba(148, 163, 184, 0.16)',
            fontSize: 11,
            color: '#fbbf24',
            pointerEvents: 'none',
          }}
        >
          Clé CARTO manquante — Réglages
        </div>
      )}

      {/* Légende compacte discrète en bas à gauche */}
      <div
        style={{
          position: 'absolute',
          bottom: 12,
          left: 12,
          zIndex: 20,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '6px 10px',
          padding: '6px 11px',
          borderRadius: 10,
          background: 'var(--surface)',
          border: '1px solid var(--bordure)',
          fontSize: 11,
          color: 'var(--texte-2)',
          maxWidth: 'calc(100% - 76px)',
          pointerEvents: 'none',
        }}
      >
        <LegendItem color="var(--positif)" label="Répondu" />
        <LegendItem color="var(--orange)" label="À relancer" />
        <LegendItem color="var(--violet)" label="Programmé" />
        <LegendItem color="var(--bleu)" label="Envoyé" />
        <LegendItem color="var(--or)" label="Signé" />
        <LegendItem color="var(--neutre)" label="Brouillon" />
        <span style={{ color: 'var(--texte-2)' }}>·</span>
        <span style={{ color: 'var(--texte-2)', fontWeight: 500 }}>
          {geolocatedProspects.length} sur la carte
          {unlocatedCount > 0 ? ` (${unlocatedCount} sans GPS)` : ''}
        </span>
      </div>
    </div>
  );
};

const LegendItem: React.FC<{ color: string; label: string }> = ({ color, label }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' }}>
    <span
      style={{
        width: 8,
        height: 8,
        borderRadius: '50%',
        backgroundColor: color,
      }}
    />
    <span>{label}</span>
  </span>
);

export default ProspectMap;
