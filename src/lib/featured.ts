import type { Entity } from "@/types/api";
import type { FeaturedOptions, FeaturedPart } from "../../shared/configuration";
import { homeAssistantPicturePath } from "../../shared/cameras";
import { available, entityReading } from "./ha-model";
import { createI18n, msg, type Language } from "./i18n";

export const featuredUnsavedTitle = msg("Discard unsaved changes to Today’s pick?");
export const featuredUnsavedDescription = msg("Your changes to Today’s pick are not saved. Keep editing to save them, or discard them and leave.");

/** Reads `entries.0.name` style paths from an entity's attributes; numeric segments index lists. */
export function attributeAt(attributes: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((value, key) => value !== null && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined, attributes);
}

/** Every readable attribute path on an entity, for suggestions in the editor. */
export function attributePaths(attributes: Record<string, unknown>, prefix = "", depth = 0): string[] {
  // ponytail: three levels and twenty list items cover REST sensors like `entries.0.name`; deeper JSON needs a template sensor.
  return Object.entries(attributes).slice(0, 100).flatMap(([key, value]) => {
    const path = prefix + key;
    if (value === null || typeof value !== "object") return [path];
    if (depth >= 3) return [];
    const children = Array.isArray(value) ? Object.fromEntries(value.slice(0, 20).map((item, index) => [index, item])) : value as Record<string, unknown>;
    return [...(Array.isArray(value) && value.every(item => item === null || typeof item !== "object") ? [path] : []), ...attributePaths(children, `${path}.`, depth + 1)];
  });
}

function formatValue(value: unknown, language: Language): string {
  const { number, message } = createI18n(language);
  // ponytail: two decimals suit averages and prices; a template sensor shapes anything else.
  if (typeof value === "number") return Number.isFinite(value) ? number(value, { maximumFractionDigits: 2 }) : "";
  if (typeof value === "boolean") return message(value ? "Yes" : "No");
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(item => formatValue(item, language)).filter(Boolean).join(", ");
  return "";
}

const yesWords = ["true", "yes", "ja", "on"], noWords = ["false", "no", "nei", "off"];
/** A yes/no value, whether Home Assistant reports a boolean or a word such as "Ja" or "off"; undefined for anything else. */
export function yesNoValue(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  const word = typeof value === "string" ? value.trim().toLowerCase() : "";
  return yesWords.includes(word) ? true : noWords.includes(word) ? false : undefined;
}

/** One part's text, or "" when its entity is missing, unavailable or has nothing at that attribute. */
export function featuredPartText(part: FeaturedPart, entities: Entity[], language: Language): string {
  if (part.type === "text") return part.text;
  const entity = entities.find(item => item.preferenceId === part.entity);
  if (!entity) return "";
  const flag = yesNoValue(part.attribute ? attributeAt(entity.attributes, part.attribute) : available(entity) ? entity.state : undefined);
  if (flag !== undefined && (flag ? part.yes : part.no)) return flag ? part.yes : part.no;
  if (part.attribute) return formatValue(attributeAt(entity.attributes, part.attribute), language);
  if (!available(entity) || !entity.state.trim()) return "";
  // Text sensors keep their words as written; numbers and known states use the shared reading rules.
  const plain = ["sensor", "input_text", "text", "input_select", "select"].includes(entity.domain) && !Number.isFinite(Number(entity.state));
  return plain ? entity.stateLabel ?? entity.state : entityReading(entity, language);
}

export function featuredLines(options: FeaturedOptions, entities: Entity[], language: Language) {
  return options.fields.map(field => ({
    id: field.id, label: field.label,
    value: field.parts.map(part => featuredPartText(part, entities, language).trim()).filter(Boolean).join(field.separator),
  })).filter(line => line.value);
}

/** The picture at a web address in an attribute; anything but http(s) is left out. */
function linkedImage(entities: Entity[], link: NonNullable<FeaturedOptions["imageLink"]>) {
  const entity = entities.find(item => item.preferenceId === link.entity);
  const value = entity && attributeAt(entity.attributes, link.attribute);
  return isWebAddress(value) ? value : undefined;
}
export const isWebAddress = (value: unknown): value is string => typeof value === "string" && /^https?:\/\//i.test(value);

// The list position in a path such as `entries.0.name`.
const listItem = /^(.*?)\.\d+(?=\.|$)/;

/** The card's pages: one, or one per item in the longest list its lines read. Every page reads its own item. */
export function featuredPages(options: FeaturedOptions, entities: Entity[], language: Language) {
  const link = options.imageLink;
  const parts = options.fields.flatMap(field => field.parts).flatMap(part => part.type === "entity" ? [part] : []);
  const sources = options.eachItem ? [...parts, ...link ? [link] : []].flatMap(part => {
    const match = listItem.exec(part.attribute);
    if (!match) return [];
    const entity = entities.find(item => item.preferenceId === part.entity);
    const list = entity && attributeAt(entity.attributes, match[1]);
    return [{ length: Array.isArray(list) ? list.length : 0, updated: entity?.lastUpdated }];
  }) : [];
  if (!sources.length) return [{ lines: featuredLines(options, entities, language), image: link ? linkedImage(entities, link) : featuredImageSource(entities, options.imageEntity) }];
  const images = [options.imageEntity, ...options.moreImages];
  // A camera keeps its own timestamp when the list moves up, so the list's change must refresh the picture too.
  const version = encodeURIComponent(sources.map(source => source.updated ?? "").sort().pop()!);
  return Array.from({ length: Math.max(...sources.map(source => source.length)) }, (_, index) => {
    const fields = options.fields.map(field => ({ ...field, parts: field.parts.map(part =>
      part.type === "entity" ? { ...part, attribute: part.attribute.replace(listItem, `$1.${index}`) } : part) }));
    const lines = featuredLines({ ...options, fields }, entities, language);
    if (link) return { lines, image: linkedImage(entities, { ...link, attribute: link.attribute.replace(listItem, `$1.${index}`) }) };
    const image = featuredImageSource(entities, images[index] ?? "");
    return { lines, image: image && `${image}&list=${version}` };
  });
}

/** The list an entity holds in an attribute, such as a REST sensor's `entries`; its items must be objects. */
// shortcut: the first list wins, add a choice when a sensor with several lists needs another one.
export function listAttribute(entity: Entity) {
  return Object.entries(entity.attributes).find(([, value]) => Array.isArray(value) && value.length > 0 && value.every(item => item !== null && typeof item === "object" && !Array.isArray(item)))?.[0];
}

/** The list a card with one page per item reads, or undefined for a card built by hand. */
export function featuredList(options: FeaturedOptions) {
  if (!options.eachItem) return;
  for (const part of [...options.fields.flatMap(field => field.parts), ...options.imageLink ? [{ type: "entity" as const, ...options.imageLink }] : []]) {
    const match = part.type === "entity" && listItem.exec(part.attribute);
    if (match) return { entity: (part as { entity: string }).entity, attribute: match[1] };
  }
}

/** What the list's items can show as lines, with a current value for each. Ids, addresses and nested data are left out. */
export function listFields(entity: Entity, attribute: string) {
  const items = attributeAt(entity.attributes, attribute);
  const fields = new Map<string, unknown>();
  for (const item of Array.isArray(items) ? items : []) for (const [key, value] of Object.entries(item ?? {})) {
    if (/^id$|(Id|_id)$/.test(key) || key.includes(".") || isWebAddress(value) || !["string", "number", "boolean"].includes(typeof value)) continue;
    if (!fields.get(key)) fields.set(key, value);
  }
  return fields;
}

export const listLine = (id: string, entity: string, attribute: string, key: string, label = ""): FeaturedOptions["fields"][number] =>
  ({ id, label, separator: " · ", parts: [{ type: "entity", entity, attribute: `${attribute}.0.${key}`, yes: "", no: "" }] });

/** A ready card for a list: a page per item with its name and, when the items link to one, its picture. */
export function listCard(options: FeaturedOptions, entity: Entity, attribute: string, id: string): FeaturedOptions {
  const keys = [...listFields(entity, attribute).keys()];
  const name = ["name", "title", "summary"].find(key => keys.includes(key)) ?? keys[0];
  const items = attributeAt(entity.attributes, attribute) as Record<string, unknown>[];
  // An item without a picture reports null, so the key's name decides and every value must be an address or empty.
  const image = [...new Set(items.flatMap(item => Object.keys(item)))].find(key => /image|picture|photo|thumb|poster|cover/i.test(key) && items.every(item => item[key] == null || isWebAddress(item[key])));
  return { ...options, eachItem: true, imageEntity: "", moreImages: [],
    imageLink: image ? { entity: entity.preferenceId, attribute: `${attribute}.0.${image}` } : undefined,
    fields: name ? [listLine(id, entity.preferenceId, attribute, name)] : [] };
}

export const isFeaturedImage = (entity: Entity) => ["image", "camera"].includes(entity.domain) || !!homeAssistantPicturePath(entity.attributes.entity_picture);

/** The proxied picture for an image or camera entity, or an entity whose own picture comes from Home Assistant. */
export function featuredImageSource(entities: Entity[], preferenceId: string) {
  const entity = preferenceId ? entities.find(item => item.preferenceId === preferenceId) : undefined;
  if (!entity || !available(entity)) return;
  const version = `?v=${encodeURIComponent(entity.lastUpdated ?? entity.state)}`;
  if (entity.domain === "image") return `/api/image_proxy/${encodeURIComponent(entity.entityId)}${version}`;
  if (entity.domain === "camera") return `/api/camera_proxy/${encodeURIComponent(entity.entityId)}${version}`;
  const path = homeAssistantPicturePath(entity.attributes.entity_picture);
  return path && path + version;
}
