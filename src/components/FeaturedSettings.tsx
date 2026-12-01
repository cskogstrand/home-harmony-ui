import { useId, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { useApp } from "@/contexts/AppContext";
import { newPlannerId, useFamily } from "@/contexts/FamilyContext";
import { useI18n } from "@/hooks/use-i18n";
import { attributePaths, featuredPartText, isFeaturedImage } from "@/lib/featured";
import { EntityPicker } from "@/components/EntityPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import "./featured-today.css";
import type { FeaturedOptions, FeaturedPart } from "../../shared/configuration";

type Field = FeaturedOptions["fields"][number];

function PartEditor({ part, onChange, onRemove, disabled }: { part: FeaturedPart; onChange: (part: FeaturedPart) => void; onRemove: () => void; disabled: boolean }) {
  const { t } = useI18n();
  const { currentHome } = useApp();
  const id = useId();
  const entity = part.type === "entity" ? currentHome.entities.find(item => item.preferenceId === part.entity) : undefined;
  const remove = <Button type="button" variant="ghost" size="icon" className="shrink-0" disabled={disabled} aria-label={t("Remove part")} title={t("Remove part")} onClick={onRemove}><X aria-hidden="true" /></Button>;
  if (part.type === "text") return <div className="featured-part">
    <label className="grid flex-1 gap-2 text-sm">{t("Free text")}
      <Input value={part.text} maxLength={500} disabled={disabled} onChange={event => onChange({ ...part, text: event.target.value })} /></label>
    {remove}
  </div>;
  return <div className="featured-part">
    <div className="grid min-w-0 flex-1 gap-2">
      <EntityPicker label={t("Entity")} entities={currentHome.entities} value={part.entity} disabled={disabled}
        onChange={value => onChange({ ...part, entity: value, attribute: "" })} />
      <label className="grid gap-2 text-sm">{t("Attribute (optional)")}
        <Input value={part.attribute} maxLength={200} list={`${id}-attributes`} disabled={disabled || !part.entity} placeholder="entries.0.name"
          onChange={event => onChange({ ...part, attribute: event.target.value })} /></label>
      <datalist id={`${id}-attributes`}>{entity && attributePaths(entity.attributes).map(path => <option key={path} value={path} />)}</datalist>
    </div>
    {remove}
  </div>;
}

/** Customize Today → Today's pick: a draft of the title, picture and lines, saved together so typing never saves half a label. */
export function FeaturedSettings({ disabled }: { disabled: boolean }) {
  const { t, language } = useI18n();
  const { dashboard, setDashboard } = useFamily();
  const { currentHome } = useApp();
  const saved = dashboard.featuredOptions;
  const [draft, setDraft] = useState(saved);
  const [base, setBase] = useState(saved);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  // Another screen's save replaces an untouched draft.
  if (base !== saved) { setBase(saved); if (JSON.stringify(draft) === JSON.stringify(base)) setDraft(saved); }
  const setField = (index: number, field: Field) => setDraft(value => ({ ...value, fields: value.fields.map((item, i) => i === index ? field : item) }));
  const moveField = (index: number, direction: -1 | 1) => setDraft(value => {
    const fields = [...value.fields];
    [fields[index], fields[index + direction]] = [fields[index + direction], fields[index]];
    return { ...value, fields };
  });
  const addPart = (index: number, part: FeaturedPart) => setField(index, { ...draft.fields[index], parts: [...draft.fields[index].parts, part] });
  const save = () => {
    // Unchosen entity parts are left out rather than saved empty.
    const fields = draft.fields.map(field => ({ ...field, parts: field.parts.filter(part => part.type === "text" || part.entity) }));
    if (setDashboard({ featuredOptions: { ...draft, fields } })) setDraft({ ...draft, fields });
  };
  return <fieldset className="featured-settings grid min-w-0 gap-4" disabled={disabled}>
    <label className="grid gap-2 text-sm">{t("Card title")}
      <Input value={draft.title} maxLength={80} placeholder={t("Today’s pick")} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
    <div>
      <EntityPicker label={t("Image (optional)")} entities={currentHome.entities.filter(isFeaturedImage)} value={draft.imageEntity} groupByDevice={false}
        clearLabel={t("No image")} disabled={disabled} describedBy="featured-image-help" onChange={imageEntity => setDraft({ ...draft, imageEntity })} />
      <p id="featured-image-help" className="mt-2 text-sm text-muted-foreground">{t("An image or camera entity, or one with a picture in Home Assistant. Left out when it has no picture.")}</p>
    </div>
    <ol className="grid gap-3" aria-label={t("Lines")}>
      {draft.fields.map((field, index) => {
        const name = t("Line {number}", { number: index + 1 });
        const now = field.parts.map(part => featuredPartText(part, currentHome.entities, language).trim()).filter(Boolean).join(field.separator);
        return <li key={field.id} className="featured-line">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">{name}</h4>
            <div className="flex shrink-0">
              <Button type="button" variant="ghost" size="icon" disabled={disabled || index === 0} aria-label={t("Move {name} earlier", { name })} title={t("Move {name} earlier", { name })} onClick={() => moveField(index, -1)}><ArrowUp aria-hidden="true" /></Button>
              <Button type="button" variant="ghost" size="icon" disabled={disabled || index === draft.fields.length - 1} aria-label={t("Move {name} later", { name })} title={t("Move {name} later", { name })} onClick={() => moveField(index, 1)}><ArrowDown aria-hidden="true" /></Button>
              <Button type="button" variant="ghost" size="icon" disabled={disabled} aria-label={t("Remove {name}", { name })} title={t("Remove {name}", { name })}
                onClick={() => setDraft({ ...draft, fields: draft.fields.filter(item => item.id !== field.id) })}><Trash2 aria-hidden="true" /></Button>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
            <label className="grid gap-2 text-sm">{t("Label (optional)")}
              <Input value={field.label} maxLength={80} onChange={event => setField(index, { ...field, label: event.target.value })} /></label>
            <label className="grid gap-2 text-sm">{t("Separator")}
              <Input value={field.separator} maxLength={10} onChange={event => setField(index, { ...field, separator: event.target.value })} /></label>
          </div>
          {field.parts.map((part, partIndex) => <PartEditor key={partIndex} part={part} disabled={disabled}
            onChange={next => setField(index, { ...field, parts: field.parts.map((item, i) => i === partIndex ? next : item) })}
            onRemove={() => setField(index, { ...field, parts: field.parts.filter((_, i) => i !== partIndex) })} />)}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={disabled || field.parts.length >= 10} onClick={() => addPart(index, { type: "entity", entity: "", attribute: "" })}><Plus aria-hidden="true" />{t("Add entity")}</Button>
            <Button type="button" variant="outline" size="sm" disabled={disabled || field.parts.length >= 10} onClick={() => addPart(index, { type: "text", text: "" })}><Plus aria-hidden="true" />{t("Add text")}</Button>
          </div>
          <p className="text-sm text-muted-foreground">{now ? t("Shows now: {value}", { value: now }) : t("Nothing to show right now.")}</p>
        </li>;
      })}
    </ol>
    <Button type="button" variant="outline" disabled={disabled || draft.fields.length >= 20}
      onClick={() => setDraft({ ...draft, fields: [...draft.fields, { id: newPlannerId(), label: "", separator: " · ", parts: [] }] })}><Plus aria-hidden="true" />{t("Add line")}</Button>
    <p className="text-sm text-muted-foreground">{t("A line without a label is shown large, as the card’s lead. Parts with nothing to show are skipped, and the card hides when nothing has a value.")}</p>
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" disabled={disabled || !changed} onClick={save}>{t("Save card")}</Button>
      <Button type="button" variant="ghost" disabled={disabled || !changed} onClick={() => setDraft(saved)}>{t("Discard changes")}</Button>
      {changed && <span role="status" className="text-sm text-muted-foreground">{t("Unsaved changes")}</span>}
    </div>
  </fieldset>;
}
