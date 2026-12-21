import { z } from "zod";
import { settingsRecord } from "./settings-record.ts";
import { notificationSettingsSchema } from "./notifications.ts";
import { cameraSettingsSchema } from "./cameras.ts";

export const MAX_CONFIG_BYTES = 2 * 1024 * 1024;
export const defaultModalGlass = { modalTransparency: 70, modalBlur: 20, modalSaturation: 150, modalDimming: 20 };
export const artworkSchema = z.enum(["none", "fjord", "garden", "sunroom", "paper", "aurora", "harbor", "birch", "atlas", "pottery", "meadow", "weave"]);
export type Artwork = z.infer<typeof artworkSchema>;
export function isPlannerDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
export const memberSchema = z.string().min(1).max(512);
export const memberColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const keySchema = memberSchema.refine(value => !["__proto__", "constructor", "prototype"].includes(value));
const dateSchema = z.string().refine(isPlannerDate);
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const eventSchema = z.object({
  id: memberSchema, title: z.string().trim().min(1).max(100), date: dateSchema,
  time: timeSchema, endTime: timeSchema.optional(), member: memberSchema,
  location: z.string().max(150), note: z.string().max(200),
}).strict().refine(event => !event.endTime || event.endTime > event.time);
export const itemSchema = z.object({
  id: memberSchema, text: z.string().trim().min(1).max(120),
  kind: z.enum(["daily", "shopping", "tasks"]), member: memberSchema,
  done: z.boolean(), completedOn: z.union([dateSchema, z.literal("")]).optional(),
}).strict();
export const calendarSettingsSchema = z.object({
  view: z.enum(["people", "week"]), startDay: z.enum(["today", "monday"]),
}).strict();
const imageUrl = z.string().max(4096).refine(value => {
  if (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")) return true;
  try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; }
});
const timetableRoleSchema = z.enum(["events", "message", "closures", "hours", "popupActivities", "popupMeetings", "popupHours", "popupClosures", "popupMessages"]);
const timetableWeekRoles = { popupActivities: "events", popupMeetings: "events", popupHours: "hours", popupClosures: "closures", popupMessages: "message" } as const;
const timetableRolesSchema = z.union([
  z.enum(["events", "message", "closures", "hours"]).transform(role => [role]),
  z.array(z.union([timetableRoleSchema, z.literal("popup")])).min(1).max(10).refine(roles => new Set(roles).size === roles.length),
]).transform((roles: (z.infer<typeof timetableRoleSchema> | "popup")[]) => {
  if (!roles.includes("popup")) return roles;
  const popupRole = roles.includes("closures") ? "popupClosures" : roles.includes("hours") ? "popupHours" : roles.includes("message") ? "popupMessages" : "popupActivities";
  return [...new Set([...roles.filter(role => role !== "popup"), popupRole])];
}).pipe(z.array(timetableRoleSchema));
export const timetableSettingsSchema = z.object({
  type: z.enum(["images", "calendar"]).default("images"),
  education: z.enum(["school", "kindergarten"]).default("school"),
  calendars: settingsRecord(keySchema, timetableRolesSchema).default({}).transform(calendars => {
    const hasSections = Object.values(calendars).some(roles => roles.some(role => role in timetableWeekRoles));
    return Object.fromEntries(Object.entries(calendars).flatMap(([id, roles]) => {
      // School selections lead; older week-only configurations inherit matching sections.
      const sections = hasSections ? roles.filter((role): role is keyof typeof timetableWeekRoles => role in timetableWeekRoles)
        : roles.map(role => role === "events" ? "popupActivities" : role === "message" ? "popupMessages" : role === "closures" ? "popupClosures" : "popupHours");
      return sections.length ? [[id, [...new Set(sections.flatMap(role => [timetableWeekRoles[role], role]))]]] : [];
    }));
  }),
}).strict();
export type TimetableSettings = z.infer<typeof timetableSettingsSchema>;
export const cardDensitySchema = z.enum(["supercompact", "compact", "original"]);
export type CardDensity = z.infer<typeof cardDensitySchema>;
export const deviceCardSchema = z.object({
  id: memberSchema,
  type: z.enum(["light", "climate", "cover", "media_player", "lock", "vacuum", "switch", "fan", "humidifier", "water_heater", "alarm_control_panel", "siren", "valve", "camera", "remote", "image", "lawn_mower", "printer_3d", "sensor", "air_quality", "binary_sensor", "weather", "event", "presence", "scene", "script", "automation", "timer", "counter", "number", "select", "text", "datetime", "button", "calendar", "todo", "update", "voice", "ai_task", "notify"]),
  title: z.string().trim().max(100).default(""),
  mainEntity: memberSchema,
  linkedEntities: z.array(memberSchema).max(100).default([]),
  group: z.string().trim().max(80).default(""),
  density: cardDensitySchema.default("supercompact"),
  illustrated: z.boolean().optional(),
}).strict().refine(card => new Set([card.mainEntity, ...card.linkedEntities]).size === card.linkedEntities.length + 1, "Choose each entity only once per card.");
export type DeviceCardSettings = z.infer<typeof deviceCardSchema>;
export const smartHomeSchema = z.object({
  layout: z.array(deviceCardSchema).max(500).default([])
    .refine(cards => new Set(cards.map(card => card.id)).size === cards.length, "Card IDs must be unique."),
// Retired visibility fields are discarded; no old layout is inferred from discovery.
}).strip();
export const shoppingListIcons = [
  "basket", "groceries", "household", "hardware", "clothing", "pharmacy", "pets", "baby",
  "christmas", "christmas-soda", "gifts", "easter", "birthday", "party", "new-year", "constitution-day", "halloween", "valentine",
  "baking", "bakery", "vegetables", "seafood", "meat", "dairy", "coffee", "drinks", "sweets", "barbecue", "picnic",
  "garden", "plants", "flowers", "renovation", "furniture", "cleaning", "electronics", "moving", "car",
  "cabin", "camping", "travel", "hiking", "boating", "cycling", "winter-sports", "sports", "crafts", "sewing", "school", "gaming", "music",
] as const;
export type PlannerIcon = typeof shoppingListIcons[number];
export const todoDisplaySchema = z.object({
  quickItems: z.array(z.string().trim().min(1).max(120)).max(30)
    .refine(items => new Set(items.map(item => item.toLowerCase())).size === items.length).optional(),
  shoppingIcon: z.enum(shoppingListIcons).optional(),
  completed: z.enum(["inline", "under", "collapsed", "hide"]).default("collapsed"),
  sort: z.enum(["home-assistant", "alphabetical", "due-date"]).default("home-assistant"),
  showDetails: z.boolean().default(true),
  showDueDate: z.boolean().default(true),
  celebrate: z.boolean().default(false),
  celebrateFinal: z.boolean().default(false),
}).strict();
export type TodoDisplay = z.infer<typeof todoDisplaySchema>;
export const defaultTodoDisplay = todoDisplaySchema.parse({});
const plannerSections = ["morningSummary", "wasteCollection", "nextPlan", "day", "week", "daily", "shopping", "homework", "school", "home"] as const;
/** Event types the owner can hide from Latest events and the activity log. People coming and going have their own opt-in. */
export const activityCategories = ["openings", "locks", "alarm", "appliances", "robots", "doorbells", "cameras", "other"] as const;
export type ActivityCategory = typeof activityCategories[number];
export const dashboardSections = [...plannerSections, "recentActivity", "homeStatus", "featured"] as const;
export type DashboardSection = typeof dashboardSections[number];
export const dashboardWidths = ["full", "half"] as const;
export type DashboardWidth = typeof dashboardWidths[number];
/** Sections that always span the board: person columns, the seven-day week table and school's side-by-side timetables. */
export const fullWidthSections = ["day", "week", "school"] as const satisfies readonly DashboardSection[];
/** Defaults reproduce the earlier board, where adjacent list panels already sat side by side. */
export const defaultDashboardWidths: Partial<Record<DashboardSection, DashboardWidth>> = { daily: "half", shopping: "half", homework: "half" };
/** List-like sections that can fill the wall's free space by showing more rows. */
export const fillSections = ["recentActivity", "daily", "shopping", "homework"] as const satisfies readonly DashboardSection[];
export type FillSection = typeof fillSections[number];
// Every Today section has card artwork (see src/lib/today-sections.ts), plus Calendar and Family tasks outside Today.
export const plannerArtworkSchema = z.enum([...dashboardSections, "calendar", "tasks"]);
export type PlannerArtwork = z.infer<typeof plannerArtworkSchema>;
const dashboardHomeworkSchema = z.object({
  period: z.enum(["through-today", "through-tomorrow", "today", "tomorrow", "all"]).default("through-today"),
  includeUndated: z.boolean().default(true),
  showCompleted: z.boolean().default(false),
  action: z.enum(["check", "lists", "school"]).default("check"),
}).strict();
export type DashboardHomeworkOptions = z.infer<typeof dashboardHomeworkSchema>;
// Today's pick: a named card built from the owner's own Home Assistant entities. Each line joins its parts (an entity's state or
// attribute, or free text) with the line's separator; a line without a label is shown as a lead line.
const featuredPartSchema = z.discriminatedUnion("type", [
  // `yes` and `no` reword a true/false attribute, such as "Sugar-free" for a false sugar flag; empty keeps Yes or No.
  z.object({ type: z.literal("entity"), entity: memberSchema, attribute: z.string().trim().max(200).default(""), yes: z.string().max(80).default(""), no: z.string().max(80).default("") }).strict(),
  z.object({ type: z.literal("text"), text: z.string().max(500) }).strict(),
]);
export type FeaturedPart = z.infer<typeof featuredPartSchema>;
const featuredSchema = z.object({
  title: z.string().trim().max(80).default(""),
  icon: z.enum(shoppingListIcons).optional(),
  imageEntity: z.union([memberSchema, z.literal("")]).default(""),
  // One page per item in the list the lines read (`entries.0.name`); `moreImages` are the pictures for page two onwards, "" for none.
  eachItem: z.boolean().default(false),
  moreImages: z.array(z.union([memberSchema, z.literal("")])).max(49).default([]),
  // A web address in an attribute (`entries.0.image`) is the picture instead of the image entities, one per page.
  imageLink: z.object({ entity: memberSchema, attribute: z.string().trim().min(1).max(200) }).strict().optional(),
  // The frame takes the picture's own shape (no empty bands beside a portrait picture) instead of the card's width.
  cropImage: z.boolean().default(true),
  fields: z.array(z.object({
    id: memberSchema,
    label: z.string().trim().max(80).default(""),
    separator: z.string().max(10).default(" · "),
    parts: z.array(featuredPartSchema).max(10).default([]),
  }).strict()).max(20).refine(fields => new Set(fields.map(field => field.id)).size === fields.length).default([]),
}).strict();
export type FeaturedOptions = z.infer<typeof featuredSchema>;
const plannerObjectSchema = z.object({
  cameras: cameraSettingsSchema.prefault({}),
  notifications: notificationSettingsSchema.prefault({}),
  language: z.enum(["en", "nb"]).default("en"),
  timetables: settingsRecord(keySchema, z.array(imageUrl).max(100)),
  timetableEnabled: settingsRecord(keySchema, z.boolean()).default({}),
  timetableSettings: settingsRecord(keySchema, timetableSettingsSchema).default({}),
  calendar: calendarSettingsSchema.default({ view: "week", startDay: "today" }),
  dashboard: z.object({
    order: z.array(z.enum(dashboardSections)).max(dashboardSections.length).default([])
      .refine(order => new Set(order).size === order.length, "Dashboard sections must be unique.")
      .transform(order => [...order, ...dashboardSections.filter(section => !order.includes(section))]),
    morningSummary: z.boolean().default(true),
    hideMorningSummaryContent: z.boolean().default(false),
    daySummaryPlayback: z.boolean().default(false),
    wasteCollection: z.boolean().default(false),
    nextPlan: z.boolean().default(true),
    hideNextPlanDescription: z.boolean().default(false),
    nextPlanDays: z.union([z.literal("auto"), z.number().int().min(0).max(90)]).default("auto"),
    day: z.boolean().default(true),
    showTomorrow: z.boolean().default(false),
    week: z.boolean().default(true),
    daily: z.boolean().default(true),
    shopping: z.boolean().default(true),
    homework: z.boolean().default(false),
    homeworkOptions: dashboardHomeworkSchema.prefault({}),
    school: z.boolean().default(true),
    home: z.boolean().default(true),
    homeStatus: z.boolean().default(false),
    // Latest events on Today, off until the owner adds it; sources and privacy follow `activity` below.
    recentActivity: z.boolean().default(false),
    featured: z.boolean().default(false),
    featuredOptions: featuredSchema.prefault({}),
    // Two card heights: a larger picture, and at half width up to two half sections stack beside it.
    featuredHeight: z.union([z.literal(1), z.literal(2)]).default(1),
    statusSources: z.array(memberSchema).max(500).refine(ids => new Set(ids).size === ids.length).optional(),
    // Only the owner's explicit width choices; a missing key uses defaultDashboardWidths, then full.
    widths: settingsRecord(z.enum(dashboardSections), z.enum(dashboardWidths)).default({}),
    // One section that fills the large wall's free space, or none.
    fill: z.union([z.enum(fillSections), z.literal("")]).default(""),
  }).strict().prefault({}),
  homeEntities: z.array(memberSchema).optional(),
  homeEntityGroups: settingsRecord(keySchema, z.string().trim().max(80)).default({}),
  homeGroups: z.array(z.string().trim().min(1).max(80)).default([]),
  smartHome: smartHomeSchema.prefault({}),
  // Latest events on Smart home. Omitted sources follow the suggested defaults; people stay out unless opted in.
  // Hidden event types stay out of the panel and the activity log; an older file hides none.
  activity: z.object({
    panel: z.boolean().default(true),
    people: z.boolean().default(false),
    hidden: z.array(z.enum(activityCategories)).refine(kinds => new Set(kinds).size === kinds.length).default([]),
    sources: z.array(memberSchema).max(500).refine(ids => new Set(ids).size === ids.length).optional(),
  }).strict().prefault({}),
  // Ask the house: off until the owner turns it on. An empty agent uses Home Assistant's default agent.
  assist: z.object({
    enabled: z.boolean().default(false),
    agentId: z.string().max(255).regex(/^[A-Za-z0-9_.-]*$/).default(""),
  }).strict().prefault({}),
  memberOrder: z.array(memberSchema).default([]),
  memberColors: settingsRecord(keySchema, memberColorSchema).default({}),
  hiddenMembers: z.array(memberSchema).default([]),
  appearance: z.object({
    theme: z.enum(["light", "dark"]),
    colorPalette: z.enum(["pearl", "sage", "sand", "dusk", "mist", "rose", "olive", "clay", "lavender", "seafoam", "honey", "slate"]).default("pearl"),
    artwork: artworkSchema.default("none"),
    plannerArtwork: settingsRecord(plannerArtworkSchema, z.boolean()).default({}),
    compactMode: z.boolean(),
    darkTimetables: z.boolean().default(false),
    modalTransparency: z.number().int().min(0).max(85).default(defaultModalGlass.modalTransparency),
    modalBlur: z.number().int().min(8).max(48).default(defaultModalGlass.modalBlur),
    modalSaturation: z.number().int().min(100).max(200).default(defaultModalGlass.modalSaturation),
    modalDimming: z.number().int().min(0).max(60).default(defaultModalGlass.modalDimming),
  }).strict().prefault({ theme: "dark", compactMode: false }),
  selectedAlarm: z.union([memberSchema, z.literal("")]).default(""),
  morningSummaryEntity: z.union([memberSchema, z.literal("")]).default("sensor.afterglow_morning_summary"),
  morningSummaryScript: z.union([memberSchema, z.literal("")]).default("script.morning_summary_voice"),
  morningSummaryPlaybackEntity: z.union([memberSchema, z.literal("")]).default(""),
  vehicles: z.array(z.object({ id: memberSchema, name: memberSchema, imageEntity: memberSchema.optional(), addressEntity: memberSchema.optional(), commandVehicleId: memberSchema.optional() }).strict()).max(100).default([])
    .refine(cars => new Set(cars.map(car => car.id)).size === cars.length, "Choose each vehicle only once."),
  energyMeters: z.array(memberSchema).max(3).refine(ids => new Set(ids).size === ids.length).default([]),
  electricityPriceEntity: z.union([memberSchema, z.literal("")]).default(""),
  weatherEntity: z.union([memberSchema, z.literal("")]).default(""),
  wasteCalendarEntity: z.union([memberSchema, z.literal("")]).default(""),
  wasteCollectionDays: z.number().int().min(0).max(90).default(7),
  weatherTemperatureEntity: z.union([memberSchema, z.literal("")]).default(""),
  weatherPlacement: z.object({ today: z.boolean().default(true), header: z.boolean().default(false) }).strict().prefault({}),
  calendarMembers: settingsRecord(keySchema, memberSchema).default({}),
  // Optional marker on a calendar's events, from the shopping list icon set. Kept when a calendar is unlinked, so re-adding restores it.
  calendarIcons: settingsRecord(keySchema, z.enum(shoppingListIcons)).default({}),
  // Optional short labels, such as a locker room, on a person's timed calendar events: person → sensor with an `entries` list.
  eventLabelEntities: settingsRecord(keySchema, memberSchema).default({}),
  todoLists: settingsRecord(keySchema, z.object({ kind: z.enum(["daily", "shopping", "tasks", "homework"]), member: memberSchema, display: todoDisplaySchema.optional() }).strict()).default({}),
}).strict();
function preserveCameraNotifications(planner: z.infer<typeof plannerObjectSchema>): z.input<typeof plannerObjectSchema> {
  for (const rule of planner.notifications.rules) {
    if (rule.kind !== "camera" || !/^(home\|)?camera\.[a-z0-9_]+$/.test(rule.cameraEntity)) continue;
    const entity = rule.cameraEntity.replace(/^home\|/, "");
    const id = `legacy-${entity}`;
    if (rule.entityDisplay?.some(reading => reading.entity === rule.cameraEntity) && !rule.detailEntities.includes(rule.cameraEntity)) rule.detailEntities.push(rule.cameraEntity);
    rule.cameraEntity = id;
    if (!planner.cameras.items.some(camera => camera.id === id)) planner.cameras.items.push({ id, name: entity, connectionId: "home-assistant", source: entity, personSnapshot: { type: "none" } });
  }
  return planner;
}
export const plannerSchema = plannerObjectSchema.transform(preserveCameraNotifications).pipe(plannerObjectSchema);
export type Planner = z.infer<typeof plannerSchema>;
export const instanceUrlSchema = z.string().max(2048).refine(value => {
  if (!value) return true;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && url.origin === value;
  } catch { return false; }
});
export const configurationSchema = z.object({
  format: z.literal("home-harmony-config"), version: z.literal(3), settings: plannerSchema,
}).strict();
export type Configuration = z.infer<typeof configurationSchema>;
export const emptyPlanner = (): Planner => plannerSchema.parse({ timetables: {}, smartHome: { layout: [] } });
export const emptyConfiguration = (): Configuration => ({ format: "home-harmony-config", version: 3, settings: emptyPlanner() });
/** A section's width on wide screens: sections that need the whole board are always full, whatever is stored. */
export function dashboardWidth(dashboard: Pick<Planner["dashboard"], "widths">, key: DashboardSection): DashboardWidth {
  if ((fullWidthSections as readonly DashboardSection[]).includes(key)) return "full";
  return dashboard.widths[key] ?? defaultDashboardWidths[key] ?? "full";
}
/** `tall` names a two-card-high section; the row's other sections stack beside it, in order. */
export interface DashboardRow { sections: DashboardSection[]; fill: boolean; tall?: DashboardSection }
export type DashboardLayout = Pick<Planner["dashboard"], "order" | "widths" | "fill"> & Partial<Pick<Planner["dashboard"], "featuredHeight">> & Record<DashboardSection, boolean>;
/**
 * Today's rows on wide screens: consecutive half sections among those switched on pair up in order; a full section or a half
 * without a half partner takes its own row. A two-card-high half (Today's pick) takes the half waiting before it and the halves
 * right after it, up to two, as a stack beside it. Decided by configuration only, so a section with nothing to show today never reshuffles rows.
 */
export function dashboardRows(dashboard: DashboardLayout): DashboardRow[] {
  const rows: DashboardRow[] = [];
  const visible = dashboard.order.filter(key => dashboard[key]);
  const half = (key: DashboardSection) => dashboardWidth(dashboard, key) === "half";
  let pending: DashboardSection | undefined;
  const push = (sections: DashboardSection[], tall?: DashboardSection) => rows.push({ sections, fill: sections.some(key => key === dashboard.fill), ...(tall ? { tall } : {}) });
  for (let index = 0; index < visible.length; index++) {
    const key = visible[index];
    if (!half(key)) {
      if (pending) push([pending]);
      pending = undefined;
      push([key]);
    } else if (key === "featured" && dashboard.featuredHeight === 2) {
      const sections = pending ? [pending, key] : [key];
      pending = undefined;
      while (sections.length < 3 && index + 1 < visible.length && half(visible[index + 1])) sections.push(visible[++index]);
      push(sections, key);
    } else if (pending) { push([pending, key]); pending = undefined; }
    else pending = key;
  }
  if (pending) push([pending]);
  return rows;
}
export const plannerSettings = (planner: unknown): Planner => plannerObjectSchema.strip().transform(preserveCameraNotifications).pipe(plannerObjectSchema).parse(planner);
export function parseConfiguration(text: string): Configuration {
  if (new TextEncoder().encode(text).length > MAX_CONFIG_BYTES) throw new Error("The backup exceeds the 2 MB limit.");
  try { return configurationSchema.parse(JSON.parse(text)); }
  catch { throw new Error("This is not a valid Afterglow settings backup (version 3)."); }
}
