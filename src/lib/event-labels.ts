import type { FamilyEvent } from "@/contexts/FamilyContext";
import type { Entity } from "@/types/api";
import { calendarBoundary, calendarDateValue } from "./ha-model";
import { addDays } from "@/contexts/FamilyContext";

/** One labelled time span from a sensor's `entries` attribute, in epoch milliseconds. */
export interface EventLabel { start: number; end: number; label: string }

const MAX_ENTRIES = 50;
const MAX_LABEL = 40;
// An offset or Z keeps a time unambiguous whatever the screen's own time zone.
const zonedTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Reads `entries: [{ start, end, label }]` from a Home Assistant sensor. Entries without a valid zoned start and later end,
 * or without a label, are skipped; an unavailable sensor or a missing list gives none.
 */
export function readEventLabels(entity: Pick<Entity, "state" | "attributes"> | undefined): EventLabel[] {
  if (!entity || ["unavailable", "unknown"].includes(entity.state)) return [];
  const entries = entity.attributes.entries;
  if (!Array.isArray(entries)) return [];
  return entries.slice(0, MAX_ENTRIES).flatMap(entry => {
    if (!entry || typeof entry !== "object") return [];
    const { start, end, label } = entry as Record<string, unknown>;
    if (typeof start !== "string" || typeof end !== "string" || typeof label !== "string") return [];
    const text = label.split(/\s+/).join(" ").trim().slice(0, MAX_LABEL);
    const from = zonedTime.test(start) ? Date.parse(start) : NaN, to = zonedTime.test(end) ? Date.parse(end) : NaN;
    return text && Number.isFinite(from) && Number.isFinite(to) && to > from ? [{ start: from, end: to, label: text }] : [];
  });
}

/**
 * Adds each label whose time overlaps a person's timed Home Assistant event on that day. All-day plans, tasks, waste
 * pickups and local plans keep no label. Events without a matching label are returned unchanged.
 */
export function labelEvents(events: FamilyEvent[], labels: Record<string, EventLabel[]>, timeZone: string): FamilyEvent[] {
  if (!Object.values(labels).some(list => list.length)) return events;
  return events.map(event => {
    const own = labels[event.member];
    const source = event.calendarEvent;
    if (!own?.length || !source || event.allDay || event.todo || event.wasteCollection) return event;
    const start = Math.max(Date.parse(calendarDateValue(source.start)), Date.parse(calendarBoundary(event.date, timeZone)));
    const end = Math.min(Date.parse(calendarDateValue(source.end)), Date.parse(calendarBoundary(addDays(event.date, 1), timeZone)));
    const matched = [...new Set(own.filter(label => label.start < end && start < label.end).map(label => label.label))];
    return matched.length ? { ...event, labels: matched } : event;
  });
}
