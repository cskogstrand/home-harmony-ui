import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useCalendarPlans } from "@/hooks/use-calendar-plans";
import { mapHome, emptyRegistries } from "@/lib/ha-model";
import { state } from "./ha-fixtures";
import { createI18n } from "@/lib/i18n";
import type { CalendarEvent } from "@/types/api";

const mocks = vi.hoisted(() => ({ app: { currentHome: null, homeOnline: true, haUrl: "http://ha.example", watchCalendarEvents: vi.fn() }, family: {
  members: [{ id: "example" }], calendarMembers: { "home|calendar.example": "example", "home|calendar.other": "example" }, events: [],
  wasteCalendarEntity: "", calendarIcons: {} as Record<string, string>, eventLabelEntities: {} as Record<string, string>,
  compareMembers: () => 0, isMemberVisible: () => true,
} }));
vi.mock("@/contexts/AppContext", () => ({ useApp: () => mocks.app }));
vi.mock("@/contexts/FamilyContext", async original => ({ ...await original<typeof import("@/contexts/FamilyContext")>(), useFamily: () => mocks.family }));
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => createI18n("en") }));
vi.mock("@/hooks/use-calendar-todos", () => ({ useCalendarTodos: () => ({ events: [], errors: [], loading: false }) }));
const event = (summary: string): CalendarEvent => ({ summary, start: { date: "2026-10-29" }, end: { date: "2026-10-30" } });
const receive = (call: number, events: CalendarEvent[] | null) => act(() => mocks.app.watchCalendarEvents.mock.calls[call][4](events));
beforeEach(() => {
  mocks.family.members = [{ id: "example" }];
  mocks.family.calendarMembers = { "home|calendar.example": "example", "home|calendar.other": "example" };
  mocks.family.wasteCalendarEntity = ""; mocks.family.calendarIcons = {}; mocks.family.eventLabelEntities = {};
  mocks.app.homeOnline = true; mocks.app.haUrl = "http://ha.example";
  mocks.app.watchCalendarEvents.mockReset();
  mocks.app.currentHome = mapHome(Object.fromEntries(["example", "other"].map(id => [`calendar.${id}`, state(`calendar.${id}`, "off")])), emptyRegistries, "home");
});
afterEach(cleanup);

it("reuses loaded plans when unrelated sensor updates rebuild the home model", () => {
  const { result, rerender } = renderHook(() => useCalendarPlans("2026-10-29", "2026-10-30"));
  receive(0, [event("Original")]); receive(1, []);
  const original = result.current.events[0];
  mocks.app.currentHome = mapHome({
    "calendar.example": state("calendar.example", "off"),
    "calendar.other": state("calendar.other", "off"),
    "sensor.example": state("sensor.example", "42"),
  }, emptyRegistries, "home");
  rerender();
  expect(result.current.events[0]).toBe(original);
  expect(mocks.app.watchCalendarEvents).toHaveBeenCalledTimes(2);
  receive(0, [event("Updated")]);
  expect(result.current.events[0].title).toBe("Updated");
});

it("marks a calendar's plans with its chosen icon, leaving other calendars and waste pickups unmarked", () => {
  mocks.family.calendarIcons = { "home|calendar.example": "christmas-soda" };
  const { result, rerender } = renderHook(() => useCalendarPlans("2026-10-29", "2026-10-30"));
  receive(0, [event("Marked")]); receive(1, [event("Plain")]);
  const icons = () => Object.fromEntries(result.current.events.map(plan => [plan.title, plan.icon]));
  expect(icons()).toEqual({ Marked: "christmas-soda", Plain: undefined });
  mocks.family.wasteCalendarEntity = "home|calendar.example";
  rerender();
  expect(result.current.events.find(plan => plan.title === "Marked")).toMatchObject({ wasteCollection: true });
  expect(icons()).toEqual({ Marked: undefined, Plain: undefined });
});

it("labels overlapping timed plans from the person's sensor and keeps them through unrelated updates", () => {
  const timed = (summary: string, start: string, end: string): CalendarEvent => ({ summary, start: { dateTime: start }, end: { dateTime: end } });
  const home = (entries: unknown, extra = {}) => {
    const sensor = state("sensor.example_labels", "2026-10-29");
    return mapHome({ "calendar.example": state("calendar.example", "off"), "calendar.other": state("calendar.other", "off"),
      "sensor.example_labels": { ...sensor, attributes: { ...sensor.attributes, entries } }, ...extra }, emptyRegistries, "home");
  };
  const entries = [{ start: "2026-10-29T15:00:00Z", end: "2026-10-29T16:20:00Z", label: "Garderobe 1" }];
  mocks.app.currentHome = home(entries);
  mocks.family.eventLabelEntities = { example: "home|sensor.example_labels" };
  const { result, rerender } = renderHook(() => useCalendarPlans("2026-10-29", "2026-10-30"));
  receive(0, [timed("Practice", "2026-10-29T14:30:00Z", "2026-10-29T16:20:00Z"), timed("Dinner", "2026-10-29T17:00:00Z", "2026-10-29T18:00:00Z")]);
  receive(1, [event("All day")]);
  const labels = () => Object.fromEntries(result.current.events.map(plan => [plan.title, plan.labels]));
  expect(labels()).toEqual({ Practice: ["Garderobe 1"], Dinner: undefined, "All day": undefined });
  const practice = result.current.events.find(plan => plan.title === "Practice");
  mocks.app.currentHome = home(entries, { "sensor.example": state("sensor.example", "42") });
  rerender();
  expect(result.current.events.find(plan => plan.title === "Practice")).toBe(practice);
  mocks.app.currentHome = home([{ ...entries[0], label: "Garderobe 3" }]);
  rerender();
  expect(labels().Practice).toEqual(["Garderobe 3"]);
  mocks.family.eventLabelEntities = {};
  rerender();
  expect(labels().Practice).toBeUndefined();
});

it("normalizes only the chosen waste source, follows its person assignment and stops showing hidden or unassigned collections", () => {
  mocks.app.currentHome.timeZone = "Europe/Oslo";
  mocks.family.wasteCalendarEntity = "home|calendar.example";
  const collection = { ...event("Paper"), start: "2026-10-28T23:30:00Z", end: "2026-10-31T12:00:00Z" };
  mocks.app.watchCalendarEvents.mockImplementation((_id, _from, _to, _signal, receive) => receive([collection]));
  const { result, rerender } = renderHook(() => useCalendarPlans("2026-10-29", "2026-11-01"));
  expect(mocks.app.watchCalendarEvents).toHaveBeenCalledTimes(2);
  expect(result.current.events.filter(plan => plan.wasteCollection)).toMatchObject([{ date: "2026-10-29", allDay: true, member: "example" }]);
  expect(result.current.events.filter(plan => !plan.wasteCollection)).toHaveLength(3);
  mocks.family.members.push({ id: "other" });
  mocks.family.calendarMembers["home|calendar.example"] = "other";
  rerender();
  expect(result.current.events.filter(plan => plan.wasteCollection)).toMatchObject([{ member: "other" }]);
  expect(mocks.app.watchCalendarEvents).toHaveBeenCalledTimes(2);
  mocks.family.members = [{ id: "example" }];
  rerender();
  expect(result.current.events.some(plan => plan.wasteCollection)).toBe(false);
  mocks.family.members.push({ id: "other" });
  delete mocks.family.calendarMembers["home|calendar.example"];
  rerender();
  expect(result.current.events.some(plan => plan.wasteCollection)).toBe(false);
});

it("keeps all calendars visible through partial refreshes and transient errors, then accepts deletions", () => {
  const { result } = renderHook(() => useCalendarPlans("2026-10-29", "2026-10-30"));
  expect(result.current.loading).toBe(true);
  receive(0, [event("First plan")]); receive(1, [event("Second plan")]);
  const titles = () => result.current.events.map(item => item.title).sort();
  expect(titles()).toEqual(["First plan", "Second plan"]);
  act(() => result.current.refresh());
  expect(mocks.app.watchCalendarEvents.mock.calls[0][3].aborted).toBe(true);
  expect(titles()).toEqual(["First plan", "Second plan"]);
  expect(result.current.loading).toBe(false);
  receive(2, [event("Updated plan")]);
  expect(titles()).toEqual(["Second plan", "Updated plan"]);
  receive(3, null);
  expect(titles()).toEqual(["Second plan", "Updated plan"]);
  expect(result.current.errors).toHaveLength(1);
  receive(3, []);
  expect(titles()).toEqual(["Updated plan"]);
  expect(result.current.errors).toEqual([]);
});

it("keeps last known plans during reconnect but never carries them into another range or home", () => {
  const { result, rerender } = renderHook(({ start, end }) => useCalendarPlans(start, end), { initialProps: { start: "2026-10-29", end: "2026-10-30" } });
  receive(0, [event("Example plan")]); receive(1, []);
  mocks.app.homeOnline = false; rerender({ start: "2026-10-29", end: "2026-10-30" });
  expect(result.current.events).toHaveLength(1);
  mocks.app.homeOnline = true; rerender({ start: "2026-10-29", end: "2026-10-30" });
  expect(result.current.events).toHaveLength(1);
  expect(result.current.loading).toBe(false);
  rerender({ start: "2026-10-30", end: "2026-10-31" });
  receive(2, [event("Late response")]);
  expect(result.current.events).toEqual([]);
  expect(result.current.loading).toBe(true);
  receive(4, [{ ...event("Next day"), start: { date: "2026-10-30" }, end: { date: "2026-10-31" } }]); receive(5, []);
  expect(result.current.events).toHaveLength(1);
  mocks.app.haUrl = "http://other.example"; rerender({ start: "2026-10-30", end: "2026-10-31" });
  expect(result.current.events).toEqual([]);
});
