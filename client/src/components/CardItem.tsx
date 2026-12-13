import { LocationItem } from "@/data/mockData";
import { Button } from "@/components/ui/button";
import { ArrowUpRight, Star, Box, Eye } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { lazy, Suspense, useState } from "react";

import { useTranslation } from "react-i18next";
import TranslatedText from "./TranslatedText";
import { CatalogImage } from "./CatalogImage";

const VRViewer = lazy(() => import("./VRViewer"));

interface CardItemProps {
  item: LocationItem;
  onSelect: () => void;
  ratingOverride?: number;
}

export default function CardItem({ item, onSelect, ratingOverride }: CardItemProps) {
  const { t } = useTranslation();
  const [vrMode, setVrMode] = useState<'product' | 'interior' | null>(null);
  const displayRating = ratingOverride ?? item.rating ?? 0;
  const hasPanorama = Boolean(item.panoramaUrl);
  const hasModel = Boolean(item.modelUrl);

  return (
    <article className="group relative min-w-0">
      <div className="aspect-[4/3] overflow-hidden rounded-2xl bg-muted">
        <CatalogImage src={item.image} alt="" className="size-full object-cover transition-transform duration-500 group-hover:scale-105" />
      </div>
      <div className="mt-3 flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>{t("categories." + item.category)} {item.priceRange}</span>
        {displayRating > 0 && <span className="inline-flex items-center gap-1 font-semibold text-foreground">
          <Star className="size-4 fill-primary text-primary-ink" aria-label="Valoración" />{displayRating}
        </span>}
      </div>
      <h3 className="my-1">
        <button onClick={onSelect} className="flex w-full items-center justify-between gap-2 text-left text-lg font-semibold tracking-tight after:absolute after:inset-0 after:rounded-2xl hover:text-primary-ink">
          <span className="line-clamp-2 break-words notranslate">{item.name}</span><ArrowUpRight className="size-5 shrink-0" />
        </button>
      </h3>
      {item.responsibleVerified && <p className="text-xs font-semibold text-primary-ink">Responsable verificado</p>}
      <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground"><TranslatedText text={item.description} /></p>
      <div className="relative mt-2">
        {(hasModel || hasPanorama) && (
          <div className={`grid ${hasModel && hasPanorama ? 'grid-cols-2' : 'grid-cols-1'} gap-2 w-full`}>
             {hasModel && <>
             <Button 
                variant="outline" 
                size="sm" 
                className="w-full gap-1 text-xs"
                onClick={(e) => { e.stopPropagation(); setVrMode('product'); }}
             >
               <Box className="h-3 w-3" />
               Modelo 3D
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
                 <Suspense fallback={<div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">Cargando visor…</div>}>
                   <VRViewer mode="product" onClose={() => setVrMode(null)} modelUrl={item.modelUrl} modelCaption={item.name} />
                 </Suspense>
              </DialogContent>
            </Dialog>
             </>}

             {hasPanorama && (
               <>
             <Button 
                variant="secondary" 
                size="sm" 
                className="w-full gap-1 text-xs"
                onClick={(e) => { e.stopPropagation(); setVrMode('interior'); }}
             >
               <Eye className="h-3 w-3" />
               360°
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
                 <Suspense fallback={<div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">Cargando visor…</div>}>
                   <VRViewer
                     mode="interior"
                     onClose={() => setVrMode(null)}
                     panoramaUrl={item.panoramaUrl}
                     panoramaCaption={item.panoramaCaption ?? item.name}
                   />
                 </Suspense>
              </DialogContent>
            </Dialog>
               </>
             )}
          </div>
        )}
      </div>
    </article>
  );
}
