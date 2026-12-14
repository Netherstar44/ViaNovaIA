import { Link } from "wouter";
import { seoPages } from "@shared/seo-content";
import { guideThumb, guideVisual } from "@shared/guide-visuals";
import { ArrowUpRight } from "lucide-react";

export default function HomeSeoSection() {
  return (
    <section className="mt-8 border-t border-border" aria-labelledby="home-seo-title">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        <h2 id="home-seo-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">Guías de viaje</h2>
        <div className="mt-6 grid gap-x-9 gap-y-4 lg:grid-cols-2 lg:grid-rows-3">
          {seoPages.map((page, index) => (
            <Link key={page.slug} href={"/" + page.slug} className={index === 0 ? "group relative isolate min-h-72 overflow-hidden rounded-2xl lg:row-span-3" : "group grid min-w-0 grid-cols-[6rem_1fr] items-center gap-4 border-b border-border pb-4 sm:grid-cols-[9rem_1fr]"}>
              <img src={guideThumb(page.slug)} loading="lazy" decoding="async" alt=""
                className={index === 0 ? "absolute inset-0 h-full w-full object-cover motion-safe:transition-transform motion-safe:duration-700 group-hover:scale-105" : "aspect-[5/4] w-full rounded-xl object-cover"} />
              <div className={index === 0 ? "absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-black/90 via-black/25 to-transparent p-6 text-white" : "min-w-0"}>
              <p className={index === 0 ? "mb-1 text-sm text-white/90" : "mb-1 text-xs text-muted-foreground"}>{guideVisual(page.slug).place}</p>
              <h3 className={`flex justify-between gap-2 font-heading font-semibold leading-snug tracking-tight ${index === 0 ? "text-2xl sm:text-3xl" : "text-base group-hover:text-primary-ink sm:text-xl"}`}>
                {page.h1.split(":")[0]}<ArrowUpRight className="mt-1 size-5 shrink-0" />
              </h3>
              </div>
            </Link>
          ))}
        </div>
        <footer className="mt-10 flex flex-wrap items-center gap-5 border-t pt-6 text-sm text-muted-foreground">
          <Link href="/explore">Explorar</Link>
          <Link href="/privacy">Privacidad</Link>
          <a href="/sitemap.xml">Mapa del sitio</a>
          <span className="sm:ml-auto">© {new Date().getFullYear()} VIANova</span>
        </footer>
      </div>
    </section>
  );
}
