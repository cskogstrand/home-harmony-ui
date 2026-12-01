import { useState } from "react";
import { PlannerCardBackdrop } from "@/components/CardArtwork";
import { PanelTitle } from "@/components/PanelTitle";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useApp } from "@/contexts/AppContext";
import { useFamily } from "@/contexts/FamilyContext";
import { useI18n } from "@/hooks/use-i18n";
import { featuredImageSource, featuredLines } from "@/lib/featured";
import { todaySectionIcons } from "@/lib/today-sections";
import "./devices/device-cards.css";
import "./featured-today.css";

/** Today's pick: the owner's own title, an optional picture and lines built from Home Assistant entities and free text. */
export function FeaturedToday() {
  const { t, language } = useI18n();
  const { dashboard } = useFamily();
  const { currentHome, homeOnline } = useApp();
  const options = dashboard.featuredOptions;
  const [failed, setFailed] = useState<string>();
  const title = options.title || t("Today’s pick");
  const configured = !!options.imageEntity || options.fields.some(field => field.parts.length);
  const lines = featuredLines(options, currentHome.entities, language);
  const source = homeOnline ? featuredImageSource(currentHome.entities, options.imageEntity) : undefined;
  const image = source && source !== failed ? source : undefined;
  // Nothing to show today hides the card, like the other conditional sections; an unconfigured card says how to set it up.
  if (configured && !image && !lines.length) return null;
  return <section className="glow-panel featured-today" data-height={dashboard.featuredHeight} aria-label={title}>
    <PlannerCardBackdrop kind="featured" />
    <div className="panel-heading"><PanelTitle artwork="featured" icon={options.icon ?? todaySectionIcons.featured}>{title}</PanelTitle></div>
    {!configured ? <p className="text-muted-foreground">{t("Choose entities and lines for this card in Customize Today.")}</p>
      : <div className="featured-today-body" data-image={!!image || undefined}>
        {/* Like camera and person pictures, the picture opens full size in the shared media viewer. */}
        {image && <Dialog>
          <DialogTrigger className="featured-today-open" aria-label={t("Expand {name}", { name: title })}>
            <img className="featured-today-image" data-crop={options.cropImage || undefined} src={image} alt="" decoding="async" onError={() => setFailed(image)} />
          </DialogTrigger>
          <DialogContent className="smart-media-dialog" aria-describedby={undefined}>
            <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
            <div className="smart-entity-media"><img src={image} alt={title} decoding="async" /></div>
          </DialogContent>
        </Dialog>}
        <dl className="featured-today-lines">{lines.map((line, index) => line.label
          ? <div key={line.id}><dt>{line.label}</dt><dd>{line.value}</dd></div>
          // Only an unlabelled first line leads; later unlabelled lines read as quiet detail.
          : <div key={line.id} data-lead={index === 0 || undefined}><dt className="sr-only">{title}</dt><dd>{line.value}</dd></div>)}
        </dl>
      </div>}
  </section>;
}
