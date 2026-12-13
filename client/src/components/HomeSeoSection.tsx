import { Link } from "wouter";
import { seoPages } from "@shared/seo-content";
import { guideThumb, guideVisual } from "@shared/guide-visuals";
import { ArrowUpRight } from "lucide-react";

export default function HomeSeoSection() {
  return (
    <section className="mt-6 border-t bg-card" aria-labelledby="home-seo-title">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        <h2 id="home-seo-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">Guías de viaje</h2>
        <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {seoPages.map(page => (
            <Link key={page.slug} href={"/" + page.slug} className="group min-w-0 rounded-xl">
              <img src={guideThumb(page.slug)} loading="lazy" decoding="async" alt=""
                className="aspect-[16/10] w-full rounded-2xl object-cover" />
              <p className="mb-1 mt-4 text-sm text-muted-foreground">{guideVisual(page.slug).place}</p>
              <h3 className="flex justify-between gap-3 text-lg font-semibold leading-snug tracking-tight group-hover:text-primary-ink">
                {page.h1.split(":")[0]}<ArrowUpRight className="mt-1 size-5 shrink-0" />
              </h3>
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
