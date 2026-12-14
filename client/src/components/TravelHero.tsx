import AiSparkIcon from "@/components/ui/AiSparkIcon";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, MapPin, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { guideHeroSources } from "@shared/guide-visuals";

const photos = [
  ["cocora-hero", "Valle de Cocora, Quindío"],
  ["cartagena", "Cartagena, Bolívar"],
  ["tayrona", "Tayrona, Magdalena"],
  ["tatacoa", "La Tatacoa, Huila"],
  ["guatape", "Guatapé, Antioquia"],
] as const;

type Props = {
  value: string;
  onChange: (value: string) => void;
  onSearch: () => void;
};

export default function TravelHero({ value, onChange, onSearch }: Props) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const [next, setNext] = useState<number | null>(null);
  const [playing, setPlaying] = useState(() =>
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
    !(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
  );
  const hero = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  const place = photos[index][1];

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const pause = () => setPlaying(false);
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    if (hero.current) observer.observe(hero.current);
    reduced.addEventListener("change", pause);
    document.addEventListener("visibilitychange", pause);
    return () => {
      observer.disconnect();
      reduced.removeEventListener("change", pause);
      document.removeEventListener("visibilitychange", pause);
    };
  }, []);

  useEffect(() => {
    if (!playing || !visible || next !== null) return;
    const timer = window.setTimeout(() => setNext((index + 1) % photos.length), 7000);
    return () => window.clearTimeout(timer);
  }, [playing, visible, next, index]);

  const slide = (delta: number) => {
    setPlaying(false);
    setNext(current => {
      const target = ((current ?? index) + delta + photos.length) % photos.length;
      return target === index ? null : target;
    });
  };

  return (
    <section ref={hero} onFocusCapture={event => { if (!event.target.closest("[data-play]")) setPlaying(false); }} className="travel-hero relative isolate overflow-hidden bg-neutral-900 text-white" aria-label="Destinos de Colombia">
      {photos.map(([file], i) => {
        if (i !== index && i !== next) return null;
        const src = "/images/colombia/" + file + ".webp";
        const sources = guideHeroSources(src);
        return (
          <picture key={file} className="absolute inset-0 -z-20" hidden={i !== index}>
            <source type="image/avif" srcSet={sources.avifSrcSet} sizes="100vw" />
            <img src={src} srcSet={sources.webpSrcSet} sizes="100vw" alt=""
              onLoad={() => { if (next === i) { setIndex(i); setNext(null); } }}
              onError={() => { setPlaying(false); setNext(null); }}
              fetchPriority={i === index ? "high" : "low"}
              className="h-full w-full object-cover object-[center_58%]" />
          </picture>
        );
      })}
      <div className="mx-auto flex min-h-[26rem] max-w-7xl flex-col justify-center px-5 pb-5 pt-10 sm:min-h-[30rem] sm:px-6 sm:pt-14 lg:min-h-[clamp(31rem,57svh,39rem)] lg:px-8">
        <div className="hero-copy my-auto">
          <h1 className="text-[clamp(1.65rem,7.45vw,4rem)] font-bold leading-[1.01] tracking-[-0.055em]">
            {t("home.hero_title")}{" "}<br />
            <span className="notranslate text-[1.35em] tracking-[-0.05em] text-primary">{t("home.hero_emphasis")}</span>
          </h1>
          <p className="mt-4 max-w-lg text-pretty text-base sm:text-lg">{t("home.hero_subtitle")}</p>
          <form role="search" onSubmit={event => { event.preventDefault(); onSearch(); }}
            className="mt-6 flex w-full max-w-xl items-center gap-3 rounded-full bg-white p-1.5 pl-4 text-neutral-900 shadow-lg focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-2 focus-within:ring-offset-neutral-900 sm:pl-5">
            <MapPin className="hidden size-5 shrink-0 sm:block" aria-hidden />
            <input type="search" value={value} onChange={e => onChange(e.target.value)}
              placeholder={t("home.search_placeholder")} aria-label={t("home.search_placeholder")}
              className="min-w-0 flex-1 truncate bg-transparent py-2 text-base outline-none placeholder:text-neutral-600" />
            <button type="submit" aria-label={t("home.search")} className="flex h-11 shrink-0 items-center gap-2 rounded-full bg-primary px-3.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/85 sm:h-12 sm:px-6">
              <Search className="size-5" aria-hidden /><span className="hidden sm:inline">{t("home.search")}</span>
            </button>
          </form>
          <button type="button" onClick={() => {
            window.__vianovaChatRequested = true;
            window.dispatchEvent(new CustomEvent("vianova:open-chat"));
          }} className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg px-1 text-sm font-semibold hover:underline underline-offset-4">
            <AiSparkIcon className="size-4" aria-hidden /> {t("home.plan", "Planear con IA")}
          </button>
        </div>
        <div className="mt-6 flex items-center justify-between gap-2 sm:mt-0 sm:justify-end sm:gap-5">
          <span aria-live={playing ? "off" : "polite"} className="flex items-center gap-1.5 text-xs font-medium sm:text-sm">
            <MapPin className="size-4 shrink-0" aria-hidden />{place}
          </span>
          <div className="flex shrink-0 gap-1 sm:gap-2">
            <button type="button" data-play aria-label={playing ? "Pausar fotos" : "Reproducir fotos"}
              onClick={() => setPlaying(active => !active)}
              className="grid size-11 place-items-center rounded-full border border-white/60 bg-black/15 transition-colors hover:bg-white hover:text-neutral-900">
              {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
            </button>
            {[-1, 1].map(step => (
              <button type="button" key={step} aria-label={step < 0 ? "Foto anterior" : "Foto siguiente"}
                onClick={() => slide(step)} className="grid size-11 place-items-center rounded-full border border-white/60 bg-black/15 transition-colors hover:bg-white hover:text-neutral-900">
                {step < 0 ? <ChevronLeft className="size-5" /> : <ChevronRight className="size-5" />}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
