import { useRef, useState } from "react";
import { PlannerCardBackdrop } from "@/components/CardArtwork";
import { PanelTitle } from "@/components/PanelTitle";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Carousel, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious } from "@/components/ui/carousel";
import { useApp } from "@/contexts/AppContext";
import { useFamily } from "@/contexts/FamilyContext";
import { useCarouselPage } from "@/hooks/use-carousel-page";
import { useI18n } from "@/hooks/use-i18n";
import { featuredPages } from "@/lib/featured";
import { todaySectionIcons } from "@/lib/today-sections";
import "./devices/device-cards.css";
import "./featured-today.css";

type Page = ReturnType<typeof featuredPages>[number];

function FeaturedPage({ page: { image, lines }, name, title, crop, hidden, onImageError }: { page: Page; name: string; title: string; crop: boolean; hidden?: boolean; onImageError: (image: string) => void }) {
  const { t } = useI18n();
  return <div className="featured-today-body" data-image={!!image || undefined}>
    {/* Like camera and person pictures, the picture opens full size in the shared media viewer. */}
    {image && <Dialog>
      <DialogTrigger className="featured-today-open" tabIndex={hidden ? -1 : undefined} aria-label={t("Expand {name}", { name })}>
        <img className="featured-today-image" data-crop={crop || undefined} src={image} alt="" draggable={false} decoding="async" onError={() => onImageError(image)} />
      </DialogTrigger>
      <DialogContent className="smart-media-dialog" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{name}</DialogTitle></DialogHeader>
        <div className="smart-entity-media"><img src={image} alt={name} decoding="async" /></div>
      </DialogContent>
    </Dialog>}
    <dl className="featured-today-lines">{lines.map((line, index) => line.label
      ? <div key={line.id}><dt>{line.label}</dt><dd>{line.value}</dd></div>
      // Only an unlabelled first line leads; later unlabelled lines read as quiet detail.
      : <div key={line.id} data-lead={index === 0 || undefined}><dt className="sr-only">{title}</dt><dd>{line.value}</dd></div>)}
    </dl>
  </div>;
}

/** Today's pick: the owner's own title, an optional picture and lines built from Home Assistant entities and free text, on one page or one per list item. */
export function FeaturedToday() {
  const { t, language } = useI18n();
  const { dashboard } = useFamily();
  const { currentHome, homeOnline } = useApp();
  const options = dashboard.featuredOptions;
  const [failed, setFailed] = useState<string[]>([]);
  const carousel = useRef<HTMLDivElement>(null);
  const { page: current, setApi } = useCarouselPage(carousel);
  const title = options.title || t("Today’s pick");
  const configured = !!options.imageEntity || !!options.imageLink || options.fields.some(field => field.parts.length);
  const pages = featuredPages(options, currentHome.entities, language)
    .map(page => ({ ...page, image: homeOnline && page.image && !failed.includes(page.image) ? page.image : undefined }))
    .filter(page => page.image || page.lines.length);
  // Nothing to show today hides the card, like the other conditional sections; an unconfigured card says how to set it up.
  if (configured && !pages.length) return null;
  // A linked picture can keep its address all day, so a short outage must not hide it until the address changes.
  const imageFailed = (image: string) => {
    setFailed(value => [...value, image]);
    setTimeout(() => setFailed(value => value.filter(item => item !== image)), 5 * 60_000);
  };
  const renderPage = (page: Page, hidden?: boolean) => <FeaturedPage page={page} title={title} crop={options.cropImage} hidden={hidden}
    // Pages are told apart by their lead; a single page keeps the card's title.
    name={pages.length > 1 && page.lines[0]?.value || title} onImageError={imageFailed} />;
  return <section className="glow-panel featured-today" data-height={dashboard.featuredHeight} aria-label={title}>
    <PlannerCardBackdrop kind="featured" />
    <div className="panel-heading"><PanelTitle artwork="featured" icon={options.icon ?? todaySectionIcons.featured}>{title}</PanelTitle></div>
    {!configured ? <p className="text-muted-foreground">{t("Choose entities and lines for this card in Customize Today.")}</p>
      : pages.length === 1 ? renderPage(pages[0])
      : <Carousel ref={carousel} tabIndex={0} className="featured-today-carousel" aria-label={t("Pages in {name}", { name: title })} setApi={setApi}>
        <CarouselContent className="timetable-pages">{pages.map((page, index) => <CarouselItem key={index} className="featured-today-slide" aria-label={t("Page {value1} of {value2}", { value1: index + 1, value2: pages.length })} aria-hidden={current !== index}>{renderPage(page, current !== index)}</CarouselItem>)}</CarouselContent>
        <div className="timetable-controls"><CarouselPrevious className="static translate-y-0" aria-label={t("Previous page")} /><span aria-live="polite" aria-atomic="true">{t("Page {value1} of {value2}", { value1: current + 1, value2: pages.length })}</span><CarouselNext className="static translate-y-0" aria-label={t("Next page")} /></div>
      </Carousel>}
  </section>;
}
