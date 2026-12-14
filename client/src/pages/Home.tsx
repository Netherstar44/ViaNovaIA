import { apiBase } from "@/lib/queryClient";
import { lazy, Suspense, useState, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { useLocation } from "wouter";
import Navbar from "@/components/Navbar";
import CardItem from "@/components/CardItem";
import HomeSeoSection from "@/components/HomeSeoSection";
import TravelHero from "@/components/TravelHero";
import { matchesSearch, normalizeSearch, priceRangeFor } from "@/lib/discovery";
import type { LocationItem } from "@/data/mockData";
import { CatalogImage } from "@/components/CatalogImage";
import { catalogViewerSources } from "@shared/catalog-media";
import { isUsableCoordinatePair, parseCoordinate } from "@/lib/geo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { AnimatePresence } from "framer-motion";
import {
  Utensils,
  Bed,
  TentTree,
  Car,
  MapPin,
  Star,
  ArrowRight,
  Phone,
  Box,
  Eye,
  X,
  ArrowLeft,
  Search,
  SlidersHorizontal,
  Navigation2,
  Map as MapIcon,
  RotateCcw,
  AlertCircle
} from "lucide-react";

import TranslatedText from "@/components/TranslatedText";

import { Spinner } from "@/components/ui/spinner";
import type { SimulatedTaxi } from "@/components/TaxiOrderPanel";

// Los visores pesados (MapLibre, Three.js) y los paneles que solo aparecen tras
// una acción se cargan bajo demanda para no bloquear el primer render.
const MapView = lazy(() => import("@/components/MapView"));
const VRViewer = lazy(() => import("@/components/VRViewer"));
const TaxiOrderPanel = lazy(() => import("@/components/TaxiOrderPanel"));

function MapSkeleton() {
  return (
    <div className="h-full w-full min-h-[280px] animate-pulse rounded-3xl bg-muted/70" aria-label="Cargando mapa" />
  );
}

function InlineLoader() {
  return (
    <div className="flex items-center justify-center p-6" role="status" aria-label="Cargando">
      <Spinner className="h-7 w-7" />
    </div>
  );
}

function hasValidCoordinates(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

const Comments = lazy(() => import("@/components/Comments"));

export default function Home() {
  const { t, i18n } = useTranslation();
  const { user, loading } = useAuth();
  const [, setLocation] = useLocation();

  // View Mode: 'landing' (initial grid) or 'dashboard' (detail view)
  const [viewMode, setViewMode] = useState<'landing' | 'dashboard'>('landing');

  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [selectedItem, setSelectedItem] = useState<LocationItem | null>(null);
  const [vrMode, setVrMode] = useState<'product' | 'interior' | null>(null);
  const [serviceLocations, setServiceLocations] = useState<LocationItem[]>([]);
  const [servicesLoading, setServicesLoading] = useState(true);
  const [servicesError, setServicesError] = useState(false);
  const [servicesErrorMessage, setServicesErrorMessage] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [commentRatings, setCommentRatings] = useState<Record<string, number>>({});
  const [userLoc, setUserLoc] = useState<[number, number] | null>(null);

  // Taxi panel state
  const [showTaxiPanel, setShowTaxiPanel] = useState(false);
  const [routeCoords, setRouteCoords] = useState<[number, number][]>([]);
  const [nearbyTaxis, setNearbyTaxis] = useState<SimulatedTaxi[]>([]);
  const [routeInfo, setRouteInfo] = useState<{ distanceKm: number; durationMin: number } | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [distanceFilter, setDistanceFilter] = useState<string>('any');
  const [priceFilter, setPriceFilter] = useState<string>('any');
  const [displayLimit, setDisplayLimit] = useState(12);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [detailMap, setDetailMap] = useState(false);
  const [locationError, setLocationError] = useState(false);
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    setDisplayLimit(12);
  }, [selectedCategory, searchQuery, distanceFilter, priceFilter]);

  // La portada es pública: un visitante anónimo puede explorar servicios y
  // mapas. Solo las acciones protegidas (reservar, publicar, viajar) piden login.

  // New accounts without a chosen role go through the role picker. Keep this
  // navigation in an effect so React never performs side effects while rendering.
  useEffect(() => {
    if (!loading && user?.roleChangedAt === null && user.role === "traveler") {
      setLocation("/select-role");
    }
  }, [loading, setLocation, user?.role, user?.roleChangedAt]);

  // No pedir ubicación hasta que el visitante elija una función que la necesite.
  useEffect(() => {
    if (userLoc || (distanceFilter === "any" && !showTaxiPanel)) {
      setLocating(false);
      return;
    }
    let cancelled = false;
    setLocating(true);
    const unavailable = () => {
      if (cancelled) return;
      setLocationError(true);
      setLocating(false);
      setDistanceFilter("any");
    };
    if (!navigator.geolocation) unavailable();
    else navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (cancelled) return;
        setUserLoc([coords.latitude, coords.longitude]);
        setLocating(false);
      },
      unavailable,
      { timeout: 10000, maximumAge: 60000 }
    );
    return () => { cancelled = true; };
  }, [userLoc, distanceFilter, showTaxiPanel]);

  const handleNavigateToLocation = async () => {
    if (!selectedItem || !selectedItem.coordinates) return;

    const [destLat, destLng] = selectedItem.coordinates;

    // A missing/legacy coordinate must never reach MapLibre or OSRM.
    if (!hasValidCoordinates(destLat, destLng)) {
      const q = encodeURIComponent(selectedItem.name);
      window.open(`https://www.google.com/maps/search/?api=1&query=${q}`, '_blank');
      return;
    }

    // Get user location if not available
    let currentLoc = userLoc;
    if (!currentLoc) {
      try {
        const pos = await new Promise<GeolocationPosition>((res, rej) =>
          navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 10000 })
        );
        currentLoc = [pos.coords.latitude, pos.coords.longitude];
        setLocationError(false);
        setUserLoc(currentLoc);
      } catch (e) {
        // Fallback: open Google Maps directions without origin
        const q = encodeURIComponent(selectedItem.name);
        window.open(`https://www.google.com/maps/dir/?api=1&destination=${destLat},${destLng}&destination_place_id=${q}`, '_blank');
        return;
      }
    }

    try {
      const start = currentLoc;
      const end = selectedItem.coordinates;
      // Note: OSRM uses longitude, latitude order
      const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${start[1]},${start[0]};${end[1]},${end[0]}?overview=full&geometries=geojson`);
      const data = await res.json();

      if (data.routes && data.routes[0]) {
        const route = data.routes[0];
        // OSRM returns lng, lat - route state stores lat, lng
        const coords = route.geometry.coordinates.map((c: any) => [c[1], c[0]]);
        setRouteCoords(coords);
        setRouteInfo({
          distanceKm: route.distance / 1000,
          durationMin: Math.round(route.duration / 60)
        });

        // TTS Instruction
        if ('speechSynthesis' in window) {
          const langMap: Record<string, string> = { es: 'es-CO', en: 'en-US', fr: 'fr-FR', pt: 'pt-BR', zh: 'zh-CN' };
          const msg = new SpeechSynthesisUtterance();
          msg.text = t('home.nav_tts', 'Calculando ruta a {{name}}. La distancia es de {{dist}} kilómetros. Tiempo estimado: {{time}} minutos.', {
            name: selectedItem.name,
            dist: (route.distance / 1000).toFixed(1),
            time: Math.round(route.duration / 60)
          });
          msg.lang = langMap[i18n.language] || 'es-CO';
          msg.rate = 1.0;
          window.speechSynthesis.speak(msg);
        }
      } else {
        // OSRM couldn't calculate route — open Google Maps as fallback
        window.open(`https://www.google.com/maps/dir/?api=1&origin=${start[0]},${start[1]}&destination=${end[0]},${end[1]}`, '_blank');
      }
    } catch (e) {

      // On any error, open Google Maps as fallback
      const start = currentLoc!;
      window.open(`https://www.google.com/maps/dir/?api=1&origin=${start[0]},${start[1]}&destination=${destLat},${destLng}`, '_blank');
    }
  };

  useEffect(() => {
    // cargar servicios por categoría y mapear a LocationItem
    const cats = ['hotel', 'restaurant', 'recreation', 'transport'] as const;
    const controller = new AbortController();
    const fetchAll = async () => {
      setServicesLoading(true);
      setServicesError(false);
      setServicesErrorMessage(null);

      const results = await Promise.allSettled(cats.map(async c => {
          const res = await fetch(`${apiBase}/api/services?category=${c}`, { signal: controller.signal });
          if (!res.ok) throw new Error(`Error ${res.status} al cargar ${c}`);
          const data = await res.json();
          if (!Array.isArray(data?.services)) throw new Error("Catálogo incompleto");
          const acc: LocationItem[] = [];
          for (const s of data.services) {
            const lat = parseCoordinate(s.locationLat);
            const lng = parseCoordinate(s.locationLng);
            if (lat === null || lng === null || !isUsableCoordinatePair([lat, lng])) continue;
            acc.push({
              id: s.id,
              name: s.name,
              category: c,
              description: s.description || '',
              image: s.imageUrl || '',
              coordinates: [lat, lng],
              rating: Number(s.rating) || 0,
              priceRange: priceRangeFor(s.price),
              ...catalogViewerSources(s.media),
              contact: undefined,
              parentHotelId: s.parentHotelId || undefined,
              responsibleVerified: s.responsibleVerified === true,
            });
          }
          return acc;
      }));
      if (controller.signal.aborted) return;
      setServiceLocations(results.flatMap(result => result.status === "fulfilled" ? result.value : []));
      const rejectedCount = results.filter(r => r.status === 'rejected').length;
      if (rejectedCount === cats.length) {
        setServicesError(true);
        setServicesErrorMessage("No se pudo conectar con el catálogo de lugares y experiencias.");
      } else if (rejectedCount > 0) {
        setServicesError(true);
        setServicesErrorMessage("Algunos servicios no pudieron cargarse por problemas de conexión.");
      } else {
        setServicesError(false);
        setServicesErrorMessage(null);
      }
      setServicesLoading(false);
    };
    fetchAll();
    return () => controller.abort();
  }, [reloadKey]);

  const allLocations = serviceLocations;

  function haversineKm(a: [number, number], b: [number, number]) {
    const toRad = (x: number) => (x * Math.PI) / 180;
    const R = 6371; // km
    const dLat = toRad(b[0] - a[0]);
    const dLng = toRad(b[1] - a[1]);
    const lat1 = toRad(a[0]);
    const lat2 = toRad(b[0]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  const filteredAll = useMemo(() => {
    const query = normalizeSearch(searchQuery);
    return allLocations.filter((l) => {
      if (!matchesSearch(query, l.name, l.description)) return false;

      // Categoría
      if (selectedCategory !== 'all' && l.category !== selectedCategory) {
        return false;
      }
      // distancia
      if (distanceFilter !== 'any' && userLoc) {
        if (!hasValidCoordinates(l.coordinates[0], l.coordinates[1])) return false;
        const d = haversineKm(userLoc, l.coordinates);
        if (d > parseInt(distanceFilter)) return false;
      }
      // precio
      if (priceFilter !== 'any') {
        if (!l.priceRange) return false;
        if (l.priceRange !== priceFilter) return false;
      }

      return true;
    });
  }, [allLocations, userLoc, distanceFilter, priceFilter, selectedCategory, searchQuery]);

  const mapLocations = filteredAll;

  const displayedLocations = useMemo(
    () => filteredAll.slice(0, displayLimit),
    [filteredAll, displayLimit],
  );

  useEffect(() => {
    const ids = displayedLocations.map((location) => location.id).filter(Boolean);
    if (ids.length === 0) {
      setCommentRatings({});
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`${apiBase}/api/comments/ratings?locationIds=${encodeURIComponent(ids.join(","))}`, {
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (controller.signal.aborted || !data?.ratings) return;
          const next: Record<string, number> = {};
          for (const [id, value] of Object.entries<any>(data.ratings)) {
            if (typeof value?.average === "number") next[id] = value.average;
          }
          setCommentRatings(prev => ({ ...prev, ...next }));
        })
        .catch(() => {});
    }, 250);

    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [displayedLocations]);

  const hasFilters = Boolean(searchQuery.trim() || selectedCategory !== "all" || distanceFilter !== "any" || priceFilter !== "any");
  const resetFilters = () => {
    setSearchQuery("");
    setSelectedCategory("all");
    setDistanceFilter("any");
    setPriceFilter("any");
    setLocationError(false);
  };
  const goToResults = () => {
    const results = document.getElementById("explorar");
    results?.focus({ preventScroll: true });
    results?.scrollIntoView();
  };

  const handleItemClick = (item: LocationItem) => {
    setSelectedItem(item);
    setViewMode('dashboard');
    setShowTaxiPanel(false);
    setRouteCoords([]);
    setRouteInfo(null);
    setNearbyTaxis([]);
    setLocationError(false);
    setDetailMap(false);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  // Android links identify a catalog record, never an arbitrary media URL.
  const [requestedPlace, setRequestedPlace] = useState(() => new URLSearchParams(window.location.search).get("lugar"));
  useEffect(() => {
    if (!requestedPlace || servicesLoading) return;
    const item = serviceLocations.find(entry => String(entry.id) === requestedPlace);
    if (!item) return;
    const viewer = new URLSearchParams(window.location.search).get("visor");
    setRequestedPlace(null);
    handleItemClick(item);
    if (viewer === "3d" && item.modelUrl) setVrMode("product");
    if (viewer === "360" && item.panoramaUrl) setVrMode("interior");
  }, [requestedPlace, servicesLoading, serviceLocations]);

  const handleBackToLanding = () => {
    if (new URLSearchParams(window.location.search).has("lugar")) setLocation("/", { replace: true });
    setViewMode('landing');
    setSelectedItem(null);
    setShowTaxiPanel(false);
    setRouteCoords([]);
    setNearbyTaxis([]);
    setRouteInfo(null);
    setLocationError(false);
    requestAnimationFrame(goToResults);
  };

  const rating = selectedItem && (commentRatings[selectedItem.id] ?? selectedItem.rating);
  const related = selectedItem ? allLocations.filter(l => l.category === selectedItem.category && l.id !== selectedItem.id).slice(0, 4) : [];

  return (
    <div className="min-h-screen bg-background pb-20 flex flex-col font-sans text-foreground">
      <a href="#explorar" hidden={viewMode !== "landing"} className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-card focus:p-3">Saltar a resultados</a>
      <Navbar />

      {viewMode === "landing" ? (
        <>
          {requestedPlace && !servicesLoading && !servicesError && <p role="status" className="container mx-auto px-4 py-4">Este lugar ya no aparece en el catálogo.</p>}
          <TravelHero value={searchQuery} onChange={setSearchQuery} onSearch={goToResults} />
          <main id="explorar" tabIndex={-1} className="mx-auto w-full max-w-7xl px-4 py-8 outline-none sm:px-6 sm:py-10 lg:px-8">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h2 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">
                {searchQuery.trim() ? "Resultados de búsqueda" : "Lugares para descubrir"}
              </h2>
              <div className="flex items-center gap-2">
                <button type="button" className="discovery-action" onClick={() => setFiltersOpen(!filtersOpen)}
                  aria-expanded={filtersOpen} aria-controls="extra-filters">
                  <SlidersHorizontal className="size-4" /> {t("home.filters")}
                  {(priceFilter !== "any" || distanceFilter !== "any") && <span>({Number(priceFilter !== "any") + Number(distanceFilter !== "any")})</span>}
                </button>
                <button type="button" className="discovery-action" onClick={() => setMapOpen(!mapOpen)}
                  aria-expanded={mapOpen} aria-controls="results-map">
                  <MapIcon className="size-4" /> {mapOpen ? "Cerrar mapa" : "Ver mapa"}
                </button>
              </div>
            </div>
            <div className="category-strip" role="group" aria-label="Categoría de lugar">
              {[
                { id: "all", label: t("home.all"), icon: null },
                { id: "hotel", label: t("categories.hotel"), icon: Bed },
                { id: "restaurant", label: t("categories.restaurant"), icon: Utensils },
                { id: "recreation", label: t("categories.recreation"), icon: TentTree },
                { id: "transport", label: t("categories.transport"), icon: Car }
              ].map(({ id, label, icon: Icon }) => (
                <button key={id} onClick={() => setSelectedCategory(id)} aria-pressed={selectedCategory === id}>
                  {Icon && <Icon className="size-4" />} {label}
                </button>
              ))}
            </div>
            <div id="extra-filters" hidden={!filtersOpen}>
              <div className="mb-5 grid grid-cols-2 gap-3 sm:max-w-lg">
                <label className="text-sm font-medium">{t("home.distance")}
                  <select value={distanceFilter} className="mt-1 h-11 w-full rounded-xl border bg-card px-2"
                    onChange={e => { setLocationError(false); setDistanceFilter(e.target.value); }}>
                    <option value="any">Cualquiera</option>
                    {[1, 5, 10].map(km => <option key={km} value={km}>Hasta {km} km</option>)}
                  </select>
                </label>
                <label className="text-sm font-medium">{t("home.price")}
                  <select value={priceFilter} className="mt-1 h-11 w-full rounded-xl border bg-card px-2"
                    onChange={e => setPriceFilter(e.target.value)}>
                    <option value="any">Cualquiera</option>
                    <option value="$">Económico ($)</option>
                    <option value="$$">Moderado ($$)</option>
                    <option value="$$$">Lujo ($$$)</option>
                  </select>
                </label>
              </div>
            </div>
            {locationError && <p role="alert" className="mb-4 text-sm">No pudimos obtener tu ubicación. Mostramos lugares sin limitar la distancia.</p>}
            {locating && <p role="status" className="mb-4 text-sm">Buscando tu ubicación…</p>}
            {hasFilters && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span role="status" className="min-w-0 break-words text-muted-foreground">
                  {!servicesLoading && !servicesError && filteredAll.length + (filteredAll.length === 1 ? " resultado" : " resultados")}
                  {searchQuery.trim() && " para «" + searchQuery.trim() + "»"}
                </span>
                <button onClick={resetFilters} className="inline-flex items-center gap-1 py-2 font-semibold text-primary-ink">
                  <X className="size-4" /> Limpiar filtros
                </button>
              </div>
            )}
            <div id="results-map" hidden={!mapOpen}>
              {mapOpen && <div className="mb-6 h-[min(55dvh,460px)] overflow-hidden rounded-2xl border">
                <Suspense fallback={<MapSkeleton />}>
                  <MapView locations={mapLocations} selectedCategory={selectedCategory} onMarkerClick={handleItemClick} />
                </Suspense>
              </div>}
            </div>

            {/* Notice for partial load error */}
            {!servicesLoading && servicesError && allLocations.length > 0 && (
              <div className="mb-6 flex items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-foreground" role="alert">
                <div className="flex items-center gap-3">
                  <AlertCircle className="h-5 w-5 shrink-0 text-destructive" />
                  <span>{servicesErrorMessage || "Algunos servicios no pudieron cargarse."}</span>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setReloadKey(k => k + 1)}
                  className="rounded-full border-destructive/40 text-foreground hover:bg-destructive/15 gap-1.5 shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reintentar
                </Button>
              </div>
            )}

            {/* Layout Grid For Cards */}
            {servicesLoading ? (
              <div className="flex flex-col items-center justify-center py-16 gap-3" role="status" aria-live="polite">
                <Spinner className="h-8 w-8 text-primary" />
                <p className="text-sm font-medium text-muted-foreground">Cargando servicios publicados…</p>
              </div>
            ) : servicesError && allLocations.length === 0 ? (
              <div className="flex w-full flex-col items-center justify-center py-16 px-4 text-center rounded-3xl border border-border/60 bg-card/40" role="alert">
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
                  <AlertCircle className="h-7 w-7" />
                </div>
                <h3 className="text-xl font-heading font-semibold text-foreground">Error de conexión</h3>
                <p className="mt-2 max-w-md text-sm text-muted-foreground">
                  {servicesErrorMessage || "No se pudo conectar con el catálogo de lugares y experiencias."} Revisa tu conexión a internet o el estado del servidor.
                </p>
                <Button
                  onClick={() => setReloadKey(k => k + 1)}
                  className="mt-6 rounded-full bg-primary text-primary-foreground font-bold shadow-md hover:scale-105 transition-transform gap-2"
                >
                  <RotateCcw className="h-4 w-4" />
                  Reintentar conexión
                </Button>
              </div>
            ) : filteredAll.length === 0 ? (
              <div className="flex w-full flex-col items-center justify-center py-20 text-center opacity-85">
                <Search className="mb-4 h-14 w-14 text-muted-foreground/60" />
                <h3 className="text-xl font-heading font-semibold text-foreground">{t('home.no_results')}</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  {hasFilters
                    ? "No encontramos lugares que coincidan con estos filtros. Prueba modificando la búsqueda o la categoría."
                    : "Solo se muestran servicios publicados."}
                </p>

              </div>
            ) : (
              <div className="discovery-grid">
                {displayedLocations.map(item => (
                  <CardItem key={item.id} item={item} ratingOverride={commentRatings[item.id]}
                    onSelect={() => handleItemClick(item)} />
                ))}

                {filteredAll.length > displayLimit && (
                  <div className="col-span-full text-center pt-8 flex flex-col items-center">
                    <p className="text-muted-foreground text-sm mb-4">
                      {t('home.showing_results', 'Mostrando {{limit}} de {{total}} resultados. Usa los filtros para refinar tu búsqueda.', { limit: displayLimit, total: filteredAll.length })}
                    </p>
                    <Button
                      variant="outline"
                      onClick={() => setDisplayLimit(prev => prev + 12)}
                      className="rounded-full border-primary/50 text-primary-ink hover:bg-primary/10"
                    >
                      {t('home.load_more', 'Ver más resultados')}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </main>
          <HomeSeoSection />
        </>
      ) : (
          <main className="min-w-0 flex-1 w-full bg-background">

            {/* Hero specific to the item */}
            <div className="relative h-[38vh] min-h-[280px] w-full sm:h-[42vh] sm:min-h-[320px]">
              <div className="hero-scrim pointer-events-none absolute inset-0 z-10" />
              <CatalogImage src={selectedItem?.image} alt={selectedItem?.name} className="h-full w-full object-cover" />

              <div className="absolute left-4 top-5 z-20 sm:left-6 sm:top-6">
                <Button variant="secondary" onClick={handleBackToLanding} className="gap-2 rounded-lg pl-3 pr-5 transition-all hover:scale-105 sm:pr-6">
                  <ArrowLeft className="h-4 w-4" /> {t('home.back')}
                </Button>
              </div>
            </div>

            <div className="container relative z-20 mx-auto -mt-20 flex flex-col gap-6 px-4 pb-16 sm:-mt-24 sm:px-6 md:flex-row md:gap-8 lg:px-8">

              {/* Detail Panel */}
              <div className="flex w-full min-w-0 flex-col gap-6 md:w-[60%]">
                <div className="rounded-t-2xl bg-background px-4 pt-6 sm:px-7 sm:pt-8">
                  <div className="mb-4 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Badge className="mb-3 rounded-none border-0 bg-transparent p-0 text-sm font-semibold text-primary-ink hover:bg-transparent">
                        {selectedItem ? t(`categories.${selectedItem.category}`) : ''}
                      </Badge>
                      <h1 className="break-words text-balance text-3xl font-heading font-bold text-foreground sm:text-4xl md:text-5xl">{selectedItem?.name}</h1>
                    </div>
                    {rating != null && rating > 0 && (
                      <div className="flex shrink-0 items-center gap-1 font-semibold">
                        <Star className="size-4 fill-primary text-primary-ink" />{rating}
                      </div>
                    )}

                  </div>

                  <p className="text-muted-foreground/90 text-lg leading-relaxed mb-6 font-light">
                    <TranslatedText text={selectedItem?.description || ''} />
                  </p>

                  {/* Restaurant inside a hotel */}
                  {selectedItem?.category === 'restaurant' && selectedItem?.parentHotelId && (() => {
                    const hotel = allLocations.find(l => l.id === selectedItem.parentHotelId);
                    if (!hotel) return null;
                    return (
                      <button
                        onClick={() => handleItemClick(hotel)}
                        className="mb-6 w-full text-left flex items-center gap-3 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 transition-all group"
                      >
                        <Bed className="h-5 w-5 text-primary-ink shrink-0" />
                        <div className="flex-1">
                          <div className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">Este restaurante está dentro del hotel</div>
                          <div className="text-base font-bold text-foreground group-hover:text-primary-ink transition-colors">{hotel.name}</div>
                        </div>
                        <span className="text-xs text-primary-ink font-bold">Ver hotel →</span>
                      </button>
                    );
                  })()}

                  {/* Hotel: list restaurants inside */}
                  {selectedItem?.category === 'hotel' && (() => {
                    const inside = allLocations.filter(l => l.category === 'restaurant' && l.parentHotelId === selectedItem.id);
                    if (inside.length === 0) return null;
                    return (
                      <div className="mb-6 p-4 rounded-2xl bg-primary/5 border border-primary/20">
                        <div className="flex items-center gap-2 mb-3">
                          <Utensils className="h-4 w-4 text-primary-ink" />
                          <span className="text-xs uppercase tracking-wider text-primary-ink font-bold">Restaurantes dentro de este hotel ({inside.length})</span>
                        </div>
                        <div className="space-y-2">
                          {inside.map(r => (
                            <button
                              key={r.id}
                              onClick={() => handleItemClick(r)}
                              className="w-full text-left flex items-center gap-3 p-3 rounded-xl bg-card/60 hover:bg-card border border-transparent hover:border-primary/40 transition-all"
                            >
                              <div className="h-10 w-10 shrink-0 rounded-lg overflow-hidden">
                                <CatalogImage src={r.image} alt={r.name} className="h-full w-full object-cover" />
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="text-sm font-bold text-foreground truncate">{r.name}</div>
                                <div className="text-xs text-muted-foreground truncate">{r.description}</div>
                              </div>
                              <span className="text-xs text-primary-ink font-bold">Ver →</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-6 border-y border-border/40">
                    <div className="flex flex-col gap-1">
                      <span className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">Ubicación</span>
                      <button onClick={() => { setDetailMap(true); document.getElementById("detail-map")?.scrollIntoView(); }}
                        className="flex items-center gap-2 font-medium text-primary-ink"><MapPin className="size-4" /> Ver mapa</button>
                    </div>
                    {selectedItem?.priceRange && (
                      <div className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">Rango de Precio</span>
                        <div className="flex items-center gap-1 text-foreground font-medium">{selectedItem.priceRange}</div>
                      </div>
                    )}
                    {selectedItem?.contact && (
                      <div className="flex flex-col gap-1 col-span-2">
                        <span className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">Contacto</span>
                        <div className="flex items-center gap-2 text-foreground font-medium"><Phone className="h-4 w-4 text-primary-ink" /> {selectedItem.contact}</div>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-4 mt-8">
                    {/* TAXI ORDER BUTTON — FIRST OPTION (all users) */}
                    <Button
                      onClick={() => {
                        setLocationError(false);
                        setShowTaxiPanel(!showTaxiPanel);
                        if (!showTaxiPanel) requestAnimationFrame(() => document.getElementById("taxi-panel")?.scrollIntoView());
                      }}
                      aria-expanded={showTaxiPanel}
                      className="min-h-12 gap-2 rounded-xl px-5"

                    >
                      <Car className="h-5 w-5" />
                      {showTaxiPanel ? t('home.hide_taxi') : t('home.order_taxi')}
                    </Button>

                    <Button
                      onClick={() => { setDetailMap(true); void handleNavigateToLocation(); }}
                      variant="outline" className="min-h-12 gap-2 rounded-xl px-5"

                    >
                      <Navigation2 className="h-5 w-5" />
                      {t('home.navigate')}
                    </Button>

                    {selectedItem?.hasVR && (
                      <>
                        {selectedItem.modelUrl && <>
                        <Button onClick={(e) => { e.stopPropagation(); setVrMode('product') }} variant="outline" className="h-12 px-6 rounded-xl border-primary/50 text-foreground hover:bg-primary/10 hover:text-primary transition-all">
                          <Box className="mr-2 h-5 w-5 text-primary-ink" />
                          {t('home.3d_model')}
                        </Button>

                        <Dialog open={vrMode === 'product'} onOpenChange={(open) => !open && setVrMode(null)}>
                          <DialogContent
                            onClick={(e) => e.stopPropagation()}
                            onPointerDown={(e) => e.stopPropagation()}
                            className="glass-none h-[min(82dvh,720px)] max-h-[calc(100dvh-0.75rem)] w-[calc(100vw-0.75rem)] max-w-lg overflow-hidden rounded-2xl border-none bg-transparent p-0 shadow-none sm:h-[80vh] sm:w-full sm:max-w-[800px]"
                            onInteractOutside={(e) => e.preventDefault()}
                            onPointerDownOutside={(e) => e.preventDefault()}
                          >
                            <DialogTitle className="sr-only">Visor de producto 3D</DialogTitle>
                            <Suspense fallback={<InlineLoader />}>
                              <VRViewer mode="product" modelUrl={selectedItem.modelUrl} modelCaption={selectedItem.name} />
                            </Suspense>
                          </DialogContent>
                        </Dialog>
                        </>}

                        <Button onClick={(e) => { e.stopPropagation(); setVrMode('interior') }} className={`h-12 px-5 rounded-xl bg-primary text-primary-foreground font-semibold ${selectedItem.panoramaUrl ? '' : 'hidden'}`}>
                          <Eye className="mr-2 h-5 w-5" />
                          {t('home.virtual_tour')}
                        </Button>

                        <Dialog open={vrMode === 'interior'} onOpenChange={(open) => !open && setVrMode(null)}>
                          <DialogContent
                            onClick={(e) => e.stopPropagation()}
                            onPointerDown={(e) => e.stopPropagation()}
                            className="glass-none h-[min(82dvh,720px)] max-h-[calc(100dvh-0.75rem)] w-[calc(100vw-0.75rem)] max-w-lg overflow-hidden rounded-2xl border-none bg-transparent p-0 shadow-none sm:h-[80vh] sm:w-full sm:max-w-[800px]"
                            onInteractOutside={(e) => e.preventDefault()}
                            onPointerDownOutside={(e) => e.preventDefault()}
                          >
                            <DialogTitle className="sr-only">Tour virtual interior 360°</DialogTitle>
                            <Suspense fallback={<InlineLoader />}>
                              <VRViewer
                                mode="interior"
                                panoramaUrl={selectedItem.panoramaUrl}
                                panoramaCaption={selectedItem.name}
                              />
                            </Suspense>
                          </DialogContent>
                        </Dialog>
                      </>

                    )}
                  </div>
                </div>

                {/* Comments Section */}
                {selectedItem && (
                  <div className="mt-4">
                    <Suspense fallback={<InlineLoader />}><Comments key={selectedItem.id} locationId={selectedItem.id} /></Suspense>
                  </div>
                )}
              </div>

              {/* Map View & Mini Explorer Panel */}
              <div className="flex w-full min-w-0 flex-col gap-6 md:w-[40%]">
                <div id="detail-map" className="relative h-[320px] shrink-0 overflow-hidden rounded-2xl border border-border bg-card sm:h-[400px]">
                  {detailMap || showTaxiPanel ? (
                    <Suspense fallback={<MapSkeleton />}>
                      <MapView
                        locations={allLocations}
                        selectedCategory="all"
                        onMarkerClick={handleItemClick}
                        selectedId={selectedItem?.id}
                        routeCoords={routeCoords.length > 0 ? routeCoords : undefined}
                        nearbyTaxis={showTaxiPanel ? nearbyTaxis : undefined}
                        routeInfo={routeInfo ? routeInfo : undefined}
                      />
                    </Suspense>
                  ) : (
                    <button className="flex h-full w-full flex-col items-center justify-center gap-3 bg-muted font-semibold hover:bg-accent" onClick={() => setDetailMap(true)}>
                      <MapIcon className="size-8 text-primary-ink" /> Abrir mapa de {selectedItem?.name}
                    </button>
                  )}
                  <div className="absolute inset-0 ring-1 ring-inset ring-white/10 rounded-3xl pointer-events-none" />
                </div>

                <div id="taxi-panel" hidden={!showTaxiPanel}>
                {locationError && <p role="alert">Activa la ubicación y vuelve a abrir el panel para pedir un taxi.</p>}
                <AnimatePresence>
                  {showTaxiPanel && selectedItem && (
                    <Suspense fallback={<InlineLoader />}>
                      <TaxiOrderPanel
                        destination={selectedItem}
                        userLocation={userLoc}
                        onClose={() => setShowTaxiPanel(false)}
                        onTaxiRadarUpdate={setNearbyTaxis}
                        onRouteReady={(coords, km, min) => {
                          setRouteCoords(coords);
                          setRouteInfo({ distanceKm: Math.round(km * 10) / 10, durationMin: min });
                        }}
                      />
                    </Suspense>
                  )}
                </AnimatePresence>

                </div>
                {related.length > 0 && (
                <div className="border-t border-border pt-6">
                  <h2 className="text-xl font-heading font-bold mb-4 flex items-center gap-2">

                    También te puede gustar
                  </h2>
                  <div className="divide-y divide-border">
                    {related.map(item => (
                      <button
                        key={item.id}
                        onClick={() => handleItemClick(item)}
                        className="group flex w-full items-center gap-4 py-4 text-left"
                      >
                        <div className="h-16 w-20 shrink-0 rounded-lg overflow-hidden">
                          <CatalogImage src={item.image} alt={item.name} className="h-full w-full object-cover group-hover:scale-110 transition-transform duration-500" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <h3 className="font-semibold text-foreground truncate group-hover:text-primary-ink transition-colors">
                            {item.name}
                          </h3>
                          <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                            {item.description}
                          </p>
                        </div>
                        <ArrowRight className="h-4 w-4 text-muted-foreground/30 group-hover:text-primary-ink group-hover:translate-x-1 transition-all" />
                      </button>
                    ))}
                  </div>
                </div>)}
              </div>

            </div>
          </main>
        )}

    </div>
  );
}
