import { apiBase } from "@/lib/queryClient";
import { lazy, Suspense, useState, useEffect } from "react";
import { CatalogImage } from "@/components/CatalogImage";
import { matchesSearch, normalizeSearch } from "@/lib/discovery";
import Navbar from "@/components/Navbar";
import { AnimatePresence } from "framer-motion";
import { AlertCircle, Loader2, Search, Filter } from "lucide-react";
import type { Product } from "@/components/marketplace/ProductModal";
import { formatProductPrice } from "@/lib/product-price";

// El modal (calendario + date-fns) se carga solo al abrir un producto. Así la
// ruta /explore no paga ese parseo en la primera navegación.
const ProductModal = lazy(() => import("@/components/marketplace/ProductModal"));

function prefetchProductModal() {
  void import("@/components/marketplace/ProductModal");
}

export default function ProductStore() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [request, setRequest] = useState({ category: null as string | null, offset: 0, attempt: 0 });
  const { category, offset } = request;
  const [nextOffset, setNextOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Abortar la petición anterior evita que una respuesta lenta de otra categoría
    // sobrescriba los productos que el usuario está viendo ahora.
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    if (offset === 0) {
      setProducts([]);
      setHasMore(false);
      setTotal(null);
    }
    const params = new URLSearchParams({ limit: "50", offset: String(offset) });
    if (category) params.set("category", category);
    fetch(`${apiBase}/api/products?${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`El servidor respondió ${response.status}.`);
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (!Array.isArray(data.products) || typeof data.hasMore !== "boolean" ||
            !Number.isSafeInteger(data.total) || data.total < 0 ||
            (data.hasMore && data.products.length === 0)) {
          throw new Error("El catálogo devolvió una respuesta incompleta.");
        }
        setProducts((previous) => {
          const combined: Product[] = offset === 0 ? data.products : [...previous, ...data.products];
          return [...new Map(combined.map((product) => [product.id, product])).values()];
        });
        setNextOffset(offset + data.products.length);
        setHasMore(data.hasMore);
        setTotal(data.total);
        setLoading(false);
      })
      .catch((cause: unknown) => {
        // Un aborto es el cambio de categoría, no un fallo que deba ver el usuario.
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "No hubo respuesta del servidor.");
        setLoading(false);
      });
    return () => controller.abort();
  }, [request]);

  const retry = () => setRequest((previous) => ({ ...previous, attempt: previous.attempt + 1 }));
  const selectCategory = (value: string | null) => {
    if (value === category) return;
    setProducts([]);
    setLoading(true);
    setError(null);
    setHasMore(false);
    setTotal(null);
    setNextOffset(0);
    setSelectedProduct(null);
    setRequest((previous) => ({ category: value, offset: 0, attempt: previous.attempt + 1 }));
  };

  const categories = [
    { id: null, label: "Todos" },
    { id: "hotel", label: "Hoteles" },
    { id: "restaurant", label: "Restaurantes" },
    { id: "recreation", label: "Experiencias" },
    { id: "taxi", label: "Transporte" },
    { id: "translator", label: "Traducción" },
  ];

  const normalizedSearch = normalizeSearch(search);
  const categoryLabel = (role: string) => categories.find(c => c.id === role)?.label ?? "Otros";
  const visibleProducts = products.filter(product =>
    matchesSearch(normalizedSearch, product.name, product.description, product.provider_name, categoryLabel(product.role_category))
  );

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <main className="mx-auto max-w-7xl px-4 pb-24 pt-8 sm:px-6 lg:px-8 lg:pt-14">
        <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Explorar experiencias</h1>
            <p className="mt-2 text-muted-foreground">Compara precios y disponibilidad de proveedores locales.</p>
          </div>
          <label className="relative block md:w-80">
            <Search className="absolute left-4 top-4 size-4 text-muted-foreground" />
            <input type="search" value={search} onChange={e => setSearch(e.target.value)}
              aria-label="Buscar productos o proveedores" placeholder="Producto o proveedor"
              className="h-12 w-full rounded-full border bg-card pl-11 pr-4 text-base placeholder:text-muted-foreground" />
          </label>
        </div>
        <div className="category-strip" role="group" aria-label="Categoría de producto">
          {categories.map(cat => (
            <button key={cat.id || "all"} aria-pressed={category === cat.id} onClick={() => selectCategory(cat.id)}>
              {cat.label}
            </button>
          ))}
        </div>
        <h2 className="sr-only">Productos disponibles</h2>
        <div>
        {loading && products.length === 0 ? (
          <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
        ) : error && products.length === 0 ? (
          <div role="alert" className="text-center py-20 border border-dashed border-destructive/40 rounded-3xl bg-secondary/10">
            <AlertCircle className="h-12 w-12 text-destructive/70 mx-auto mb-4" />
            <h3 className="text-xl font-bold text-foreground mb-2">No pudimos cargar el catálogo</h3>
            <p className="text-muted-foreground">{error} Inténtalo de nuevo en unos segundos.</p>
            <button
              type="button"
              onClick={retry}
              className="mt-6 px-5 py-2.5 rounded-full bg-primary text-primary-foreground text-sm font-medium shadow-lg shadow-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Reintentar
            </button>
          </div>
        ) : visibleProducts.length === 0 ? (
          <div className="text-center py-20 border border-dashed border-border/50 rounded-3xl bg-secondary/10">
            <Filter className="h-12 w-12 text-muted-foreground/30 mx-auto mb-4" />
            <h3 className="text-xl font-bold text-foreground mb-2">No se encontraron productos</h3>
            <p className="text-muted-foreground">Intenta cambiar los filtros o el término de búsqueda.</p>
            {(category || search) && <button className="mt-4 font-semibold text-primary-ink" onClick={() => { setSearch(""); selectCategory(null); }}>Limpiar filtros</button>}
          </div>
        ) : (
          <div className="discovery-grid">
            {visibleProducts.map(product => (
              <article key={product.id} className="group relative min-w-0">
                <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-muted">
                  <CatalogImage src={product.cover_image} alt="" className="size-full object-cover transition-transform duration-500 group-hover:scale-105" />
                  <span className="absolute left-3 top-3 rounded-lg bg-card px-3 py-1.5 text-xs font-semibold">
                    {product.stock === 0 ? "Agotado" : product.stock === -1 ? "Disponible" : product.stock + (product.stock === 1 ? " cupo" : " cupos")}
                  </span>
                </div>
                <p className="mt-3 truncate text-sm text-muted-foreground">{categoryLabel(product.role_category)} · {product.provider_name || "Proveedor sin nombre"}</p>
                <h3 className="my-1">
                  <button className="line-clamp-2 break-words text-left text-lg font-semibold tracking-tight after:absolute after:inset-0 hover:text-primary-ink"
                    onFocus={prefetchProductModal} onClick={() => setSelectedProduct(product)}>
                    {product.name}
                  </button>
                </h3>
                <p className="font-semibold tabular-nums">{formatProductPrice(product.price, product.currency)}</p>
              </article>
            ))}
          </div>
        )}
        {products.length > 0 && <p role="status" className="mt-6 text-center text-sm text-muted-foreground">{products.length} productos cargados{total !== null ? ` de ${total}` : ""}.</p>}
        {normalizedSearch && hasMore && <p className="mt-3 text-center text-sm text-muted-foreground">La búsqueda se aplica a los productos cargados. Carga más para ampliar los resultados.</p>}
        {error && products.length > 0 && <p role="alert" className="mt-4 text-center text-sm text-destructive">No pudimos cargar más productos. {error}</p>}
        {(hasMore || (error && products.length > 0)) && <div className="mt-6 flex justify-center">
          <button type="button" disabled={loading} onClick={error ? retry : () => setRequest((previous) => ({ ...previous, offset: nextOffset }))}
            className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground disabled:cursor-wait disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {loading ? "Cargando más…" : error ? "Reintentar carga" : "Cargar más"}
          </button>
        </div>}
      </div>
      </main>

      <Suspense
        fallback={
          <div className="fixed inset-0 z-[100] grid place-items-center bg-black/60">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          </div>
        }
      >
        <AnimatePresence>
          {selectedProduct && (
            <ProductModal product={selectedProduct} onClose={() => setSelectedProduct(null)} />
          )}
        </AnimatePresence>
      </Suspense>
    </div>
  );
}
