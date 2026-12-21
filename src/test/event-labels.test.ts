import { describe, expect, it } from "vitest";
import { labelEvents, readEventLabels } from "@/lib/event-labels";
import type { FamilyEvent } from "@/contexts/FamilyContext";

const zone = "Europe/Oslo";
const sensor = (entries: unknown, state = "2026-12-19") => ({ state, attributes: { entries } });
const plan = (start: string, end: string, changes: Partial<FamilyEvent> = {}): FamilyEvent => ({
  id: start, title: "Practice", member: "person.example", date: start.slice(0, 10), time: start.slice(11, 16), location: "", note: "",
  calendarId: "calendar.example", calendarEvent: { summary: "Practice", start: { dateTime: start }, end: { dateTime: end } }, ...changes,
});

describe("event labels", () => {
  it("reads zoned entries and skips anything it cannot place", () => {
    expect(readEventLabels(sensor([
      { start: "2026-12-19T15:00:00+01:00", end: "2026-12-19T16:20:00+01:00", label: " Garderobe   1 " },
      { start: "2026-12-19T15:00:00", end: "2026-12-19T16:20:00", label: "No offset" },
      { start: "2026-12-19T17:00:00+01:00", end: "2026-12-19T16:00:00+01:00", label: "Ends first" },
      { start: "2026-12-19T17:00:00+01:00", end: "2026-12-19T18:00:00+01:00", label: "  " },
      { start: "2026-12-19T17:00:00+01:00", end: "2026-12-19T18:00:00+01:00", label: 4 },
      null, "text",
    ]))).toEqual([{ start: Date.parse("2026-12-19T14:00:00Z"), end: Date.parse("2026-12-19T15:20:00Z"), label: "Garderobe 1" }]);
    expect(readEventLabels(sensor("not a list"))).toEqual([]);
    expect(readEventLabels(sensor([{ start: "2026-12-19T15:00:00+01:00", end: "2026-12-19T16:00:00+01:00", label: "x" }], "unavailable"))).toEqual([]);
    expect(readEventLabels(undefined)).toEqual([]);
  });

  it("labels the person's timed events that overlap, including an earlier arrival", () => {
    const labels = { "person.example": readEventLabels(sensor([
      { start: "2026-12-19T15:00:00+01:00", end: "2026-12-19T16:20:00+01:00", label: "Garderobe 1" },
    ])) };
    const [arrival, later, other, allDay, task] = labelEvents([
      plan("2026-12-19T14:30:00+01:00", "2026-12-19T16:20:00+01:00"),
      plan("2026-12-19T16:20:00+01:00", "2026-12-19T17:00:00+01:00"),
      plan("2026-12-19T15:00:00+01:00", "2026-12-19T16:00:00+01:00", { member: "person.other" }),
      plan("2026-12-19", "2026-12-20", { allDay: true, calendarEvent: { summary: "Cup", start: { date: "2026-12-19" }, end: { date: "2026-12-20" } } }),
      plan("2026-12-19T15:00:00+01:00", "2026-12-19T16:00:00+01:00", { todo: { list: "todo.example", kind: "tasks" } }),
    ], labels, zone);
    expect(arrival.labels).toEqual(["Garderobe 1"]);
    expect([later, other, allDay, task].map(event => event.labels)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("matches each day of a multi-day event on its own", () => {
    const labels = { "person.example": readEventLabels(sensor([
      { start: "2026-12-20T10:00:00+01:00", end: "2026-12-20T11:00:00+01:00", label: "Bane 2" },
    ])) };
    const event = plan("2026-12-19T18:00:00+01:00", "2026-12-20T12:00:00+01:00");
    const [first, second] = labelEvents([event, { ...event, id: "second", date: "2026-12-20", continues: true }], labels, zone);
    expect(first.labels).toBeUndefined();
    expect(second.labels).toEqual(["Bane 2"]);
  });

  it("keeps the same events when no labels are configured", () => {
    const events = [plan("2026-12-19T15:00:00+01:00", "2026-12-19T16:00:00+01:00")];
    expect(labelEvents(events, {}, zone)).toBe(events);
  });
});
