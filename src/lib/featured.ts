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
