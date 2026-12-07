import React, { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { calculateDistanceKm, formatDistanceEstimate } from '../../main/geo/distance';
import { checkWebGLSupport, DARK_MATTER_MAP_STYLE } from './ProspectMap';

export interface MiniMapProps {
  latitude: number | null;
  longitude: number | null;
  label?: string | null;
  homeLat: number;
  homeLng: number;
}

const ROUTE_SOURCE_ID = 'mailmap-minimap-route';
const ROUTE_LAYER_ID = 'mailmap-minimap-route-line';

export const MiniMap: React.FC<MiniMapProps> = ({
  latitude,
  longitude,
  label,
  homeLat,
  homeLng,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const mapDivRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const homeMarkerRef = useRef<maplibregl.Marker | null>(null);
  const targetMarkerRef = useRef<maplibregl.Marker | null>(null);

  const [webglSupported, setWebglSupported] = useState<boolean>(() => checkWebGLSupport());
  const [styleLoaded, setStyleLoaded] = useState<boolean>(false);

  const hasValidCoordinates =
    latitude !== null &&
    longitude !== null &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude);

  const distanceInfo = useMemo(() => {
    if (!hasValidCoordinates || latitude === null || longitude === null) {
      return null;
    }
    const km = calculateDistanceKm(homeLat, homeLng, latitude, longitude);
    return {
      km,
      formatted: formatDistanceEstimate(km),
    };
  }, [hasValidCoordinates, latitude, longitude, homeLat, homeLng]);

  // Initialisation de la mini-carte quand des coordonnées valides existent
  useEffect(() => {
    if (!hasValidCoordinates || !webglSupported || !mapDivRef.current) {
      return;
    }

    let map: maplibregl.Map | null = null;
    try {
      map = new maplibregl.Map({
        container: mapDivRef.current,
        style: DARK_MATTER_MAP_STYLE,
        center: [
          (homeLng + (longitude as number)) / 2,
          (homeLat + (latitude as number)) / 2,
        ],
        zoom: 12.2,
        attributionControl: false,
        interactive: true,
        dragRotate: false,
        pitchWithRotate: false,
      });
    } catch {
      setWebglSupported(false);
      return;
    }

    mapRef.current = map;

    const onLoad = () => {
      setStyleLoaded(true);
    };
    map.on('load', onLoad);

    let observer: ResizeObserver | null = null;
    if (wrapperRef.current && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        mapRef.current?.resize();
      });
      observer.observe(wrapperRef.current);
    }

    return () => {
      observer?.disconnect();
      homeMarkerRef.current?.remove();
      homeMarkerRef.current = null;
      targetMarkerRef.current?.remove();
      targetMarkerRef.current = null;
      mapRef.current = null;
      setStyleLoaded(false);
      map?.remove();
    };
    // Recréé uniquement lors de la transition vide <-> géocodé ou changement de support WebGL
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasValidCoordinates, webglSupported]);

  // Mise à jour des marqueurs, du tracé et du cadrage (fitBounds) entre domicile et prospect
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !hasValidCoordinates || latitude === null || longitude === null) {
      return;
    }

    homeMarkerRef.current?.remove();
    targetMarkerRef.current?.remove();

    const homeEl = document.createElement('div');
    homeEl.title = 'Domicile';
    homeEl.style.cssText = [
      'width: 24px',
      'height: 24px',
      'border-radius: 9999px',
      'background: rgba(14, 21, 36, 0.92)',
      'border: 1.5px solid rgba(148, 163, 184, 0.45)',
      'display: flex',
      'align-items: center',
      'justify-content: center',
      'font-size: 12px',
      'box-shadow: 0 3px 10px rgba(0, 0, 0, 0.55)',
    ].join(';');
    homeEl.textContent = '🏠';

    const targetEl = document.createElement('div');
    if (label) targetEl.title = label;
    targetEl.style.cssText = [
      'width: 16px',
      'height: 16px',
      'border-radius: 9999px',
      'background: #38bdf8',
      'border: 2.5px solid #ffffff',
      'box-shadow: 0 0 0 4px rgba(56, 189, 248, 0.3), 0 4px 12px rgba(0, 0, 0, 0.65)',
    ].join(';');

    homeMarkerRef.current = new maplibregl.Marker({ element: homeEl, anchor: 'center' })
      .setLngLat([homeLng, homeLat])
      .addTo(map);

    targetMarkerRef.current = new maplibregl.Marker({ element: targetEl, anchor: 'center' })
      .setLngLat([longitude, latitude])
      .addTo(map);

    const bounds = new maplibregl.LngLatBounds()
      .extend([homeLng, homeLat])
      .extend([longitude, latitude]);

    const sameSpot =
      Math.abs(homeLat - latitude) < 0.0004 && Math.abs(homeLng - longitude) < 0.0004;

    if (sameSpot) {
      map.flyTo({ center: [longitude, latitude], zoom: 14.5, duration: 450 });
    } else {
      map.fitBounds(bounds, {
        padding: { top: 38, bottom: 38, left: 42, right: 42 },
        maxZoom: 14.5,
        duration: 450,
      });
    }

    if (styleLoaded) {
      try {
        const routeGeoJson: GeoJSON.Feature<GeoJSON.LineString> = {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [
              [homeLng, homeLat],
              [longitude, latitude],
            ],
          },
        };

        const existingSource = map.getSource(ROUTE_SOURCE_ID) as
          | maplibregl.GeoJSONSource
          | undefined;

        if (existingSource) {
          existingSource.setData(routeGeoJson);
        } else {
          map.addSource(ROUTE_SOURCE_ID, {
            type: 'geojson',
            data: routeGeoJson,
          });
          map.addLayer({
            id: ROUTE_LAYER_ID,
            type: 'line',
            source: ROUTE_SOURCE_ID,
            paint: {
              'line-color': '#38bdf8',
              'line-width': 2,
              'line-dasharray': [2, 2],
              'line-opacity': 0.7,
            },
          });
        }
      } catch {
        // Ignore si le style est en cours de transition lors d'un démontage rapide
      }
    }
  }, [hasValidCoordinates, latitude, longitude, label, homeLat, homeLng, styleLoaded]);

  if (!hasValidCoordinates) {
    return (
      <div
        style={{
          height: 192,
          width: '100%',
          borderRadius: 12,
          background:
            'radial-gradient(circle at 50% 45%, rgba(30, 41, 59, 0.42) 0%, #070b14 82%)',
          border: '1px dashed rgba(148, 163, 184, 0.22)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          padding: 16,
          textAlign: 'center',
          color: '#64748b',
          fontSize: 12,
          boxSizing: 'border-box',
        }}
      >
        <span style={{ fontSize: 20, opacity: 0.8 }}>📍</span>
        <span style={{ color: '#94a3b8', fontWeight: 500 }}>
          Aucun emplacement géocodé pour le moment
        </span>
        <span style={{ fontSize: 11, color: '#64748b', maxWidth: 280 }}>
          Recherchez une entreprise via SIRENE ou saisissez une adresse pour afficher la distance depuis votre domicile.
        </span>
      </div>
    );
  }

  return (
    <div
      ref={wrapperRef}
      style={{
        position: 'relative',
        height: 196,
        width: '100%',
        borderRadius: 12,
        overflow: 'hidden',
        background: '#070b14',
        border: '1px solid rgba(148, 163, 184, 0.18)',
        boxSizing: 'border-box',
      }}
    >
      {webglSupported ? (
        <div ref={mapDivRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      ) : (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 18,
            background:
              'radial-gradient(circle at 50% 50%, rgba(14, 28, 54, 0.72) 0%, #070b14 80%)',
            color: '#cbd5e1',
            fontSize: 12,
          }}
        >
          <span>🏠 Domicile</span>
          <span style={{ color: '#38bdf8', letterSpacing: 2 }}>• • • ▸</span>
          <span style={{ color: '#f8fafc', fontWeight: 600 }}>📍 {label || 'Prospect'}</span>
        </div>
      )}

      {/* Bandeau discret avec nom & estimation trajet */}
      <div
        style={{
          position: 'absolute',
          left: 8,
          right: 8,
          bottom: 8,
          zIndex: 10,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '5px 10px',
          borderRadius: 8,
          background: 'rgba(11, 18, 32, 0.86)',
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)',
          border: '1px solid rgba(148, 163, 184, 0.18)',
          fontSize: 11,
          color: '#e2e8f0',
          pointerEvents: 'none',
        }}
      >
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontWeight: 500,
          }}
        >
          {label || 'Emplacement prospect'}
        </span>
        {distanceInfo && (
          <span style={{ color: '#38bdf8', fontWeight: 600, flexShrink: 0 }}>
            {distanceInfo.formatted}
          </span>
        )}
      </div>
    </div>
  );
};

export default MiniMap;
