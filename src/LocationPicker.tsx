import { useEffect, useRef, useState } from "react";
import * as L from "leaflet";
import { MapPin } from "lucide-react";
import "leaflet/dist/leaflet.css";

export type MapCoordinates = {
  latitude: number;
  longitude: number;
};

const businessLocation: MapCoordinates = {
  latitude: 7.316744899887704,
  longitude: 125.6889968161894,
};

export function LocationPicker({
  value,
  onChange,
}: {
  value: MapCoordinates | null;
  onChange: (coordinates: MapCoordinates) => void;
}) {
  const mapElement = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onChangeRef = useRef(onChange);
  const [locationMessage, setLocationMessage] = useState("");
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!mapElement.current) return;

    const map = L.map(mapElement.current, {
      scrollWheelZoom: false,
      zoomControl: true,
    }).setView([businessLocation.latitude, businessLocation.longitude], 16);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    map.on("click", (event: L.LeafletMouseEvent) => {
      onChangeRef.current({
        latitude: event.latlng.lat,
        longitude: event.latlng.lng,
      });
    });
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !value) return;

    const point = L.latLng(value.latitude, value.longitude);
    if (markerRef.current) {
      markerRef.current.setLatLng(point);
      return;
    }

    const icon = L.divIcon({
      className: "delivery-map-marker",
      html: "<span></span>",
      iconSize: [28, 36],
      iconAnchor: [14, 34],
    });
    const marker = L.marker(point, { draggable: true, icon }).addTo(map);
    marker.on("dragend", () => {
      const selected = marker.getLatLng();
      onChangeRef.current({
        latitude: selected.lat,
        longitude: selected.lng,
      });
    });
    markerRef.current = marker;
    map.setView(point, Math.max(map.getZoom(), 16));
  }, [value]);

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      setLocationMessage("Your browser does not support location access. Tap the map to place your pin.");
      return;
    }

    setLocating(true);
    setLocationMessage("");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        onChange({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        setLocationMessage("Your current location is pinned. Drag the marker to adjust it.");
        setLocating(false);
      },
      (error) => {
        const message = error.code === error.PERMISSION_DENIED
          ? "Location permission was denied. Tap the map to place your pin."
          : error.code === error.TIMEOUT
            ? "We couldn't get your location in time. Tap the map to place your pin."
            : "Your location is unavailable. Tap the map to place your pin.";
        setLocationMessage(message);
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 },
    );
  }

  return (
    <div className="location-picker">
      <div className="location-picker-heading">
        <div>
          <b>Pin your delivery location</b>
          <p>Tap the map to place the pin, or drag it to the exact spot.</p>
        </div>
        <button type="button" className="button button-outline location-button" onClick={useCurrentLocation} disabled={locating}>
          <MapPin size={14} aria-hidden="true" /> {locating ? "Finding you…" : "Use my location"}
        </button>
      </div>
      <div
        ref={mapElement}
        className="delivery-location-map"
        role="application"
        aria-label="Interactive map to select your delivery location"
      />
      {value && (
        <p className="location-coordinates">
          Pin selected · {value.latitude.toFixed(6)}, {value.longitude.toFixed(6)}
        </p>
      )}
      {locationMessage && <p className="location-message" role="status">{locationMessage}</p>}
    </div>
  );
}
