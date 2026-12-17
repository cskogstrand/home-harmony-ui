import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { IconPickerDialog, PlannerIcon } from "@/components/ShoppingListIcon";
import { todaySectionIcons } from "@/lib/today-sections";
import { useApp } from "@/contexts/AppContext";
import { newPlannerId, useFamily } from "@/contexts/FamilyContext";
import { useI18n } from "@/hooks/use-i18n";
import { attributeAt, attributePaths, featuredList, featuredPartText, yesNoValue, featuredUnsavedDescription, featuredUnsavedTitle, isFeaturedImage, isWebAddress, listAttribute, listCard, listFields, listLine } from "@/lib/featured";
import { EntityPicker } from "@/components/EntityPicker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { UnsavedChangesGuard } from "@/components/common/UnsavedChangesGuard";
import "./featured-today.css";
import type { FeaturedOptions, FeaturedPart } from "../../shared/configuration";

type Field = FeaturedOptions["fields"][number];

const swap = <T,>(list: T[], index: number, direction: -1 | 1) => {
  const next = [...list];
  [next[index], next[index + direction]] = [next[index + direction], next[index]];
  return next;
};

/** `productName` and `product_name` read as "Product name"; names the catalogue knows are translated. */
const keyLabel = (key: string) => {
  const words = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const linkKey = (link: NonNullable<FeaturedOptions["imageLink"]>) => `${link.entity} ${link.attribute}`;

function PartEditor({ part, number, count, onChange, onMove, onRemove, disabled }: { part: FeaturedPart; number: number; count: number; onChange: (part: FeaturedPart) => void; onMove: (direction: -1 | 1) => void; onRemove: () => void; disabled: boolean }) {
  const { t, language } = useI18n();
  const { currentHome } = useApp();
  const entity = part.type === "entity" ? currentHome.entities.find(item => item.preferenceId === part.entity) : undefined;
  // A saved path the entity does not report today (an empty list, say) stays selectable until it is changed.
  const paths = entity ? attributePaths(entity.attributes) : [];
  const missing = part.type === "entity" && !!part.attribute && !paths.includes(part.attribute);
  const yesNo = part.type === "entity" && !!entity && yesNoValue(part.attribute ? attributeAt(entity.attributes, part.attribute) : entity.state) !== undefined;
  const name = t("Part {number}", { number });
  const now = part.type === "entity" ? featuredPartText(part, currentHome.entities, language).trim() : "";
  return <li className="featured-part" aria-label={name}>
    <div className="featured-part-heading">
      <span className="featured-part-number" aria-hidden="true">{number}</span>
      <span className="featured-part-kind">{t(part.type === "text" ? "Free text" : "Entity")}</span>
      {now && <span className="featured-part-now">{now}</span>}
      <span className="ml-auto flex shrink-0">
        {count > 1 && <>
          <Button type="button" variant="ghost" size="icon" disabled={disabled || number === 1} aria-label={t("Move {name} earlier", { name })} title={t("Move {name} earlier", { name })} onClick={() => onMove(-1)}><ArrowUp aria-hidden="true" /></Button>
          <Button type="button" variant="ghost" size="icon" disabled={disabled || number === count} aria-label={t("Move {name} later", { name })} title={t("Move {name} later", { name })} onClick={() => onMove(1)}><ArrowDown aria-hidden="true" /></Button>
        </>}
        <Button type="button" variant="ghost" size="icon" disabled={disabled} aria-label={t("Remove {name}", { name })} title={t("Remove {name}", { name })} onClick={onRemove}><X aria-hidden="true" /></Button>
      </span>
    </div>
    {part.type === "text" ? <label className="grid gap-2 text-sm"><span className="sr-only">{t("Free text")}</span>
      <Input value={part.text} maxLength={500} disabled={disabled} aria-label={t("Free text")} onChange={event => onChange({ ...part, text: event.target.value })} /></label>
      : <div className="featured-part-fields">
        <EntityPicker label={t("Entity")} entities={currentHome.entities} value={part.entity} disabled={disabled}
          onChange={value => onChange({ ...part, entity: value, attribute: "", yes: "", no: "" })} />
        <label className="grid gap-2 text-sm">{t("Attribute (optional)")}
          <select className="min-h-12 w-full min-w-0 rounded-lg border border-input bg-background p-2" value={part.attribute} disabled={disabled || !part.entity}
            onChange={event => onChange({ ...part, attribute: event.target.value, yes: "", no: "" })}>
            {[["", t("Entity state")] as const, ...paths.map(path => [path, path] as const)].map(([path, label]) => {
              // Each choice shows what it reads now, so the right list item is easy to find.
              const now = featuredPartText({ ...part, attribute: path, yes: "", no: "" }, currentHome.entities, language).trim();
              return <option key={path} value={path}>{now ? `${label} · ${now.length > 40 ? `${now.slice(0, 39)}…` : now}` : label}</option>;
            })}
            {missing && <option value={part.attribute}>{t("{attribute} (not reported now)", { attribute: part.attribute })}</option>}
          </select></label>
        {/* A yes/no value (true/false, or a word such as "Ja") can say what it means, such as "With sugar" and "Sugar-free". */}
        {(yesNo || part.yes || part.no) && <div className="featured-part-yesno">
          <label className="grid gap-2 text-sm">{t("Text for Yes")}
            <Input value={part.yes} maxLength={80} placeholder={t("Yes")} disabled={disabled} onChange={event => onChange({ ...part, yes: event.target.value })} /></label>
          <label className="grid gap-2 text-sm">{t("Text for No")}
            <Input value={part.no} maxLength={80} placeholder={t("No")} disabled={disabled} onChange={event => onChange({ ...part, no: event.target.value })} /></label>
        </div>}
      </div>}
  </li>;
}

/** Customize Today → Today's pick: a draft of the title, picture and lines, saved together so typing never saves half a label. */
export function FeaturedSettings({ disabled, onDirtyChange }: { disabled: boolean; onDirtyChange?: (dirty: boolean) => void }) {
  const { t, message, language } = useI18n();
  const { dashboard, setDashboard } = useFamily();
  const { currentHome } = useApp();
  const saved = dashboard.featuredOptions;
  const [draft, setDraft] = useState(saved);
  const [base, setBase] = useState(saved);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  // Customize Today asks before closing over an unsaved card; unmounting drops the draft, so it is clean again.
  useEffect(() => { onDirtyChange?.(changed); }, [changed, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  // Another screen's save replaces an untouched draft.
  if (base !== saved) { setBase(saved); if (JSON.stringify(draft) === JSON.stringify(base)) setDraft(saved); }
  const images = currentHome.entities.filter(isFeaturedImage);
  // Attributes that hold a web address now, on the entities the lines read; the saved choice stays even when its list is empty.
  const lineEntities = new Set(draft.fields.flatMap(field => field.parts).flatMap(part => part.type === "entity" ? [part.entity] : []));
  const linkChoices = currentHome.entities.filter(entity => lineEntities.has(entity.preferenceId)).flatMap(entity =>
    attributePaths(entity.attributes).filter(path => isWebAddress(attributeAt(entity.attributes, path))).map(attribute => ({ entity: entity.preferenceId, attribute })));
  for (const link of [saved.imageLink, draft.imageLink]) if (link && !linkChoices.some(choice => linkKey(choice) === linkKey(link))) linkChoices.push(link);
  const list = featuredList(draft);
  const [detailsOpen, setDetailsOpen] = useState(!list);
  const listEntity = list && currentHome.entities.find(entity => entity.preferenceId === list.entity);
  const choices = list && listEntity ? [...listFields(listEntity, list.attribute)] : [];
  const shows = (key: string) => (part: FeaturedPart) => part.type === "entity" && part.entity === list?.entity && part.attribute === `${list.attribute}.0.${key}`;
  const chooseList = (id: string) => {
    const entity = currentHome.entities.find(item => item.preferenceId === id);
    const attribute = entity && listAttribute(entity);
    // Choosing the same sensor again keeps the lines already made for it.
    if (!attribute || id === list?.entity) return;
    setDraft(listCard(draft, entity, attribute, newPlannerId()));
    setDetailsOpen(false);
  };
  const toggleKey = (key: string, on: boolean) => list && setDraft({ ...draft, fields: on
    ? [...draft.fields, listLine(newPlannerId(), list.entity, list.attribute, key, draft.fields.length ? message(keyLabel(key)) : "")]
    : draft.fields.map(field => ({ ...field, parts: field.parts.filter(part => !shows(key)(part)) })).filter((field, index) => field.parts.length || !draft.fields[index].parts.length) });
  const setField = (index: number, field: Field) => setDraft(value => ({ ...value, fields: value.fields.map((item, i) => i === index ? field : item) }));
  const moveField = (index: number, direction: -1 | 1) => setDraft(value => ({ ...value, fields: swap(value.fields, index, direction) }));
  const addPart = (index: number, part: FeaturedPart) => setField(index, { ...draft.fields[index], parts: [...draft.fields[index].parts, part] });
  const save = () => {
    // Unchosen entity parts are left out rather than saved empty.
    const fields = draft.fields.map(field => ({ ...field, parts: field.parts.filter(part => part.type === "text" || part.entity) }));
    // A blank image in the middle keeps the later pages' pictures in place; blanks at the end are dropped.
    const moreImages = [...draft.moreImages];
    while (moreImages.length && !moreImages[moreImages.length - 1]) moreImages.pop();
    const next = { ...draft, fields, moreImages };
    if (setDashboard({ featuredOptions: next })) setDraft(next);
  };
  return <fieldset className="featured-settings grid min-w-0 gap-4" disabled={disabled}>
    <label className="grid gap-2 text-sm">{t("Card title")}
      <Input value={draft.title} maxLength={80} placeholder={t("Today’s pick")} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
    <IconPickerDialog heading={t("Choose icon for {name}", { name: draft.title || t("Today’s pick") })} value={draft.icon} disabled={disabled} clearable
      onChange={icon => { setDraft({ ...draft, icon }); return true; }}>
      <Button type="button" variant="outline" className="justify-self-start" disabled={disabled}>
        {draft.icon ? <PlannerIcon icon={draft.icon} aria-hidden="true" /> : <todaySectionIcons.featured aria-hidden="true" />}{t("Choose icon")}
      </Button>
    </IconPickerDialog>
    <div className="grid gap-2">
      <EntityPicker label={t("Fill from a list (optional)")} entities={currentHome.entities.filter(entity => entity.preferenceId === list?.entity || listAttribute(entity))} value={list?.entity ?? ""}
        groupByDevice={false} disabled={disabled} describedBy="featured-list-help" onChange={chooseList} />
      <p id="featured-list-help" className="text-sm text-muted-foreground">{t("Choose a sensor with a list, and the card gets one page per item with its name and picture. This replaces the lines below. The list needs at least one item now to be offered.")}</p>
    </div>
    {choices.length > 0 && <fieldset className="grid gap-1"><legend className="mb-1 text-sm">{t("Show on each page")}</legend>
      {choices.map(([key, value]) => <label key={key} className="flex min-h-12 cursor-pointer items-center gap-3 text-sm">
        <Checkbox className="featured-list-check" checked={draft.fields.some(field => field.parts.some(shows(key)))} disabled={disabled || draft.fields.length >= 20 && !draft.fields.some(field => field.parts.some(shows(key)))}
          onCheckedChange={on => toggleKey(key, on === true)} />
        <span className="min-w-0 truncate">{message(keyLabel(key))}<span className="text-muted-foreground"> · {typeof value === "boolean" ? t(value ? "Yes" : "No") : String(value)}</span></span>
      </label>)}
    </fieldset>}
    <details open={detailsOpen} onToggle={event => setDetailsOpen(event.currentTarget.open)}>
    <summary className="settings-disclosure">{t("Lines and pictures")}</summary>
    <div className="mt-3 grid gap-4">
    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4 text-sm">
      <span>{t("One page per list item")}<span className="block text-muted-foreground">{t("Swipe between the items in a list attribute. Build the lines from the first item, such as entries.0.name; every page reads its own item.")}</span></span>
      <Switch checked={draft.eachItem} disabled={disabled} onCheckedChange={eachItem => setDraft({ ...draft, eachItem })} />
    </label>
    {linkChoices.length > 0 && <label className="grid gap-2 text-sm">{t("Image from an attribute (optional)")}
      <select className="min-h-12 w-full min-w-0 rounded-lg border border-input bg-background p-2" value={draft.imageLink ? linkKey(draft.imageLink) : ""} disabled={disabled}
        onChange={event => setDraft({ ...draft, imageLink: linkChoices.find(link => linkKey(link) === event.target.value) })}>
        <option value="">{t("Choose an entity instead")}</option>
        {linkChoices.map(link => <option key={linkKey(link)} value={linkKey(link)}>{link.attribute} · {currentHome.entities.find(entity => entity.preferenceId === link.entity)?.name ?? link.entity}</option>)}
      </select>
      <span className="text-muted-foreground">{t("A web address in an attribute, such as entries.0.image. This screen must be able to reach the address.")}</span></label>}
    <div>
      {!draft.imageLink && <>
      <EntityPicker label={t(draft.eachItem ? "Image for page {number} (optional)" : "Image (optional)", { number: 1 })} entities={images} value={draft.imageEntity} groupByDevice={false}
        clearLabel={t("No image")} disabled={disabled} describedBy="featured-image-help" onChange={imageEntity => setDraft({ ...draft, imageEntity })} />
      <p id="featured-image-help" className="mt-2 text-sm text-muted-foreground">{t("An image or camera entity, or one with a picture in Home Assistant. Left out when it has no picture.")}</p>
      {draft.eachItem && <div className="mt-3 grid gap-3">
        {draft.moreImages.map((image, index) => <EntityPicker key={index} label={t("Image for page {number} (optional)", { number: index + 2 })} entities={images} value={image} groupByDevice={false}
          clearLabel={t("No image")} disabled={disabled} onChange={value => setDraft({ ...draft, moreImages: draft.moreImages.map((item, i) => i === index ? value : item) })} />)}
        <Button type="button" variant="outline" className="justify-self-start" disabled={disabled || draft.moreImages.length >= 49}
          onClick={() => setDraft({ ...draft, moreImages: [...draft.moreImages, ""] })}><Plus aria-hidden="true" />{t("Add image")}</Button>
      </div>}
      </>}
      {(draft.imageLink || draft.imageEntity || draft.eachItem && draft.moreImages.some(Boolean)) && <label className="mt-2 flex min-h-12 cursor-pointer items-center justify-between gap-4 text-sm">
        <span>{t("Crop the frame to the picture")}<span className="block text-muted-foreground">{t("Leaves out the empty bands beside portrait or wide pictures.")}</span></span>
        <Switch checked={draft.cropImage} disabled={disabled} onCheckedChange={cropImage => setDraft({ ...draft, cropImage })} />
      </label>}
    </div>
    <ol className="grid gap-3" aria-label={t("Lines")}>
      {draft.fields.map((field, index) => {
        const name = t("Line {number}", { number: index + 1 });
        const lastEntity = field.parts.flatMap(part => part.type === "entity" && part.entity ? [part.entity] : []).pop();
        const now = field.parts.map(part => featuredPartText(part, currentHome.entities, language).trim()).filter(Boolean).join(field.separator);
        return <li key={field.id} className="featured-line" aria-labelledby={`${field.id}-name`}>
          <div className="featured-line-heading">
            <div className="min-w-0">
              <h4 id={`${field.id}-name`} className="featured-line-name">{field.label ? `${name} · ${field.label}` : name}</h4>
              <p className="featured-line-preview">{now || t("Nothing to show right now.")}</p>
            </div>
            <div className="flex shrink-0">
              <Button type="button" variant="ghost" size="icon" disabled={disabled || index === 0} aria-label={t("Move {name} earlier", { name })} title={t("Move {name} earlier", { name })} onClick={() => moveField(index, -1)}><ArrowUp aria-hidden="true" /></Button>
              <Button type="button" variant="ghost" size="icon" disabled={disabled || index === draft.fields.length - 1} aria-label={t("Move {name} later", { name })} title={t("Move {name} later", { name })} onClick={() => moveField(index, 1)}><ArrowDown aria-hidden="true" /></Button>
              <Button type="button" variant="ghost" size="icon" disabled={disabled} aria-label={t("Remove {name}", { name })} title={t("Remove {name}", { name })}
                onClick={() => setDraft({ ...draft, fields: draft.fields.filter(item => item.id !== field.id) })}><Trash2 aria-hidden="true" /></Button>
            </div>
          </div>
          <div className="featured-line-settings">
            <label className="grid gap-2 text-sm">{t("Label (optional)")}
              <Input value={field.label} maxLength={80} onChange={event => setField(index, { ...field, label: event.target.value })} /></label>
            <label className="grid gap-2 text-sm">{t("Separator")}
              <Input value={field.separator} maxLength={10} onChange={event => setField(index, { ...field, separator: event.target.value })} /></label>
          </div>
          {field.parts.length > 0 && <ol className="featured-parts" aria-label={t("Parts of {name}", { name })}>
            {field.parts.map((part, partIndex) => <PartEditor key={partIndex} part={part} number={partIndex + 1} count={field.parts.length} disabled={disabled}
              onMove={direction => setField(index, { ...field, parts: swap(field.parts, partIndex, direction) })}
              onChange={next => setField(index, { ...field, parts: field.parts.map((item, i) => i === partIndex ? next : item) })}
              onRemove={() => setField(index, { ...field, parts: field.parts.filter((_, i) => i !== partIndex) })} />)}
          </ol>}
          <div className="featured-line-add">
            <Button type="button" variant="ghost" size="sm" disabled={disabled || field.parts.length >= 10} onClick={() => addPart(index, { type: "entity", entity: "", attribute: "", yes: "", no: "" })}><Plus aria-hidden="true" />{t("Add entity")}</Button>
            {/* Another reading from the line's last chosen entity, such as one more attribute of the same sensor. */}
            {lastEntity && <Button type="button" variant="ghost" size="sm" disabled={disabled || field.parts.length >= 10}
              onClick={() => addPart(index, { type: "entity", entity: lastEntity, attribute: "", yes: "", no: "" })}><Plus aria-hidden="true" />{t("Add attribute")}</Button>}
            <Button type="button" variant="ghost" size="sm" disabled={disabled || field.parts.length >= 10} onClick={() => addPart(index, { type: "text", text: "" })}><Plus aria-hidden="true" />{t("Add text")}</Button>
          </div>
        </li>;
      })}
    </ol>
    <Button type="button" variant="outline" disabled={disabled || draft.fields.length >= 20}
      onClick={() => setDraft({ ...draft, fields: [...draft.fields, { id: newPlannerId(), label: "", separator: " · ", parts: [] }] })}><Plus aria-hidden="true" />{t("Add line")}</Button>
    <p className="text-sm text-muted-foreground">{t("An unlabelled first line is the card’s lead. Parts with nothing to show are skipped, and the card hides when nothing has a value.")}</p>
    </div></details>
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" disabled={disabled || !changed} onClick={save}>{t("Save card")}</Button>
      <Button type="button" variant="ghost" disabled={disabled || !changed} onClick={() => setDraft(saved)}>{t("Discard changes")}</Button>
      {changed && <span role="status" className="text-sm text-muted-foreground">{t("Unsaved changes")}</span>}
    </div>
    <UnsavedChangesGuard dirty={changed} title={featuredUnsavedTitle} description={featuredUnsavedDescription} onDiscard={() => setDraft(saved)} />
  </fieldset>;
}
