/// <reference types="google.maps" />
import { useEffect, useRef, useState } from "react";
import { importLibrary, setOptions } from "@googlemaps/js-api-loader";
import { MapPin } from "lucide-react";

export type MapCoordinates = {
  latitude: number;
  longitude: number;
};

let googleMapsPromise: Promise<google.maps.MapsLibrary> | null = null;

const businessLocation: MapCoordinates = {
  latitude: 7.316744899887704,
  longitude: 125.6889968161894,
};

function loadGoogleMaps(apiKey: string): Promise<google.maps.MapsLibrary> {
  if (!googleMapsPromise) {
    setOptions({ key: apiKey, v: "weekly" });
    googleMapsPromise = importLibrary("maps").catch((error: unknown) => {
      googleMapsPromise = null;
      throw error;
    });
  }
  return googleMapsPromise;
}

export function LocationPicker({
  value,
  onChange,
}: {
  value: MapCoordinates | null;
  onChange: (coordinates: MapCoordinates) => void;
}) {
  const mapElement = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const markerRef = useRef<google.maps.Marker | null>(null);
  const pinLocationRef = useRef<((coordinates: MapCoordinates) => void) | null>(null);
  const onChangeRef = useRef(onChange);
  const valueRef = useRef(value);
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY?.trim() ?? "";
  const [mapError, setMapError] = useState("");
  const [locationMessage, setLocationMessage] = useState("");
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  useEffect(() => {
    if (!mapElement.current) return;
    if (!apiKey) {
      setMapError("Google Maps is not configured. Add VITE_GOOGLE_MAPS_API_KEY to the app environment.");
      return;
    }

    let active = true;
    void loadGoogleMaps(apiKey)
      .then((mapsLibrary) => {
        if (!active || !mapElement.current) return;

        const map = new mapsLibrary.Map(mapElement.current, {
          center: { lat: businessLocation.latitude, lng: businessLocation.longitude },
          zoom: 16,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: true,
        });
        mapRef.current = map;
        map.addListener("click", (event: google.maps.MapMouseEvent) => {
          if (!event.latLng) return;
          onChangeRef.current({
            latitude: event.latLng.lat(),
            longitude: event.latLng.lng(),
          });
        });
        pinLocationRef.current = (coordinates) => {
          const position = { lat: coordinates.latitude, lng: coordinates.longitude };
          if (!markerRef.current) {
            const marker = new google.maps.Marker({
              map,
              position,
              draggable: true,
              title: "Selected delivery location",
            });
            marker.addListener("dragend", () => {
              const selected = marker.getPosition();
              if (!selected) return;
              onChangeRef.current({
                latitude: selected.lat(),
                longitude: selected.lng(),
              });
            });
            markerRef.current = marker;
            map.panTo(position);
            return;
          }
          markerRef.current.setPosition(position);
        };
        if (valueRef.current) pinLocationRef.current(valueRef.current);
        setMapError("");
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.error("Google Maps failed to load.", error);
        setMapError("Google Maps could not load. Check the API key, Maps JavaScript API access, billing, and network connection.");
      });

    return () => {
      active = false;
      if (markerRef.current) {
        google.maps.event.clearInstanceListeners(markerRef.current);
        markerRef.current.setMap(null);
      }
      if (mapRef.current) google.maps.event.clearInstanceListeners(mapRef.current);
      mapRef.current = null;
      markerRef.current = null;
      pinLocationRef.current = null;
    };
  }, [apiKey]);

  useEffect(() => {
    if (value) pinLocationRef.current?.(value);
  }, [value]);

  async function useCurrentLocation() {
    if (!window.isSecureContext) {
      setLocationMessage("Location access requires a secure HTTPS connection. Tap the map to place your pin.");
      return;
    }
    if (!navigator.geolocation) {
      setLocationMessage("Your browser does not support location access. Tap the map to place your pin.");
      return;
    }

    setLocating(true);
    setLocationMessage("");
    try {
      let position: GeolocationPosition;
      try {
        position = await getCurrentPosition({
          enableHighAccuracy: false,
          timeout: 15_000,
          maximumAge: 60_000,
        });
      } catch (cause) {
        if (isPermissionDenied(cause)) throw cause;
        setLocationMessage("Getting a more precise GPS fix...");
        position = await getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 30_000,
          maximumAge: 0,
        });
      }

      onChange({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      });
      setLocationMessage("Your current location is pinned. Drag the marker to adjust it.");
    } catch (cause) {
      setLocationMessage(locationErrorMessage(cause));
    } finally {
      setLocating(false);
    }
  }

  return (
    <div className="location-picker">
      <div className="location-picker-heading">
        <div>
          <b>Pin your delivery location</b>
          <p>Tap the map to place the pin, or drag it to the exact spot.</p>
        </div>
        <button type="button" className="button button-outline location-button" onClick={() => void useCurrentLocation()} disabled={locating}>
          <MapPin size={14} aria-hidden="true" /> {locating ? "Finding you…" : "Use my location"}
        </button>
      </div>
      <div className="delivery-location-map">
        <div
          ref={mapElement}
          className="google-delivery-map"
          role="application"
          aria-label="Google Map to select your delivery location"
        />
        {mapError && <p className="map-api-error" role="alert">{mapError}</p>}
      </div>
      {value && (
        <p className="location-coordinates">
          Pin selected · {value.latitude.toFixed(6)}, {value.longitude.toFixed(6)}
        </p>
      )}
      {locationMessage && <p className="location-message" role="status">{locationMessage}</p>}
    </div>
  );
}

function getCurrentPosition(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

function isPermissionDenied(cause: unknown): cause is GeolocationPositionError {
  return typeof cause === "object"
    && cause !== null
    && "code" in cause
    && cause.code === 1;
}

function locationErrorMessage(cause: unknown): string {
  if (isPermissionDenied(cause)) {
    return "Location access was blocked. Allow location for this site in your browser settings, then try again or tap the map.";
  }
  if (
    typeof cause === "object"
    && cause !== null
    && "code" in cause
    && cause.code === 3
  ) {
    return "Your browser couldn't get a location fix. Check that Location Services are on, then try again or tap the map.";
  }
  return "Your location is unavailable. Check that Location Services are on, then try again or tap the map.";
}
