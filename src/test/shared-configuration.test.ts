import { configuredCard } from "./device-card-fixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { SharedConfiguration } from "@/lib/shared-configuration";
import { dashboardSections, dashboardWidth, emptyConfiguration, emptyPlanner, parseConfiguration, defaultTodoDisplay, type Configuration, type TimetableSettings } from "../../shared/configuration";
import { notificationRuleSchema } from "../../shared/notifications";

const response = (status: number, value: unknown) => ({ ok: status === 200, status, json: async () => structuredClone(value) }) as Response;
const deferred = <T,>() => { let resolve: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve: resolve! }; };
const stores: SharedConfiguration[] = [];
afterEach(() => { stores.forEach(store => store.stop()); stores.length = 0; });
function server() {
  let config = emptyConfiguration(), version = 0;
  const revision = () => String(version).padStart(64, "0");
  const request = vi.fn(async (method: "GET" | "PUT", body?: string, expected?: string) => {
    if (method === "PUT") {
      if (expected !== revision()) return response(409, {});
      config = parseConfiguration(body); version++;
    }
    return response(200, { config, revision: revision() });
  });
  const start = async (send = request) => {
    const store = new SharedConfiguration(send); stores.push(store); store.start();
    await waitFor(() => expect(store.getSnapshot().loaded).toBe(true));
    return store;
  };
  return { request, start, current: () => config };
}
const url = "http://ha.local:8123";

it("defaults, validates, shares and restores favorite groups", async () => {
  const config = emptyConfiguration();
  delete config.settings.homeEntityGroups;
  delete config.settings.homeGroups;
  expect(parseConfiguration(JSON.stringify(config)).settings.homeEntityGroups).toEqual({});
  expect(parseConfiguration(JSON.stringify(config)).settings.homeGroups).toEqual([]);
  for (const homeEntityGroups of [null, [], { "home|example": 1 }, { "home|example": "x".repeat(81) }, { constructor: "Example" }]) {
    expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, homeEntityGroups } }))).toThrow();
  }
  const backend = server(), a = await backend.start(), b = await backend.start();
  const homeEntityGroups = { "home|example": "Example group" };
  const homeGroups = ["Example group", "Empty group"];
  for (const invalid of [null, {}, [1], [" "], ["x".repeat(81)]]) expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, homeGroups: invalid } }))).toThrow();
  a.updateSettings(p => ({ ...p, homeEntities: ["home|example"], homeEntityGroups, homeGroups }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  expect(backup.settings.homeEntityGroups).toEqual(homeEntityGroups);
  expect(backup.settings.homeGroups).toEqual(homeGroups);
  await b.replace(emptyConfiguration()); await b.replace(backup); await a.refresh();
  expect(a.getSnapshot().config.settings.homeEntityGroups).toEqual(homeEntityGroups);
  expect(a.getSnapshot().config.settings.homeGroups).toEqual(homeGroups);
});

it("shares and restores the optional person inset setting without changing older rules", async () => {
  const rule = notificationRuleSchema.parse({ id: "example", title: "Example alert", kind: "camera", cameraEntity: "example-camera", trigger: { type: "state", entity: "home|binary_sensor.example", operator: "eq", value: "on" } });
  expect(rule.showPersonSnapshot).toBeUndefined();
  expect(notificationRuleSchema.safeParse({ ...rule, showPersonSnapshot: "true" }).success).toBe(false);
  const backend = server(), a = await backend.start(), b = await backend.start();
  a.updateSettings(p => ({ ...p, notifications: { ...p.notifications, rules: [{ ...rule, showPersonSnapshot: true }] } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  expect(backup.settings.notifications.rules[0].showPersonSnapshot).toBe(true);
  await b.replace(emptyConfiguration()); await b.replace(backup); await a.refresh();
  expect(a.getSnapshot().config.settings.notifications.rules[0].showPersonSnapshot).toBe(true);
});

it("shares and restores a rule's dismissal switch while older rules stay dismissible", async () => {
  const rule = notificationRuleSchema.parse({ id: "example", title: "Example refill", kind: "current", trigger: { type: "state", entity: "home|binary_sensor.example", operator: "eq", value: "on" } });
  expect(rule.dismissible).toBeUndefined();
  const backend = server(), a = await backend.start(), b = await backend.start();
  a.updateSettings(p => ({ ...p, notifications: { ...p.notifications, rules: [{ ...rule, dismissible: false }, { ...rule, id: "example-older" }] } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  expect(backup.settings.notifications.rules.map(item => item.dismissible)).toEqual([false, undefined]);
  await b.replace(emptyConfiguration()); await b.replace(backup); await a.refresh();
  expect(a.getSnapshot().config.settings.notifications.rules.map(item => item.dismissible)).toEqual([false, undefined]);
});

it("validates, shares and restores per-list display and next-plan range settings", async () => {
  const config = emptyConfiguration();
  const read = (display: unknown) => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, todoLists: { "home|todo.example": { kind: "daily", member: "home|person.example", display } } } }));
  expect(read({}).settings.todoLists["home|todo.example"].display).toEqual(defaultTodoDisplay);
  expect(read({}).settings.todoLists["home|todo.example"].display.completed).toBe("collapsed");
  expect(read({ celebrate: true }).settings.todoLists["home|todo.example"].display.celebrateFinal).toBe(false);
  expect(read({ completed: "under" }).settings.todoLists["home|todo.example"].display.completed).toBe("under");
  expect(read({ completed: "hide", celebrate: true }).settings.todoLists["home|todo.example"].display.sort).toBe("home-assistant");
  for (const display of [null, { completed: "other" }, { sort: "other" }, { shoppingIcon: "other" }, { showDetails: "true" }, { showDueDate: 1 }, { celebrate: "false" }, { celebrateFinal: "true" }, { unknown: true }]) expect(() => read(display)).toThrow();
  for (const nextPlanDays of [-1, 91, 1.5, "2", null]) expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, dashboard: { ...config.settings.dashboard, nextPlanDays } } }))).toThrow();
  const backend = server(), a = await backend.start(), b = await backend.start();
  const display = { completed: "collapsed" as const, sort: "due-date" as const, showDetails: false, showDueDate: false, celebrate: true, celebrateFinal: true };
  const shopping = { kind: "shopping" as const, member: "everyone" };
  a.updateSettings(p => ({ ...p, dashboard: { ...p.dashboard, nextPlanDays: 14 }, todoLists: {
    "home|todo.example": { kind: "daily", member: "home|person.example", display },
    "home|todo.groceries": { ...shopping, display: defaultTodoDisplay },
    "home|todo.weekend": { ...shopping, display: { ...display, shoppingIcon: "christmas" } },
  } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  expect(backup.settings.todoLists["home|todo.example"].display).toEqual(display);
  expect(backup.settings.todoLists["home|todo.groceries"].display).toEqual(defaultTodoDisplay);
  expect(backup.settings.todoLists["home|todo.weekend"].display).toEqual({ ...display, shoppingIcon: "christmas" });
  expect(backup.settings.dashboard.nextPlanDays).toBe(14);
  await b.replace(emptyConfiguration()); await b.replace(backup); await a.refresh();
  expect(a.getSnapshot().config.settings).toEqual(backup.settings);
});

it("defaults old list settings and shares and restores homework assignments", async () => {
  const old = emptyConfiguration();
  delete old.settings.todoLists;
  expect(parseConfiguration(JSON.stringify(old)).settings.todoLists).toEqual({});
  const backend = server(), a = await backend.start(), b = await backend.start();
  const todoLists = { "home|todo.homework": { kind: "homework" as const, member: "home|person.example" } };
  a.updateSettings(p => ({ ...p, todoLists }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  expect(backup.settings.todoLists).toEqual(todoLists);
  await b.replace(emptyConfiguration());
  await b.replace(backup);
  await a.refresh();
  expect(a.getSnapshot().config.settings.todoLists).toEqual(todoLists);
});

it.each([
  ["morningSummaryEntity", "sensor.afterglow_morning_summary", "home|stable-summary"],
  ["morningSummaryScript", "script.morning_summary_voice", "home|stable-voice"],
  ["morningSummaryPlaybackEntity", "", "home|stable-playback"],
] as const)("defaults older %s settings and shares and restores the choice", async (field, defaultEntity, selected) => {
  const config = emptyConfiguration();
  expect(config.settings[field]).toBe(defaultEntity);
  delete config.settings[field];
  expect(parseConfiguration(JSON.stringify(config)).settings[field]).toBe(defaultEntity);
  for (const value of [null, [], {}, false, 42, "x".repeat(513)]) {
    expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, [field]: value } }))).toThrow();
  }
  const backend = server(), a = await backend.start(), b = await backend.start();
  a.updateSettings(p => ({ ...p, [field]: selected }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  expect(backup.settings[field]).toBe(selected);
  await b.replace(emptyConfiguration()); await b.replace(backup); await a.refresh();
  expect(a.getSnapshot().config.settings[field]).toBe(selected);
  a.updateSettings(p => ({ ...p, [field]: "" }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  expect(b.getSnapshot().config.settings[field]).toBe("");
});

it.each(["hideMorningSummaryContent", "daySummaryPlayback", "hideNextPlanDescription", "recentActivity"] as const)("defaults older %s settings and shares and restores the choice", async field => {
  const config = emptyConfiguration();
  delete config.settings.dashboard[field];
  expect(parseConfiguration(JSON.stringify(config)).settings.dashboard[field]).toBe(false);
  for (const value of [null, "true", 1, []]) {
    expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, dashboard: { ...config.settings.dashboard, [field]: value } } }))).toThrow();
  }
  const backend = server(), a = await backend.start(), b = await backend.start();
  a.updateSettings(p => ({ ...p, dashboard: { ...p.dashboard, [field]: true } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  expect(backup.settings.dashboard[field]).toBe(true);
  await b.replace(emptyConfiguration()); await b.replace(backup); await a.refresh();
  expect(a.getSnapshot().config.settings.dashboard[field]).toBe(true);
});

it("defaults weather to Today and shares and restores the source and placements", async () => {
  const config = emptyConfiguration();
  delete config.settings.weatherEntity;
  delete config.settings.weatherTemperatureEntity;
  delete config.settings.weatherPlacement;
  expect(parseConfiguration(JSON.stringify(config)).settings.weatherEntity).toBe("");
  expect(parseConfiguration(JSON.stringify(config)).settings.weatherTemperatureEntity).toBe("");
  expect(parseConfiguration(JSON.stringify(config)).settings.weatherPlacement).toEqual({ today: true, header: false });
  for (const weatherPlacement of [null, [], { today: "true" }, { header: 1 }, { unknown: true }]) {
    expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, weatherPlacement } }))).toThrow();
  }
  for (const weatherEntity of [null, [], 42, "x".repeat(513)]) {
    expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, weatherEntity } }))).toThrow();
    expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, weatherTemperatureEntity: weatherEntity } }))).toThrow();
  }
  const backend = server(), a = await backend.start(), b = await backend.start();
  a.updateSettings(p => ({ ...p, weatherEntity: "home|stable-weather", weatherTemperatureEntity: "home|stable-temperature", weatherPlacement: { today: false, header: true } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  expect(b.getSnapshot().config.settings.weatherEntity).toBe("home|stable-weather");
  expect(b.getSnapshot().config.settings.weatherTemperatureEntity).toBe("home|stable-temperature");
  expect(b.getSnapshot().config.settings.weatherPlacement).toEqual({ today: false, header: true });
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  await b.replace(emptyConfiguration());
  await b.replace(backup);
  await a.refresh();
  expect(a.getSnapshot().config.settings.weatherEntity).toBe("home|stable-weather");
  expect(a.getSnapshot().config.settings.weatherTemperatureEntity).toBe("home|stable-temperature");
  expect(a.getSnapshot().config.settings.weatherPlacement).toEqual({ today: false, header: true });
});

it("shares the chosen electricity price sensor and restores it from a backup", async () => {
  const config = emptyConfiguration();
  delete config.settings.electricityPriceEntity;
  expect(parseConfiguration(JSON.stringify(config)).settings.electricityPriceEntity).toBe("");
  for (const electricityPriceEntity of [null, [], 42, "x".repeat(513)]) {
    expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, electricityPriceEntity } }))).toThrow();
  }
  const backend = server(), a = await backend.start(), b = await backend.start();
  a.updateSettings(p => ({ ...p, electricityPriceEntity: "home|example-price" }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  expect(b.getSnapshot().config.settings.electricityPriceEntity).toBe("home|example-price");
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  await b.replace(emptyConfiguration());
  await b.replace(backup);
  await a.refresh();
  expect(a.getSnapshot().config.settings.electricityPriceEntity).toBe("home|example-price");
});

it("shows every activity event type in older settings and shares and restores hidden types", async () => {
  const config = emptyConfiguration();
  expect(config.settings.activity.hidden).toEqual([]);
  const { hidden: _hidden, ...older } = config.settings.activity;
  expect(parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, activity: older } })).settings.activity).toEqual({ panel: true, people: false, hidden: [] });
  for (const hidden of [null, ["unknown"], ["locks", "locks"], "locks"]) {
    expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, activity: { ...older, hidden } } }))).toThrow();
  }
  const backend = server(), a = await backend.start(), b = await backend.start();
  a.updateSettings(p => ({ ...p, activity: { ...p.activity, hidden: ["openings", "other"] } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  expect(b.getSnapshot().config.settings.activity.hidden).toEqual(["openings", "other"]);
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  await b.replace(emptyConfiguration());
  expect(b.getSnapshot().config.settings.activity.hidden).toEqual([]);
  await b.replace(backup);
  expect(b.getSnapshot().config.settings.activity.hidden).toEqual(["openings", "other"]);
});

it("keeps Ask the house off by default and shares the chosen agent", async () => {
  const config = emptyConfiguration();
  delete config.settings.assist;
  expect(parseConfiguration(JSON.stringify(config)).settings.assist).toEqual({ enabled: false, agentId: "" });
  for (const assist of [null, { enabled: "yes" }, { agentId: "bad id" }, { agentId: "x".repeat(256) }, { enabled: true, extra: 1 }]) {
    expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, assist } }))).toThrow();
  }
  const backend = server(), a = await backend.start(), b = await backend.start();
  a.updateSettings(p => ({ ...p, assist: { enabled: true, agentId: "conversation.example_agent" } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  expect(b.getSnapshot().config.settings.assist).toEqual({ enabled: true, agentId: "conversation.example_agent" });
});

it("shares notification rules across screens and restores them with the existing backup flow", async () => {
  const backend = server(), a = await backend.start(), b = await backend.start();
  a.updateSettings(p => ({ ...p, notifications: { enabled: true, defaultWidgetWidth: "large", gridZoom: "small", presentation: "banner", pages: "today", rules: [{ id: "fictional-rule", title: "Example task", message: "", enabled: true, kind: "ongoing", trigger: { type: "state", entity: "home|example", attribute: "", operator: "eq", value: "running" }, cameraEntity: "", detailEntities: ["home|example-progress", "home|example-remaining"], progress: { current: { type: "entity", entity: "home|example-progress", attribute: "" }, start: { type: "value", value: 0 }, end: { type: "value", value: 100 } }, icon: "washing", animateIcon: false, entityDisplay: [{ entity: "home|example-remaining", attribute: "", name: "Time left", placement: "right" }], durationSeconds: 60, cooldownSeconds: 10 }] } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  expect(backup.settings.notifications.rules[0].title).toBe("Example task");
  expect(backup.settings.notifications.rules[0].detailEntities).toEqual(["home|example-progress", "home|example-remaining"]);
  expect(backup.settings.notifications).toMatchObject({ defaultWidgetWidth: "large", gridZoom: "small", presentation: "banner", pages: "today" });
  expect(backup.settings.notifications.rules[0]).toMatchObject({ progress: { end: { type: "value", value: 100 } }, icon: "washing", animateIcon: false, entityDisplay: [{ entity: "home|example-remaining", attribute: "", name: "Time left", placement: "right" }] });
  await b.replace(emptyConfiguration());
  await b.replace(backup);
  await a.refresh();
  expect(a.getSnapshot().config.settings.notifications).toEqual(backup.settings.notifications);
});

it("starts with no cards and discards retired visibility fields without changing other settings", () => {
  const config = emptyConfiguration();
  const read = (smartHome: unknown) => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, language: "nb", smartHome } }));
  expect(config.settings.smartHome).toEqual({ layout: [] });
  const old = read({ hiddenDevices: ["example-device"], hiddenEntities: [], knownEntities: ["example"], cards: { example: { mainEntity: "example" } } });
  expect(old.settings.smartHome).toEqual({ layout: [] });
  expect(old.settings.language).toBe("nb");
  const card = configuredCard("home|example");
  for (const layout of [null, {}, [{ ...card, type: "invalid" }], [{ ...card, density: "large" }], [{ ...card, mainEntity: "" }], [{ ...card, group: "a".repeat(81) }], [{ ...card, streamUrl: "https://example.invalid" }], [{ ...card, linkedEntities: [card.mainEntity] }], [card, card]]) {
    expect(() => read({ layout })).toThrow();
  }
});

it("shares explicit cards across screens and restores their composition, order and sizes from backup", async () => {
  const backend = server(), a = await backend.start(), b = await backend.start();
  const smartHome = { layout: [configuredCard("home|example", "vacuum", { linkedEntities: ["home|map"], title: "Example robot", group: "Cleaning", density: "original" }), configuredCard("home|other", "light")] };
  a.updateSettings(p => ({ ...p, smartHome }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  expect(b.getSnapshot().config.settings.smartHome).toEqual(smartHome);
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  b.updateSettings(p => ({ ...p, smartHome: { layout: [] } }));
  await waitFor(() => expect(b.getSnapshot().dirty).toBe(false));
  await b.replace(backup); await a.refresh();
  expect(a.getSnapshot().config.settings.smartHome).toEqual(smartHome);
});

it("preserves the current dashboard for older backups and validates section choices", () => {
  const config = emptyConfiguration();
  const { dashboard, ...oldSettings } = config.settings;
  expect(parseConfiguration(JSON.stringify({ ...config, settings: oldSettings })).settings.dashboard).toEqual(dashboard);
  const { order, showTomorrow, homeStatus, recentActivity, featured, featuredOptions, wasteCollection, homework, homeworkOptions, nextPlanDays, hideMorningSummaryContent, daySummaryPlayback, hideNextPlanDescription, widths, fill, ...sections } = dashboard;
  expect(widths).toEqual({});
  expect(fill).toBe("");
  expect(order).toEqual(dashboardSections);
  expect(nextPlanDays).toBe("auto");
  expect(showTomorrow).toBe(false);
  expect(wasteCollection).toBe(false);
  expect(homeStatus).toBe(false);
  expect(recentActivity).toBe(false);
  expect(featured).toBe(false);
  expect(featuredOptions).toEqual({ title: "", imageEntity: "", eachItem: false, moreImages: [], cropImage: true, fields: [] });
  expect(homework).toBe(false);
  expect(homeworkOptions).toEqual({ period: "through-today", includeUndated: true, showCompleted: false, action: "check" });
  expect(hideMorningSummaryContent).toBe(false);
  expect(daySummaryPlayback).toBe(false);
  expect(hideNextPlanDescription).toBe(false);
  expect(Object.values(sections).every(Boolean)).toBe(true);
  const read = (dashboard: unknown) => parseConfiguration(JSON.stringify({ ...config, settings: { ...oldSettings, dashboard } }));
  expect(read({ shopping: false }).settings.dashboard).toEqual({ ...dashboard, shopping: false });
  const { day: _day, ...oldDashboard } = sections;
  expect(read({ ...oldDashboard, week: false }).settings.dashboard).toEqual({ ...dashboard, week: false });
  const oldOrder = [...dashboardSections].reverse().filter(key => key !== "homework");
  expect(read({ order: oldOrder }).settings.dashboard.order).toEqual([...oldOrder, "homework"]);
  const beforeRecentActivity = dashboardSections.filter(key => key !== "recentActivity");
  const { recentActivity: _recentActivity, ...olderDashboard } = dashboard;
  const migrated = read({ ...olderDashboard, order: beforeRecentActivity }).settings.dashboard;
  expect(migrated).toEqual({ ...dashboard, order: [...beforeRecentActivity, "recentActivity"] });
  expect(migrated.recentActivity).toBe(false);
  for (const invalid of [{ shopping: "false" }, { showTomorrow: "true" }, { homeworkOptions: { action: "edit" } }, { homeworkOptions: { period: "week" } }, { homeworkOptions: { showCompleted: "yes" } }, { unknown: true }, null, []]) expect(() => read(invalid)).toThrow();
});

it("defaults missing section order and rejects duplicate or unknown sections", () => {
  const config = emptyConfiguration();
  const read = (order: unknown) => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, dashboard: { ...config.settings.dashboard, order } } })).settings.dashboard.order;
  expect(read(undefined)).toEqual(dashboardSections);
  expect(read([])).toEqual(dashboardSections);
  expect(read(["shopping", "day"])).toEqual(["shopping", "day", ...dashboardSections.filter(key => key !== "shopping" && key !== "day")]);
  for (const invalid of [null, "shopping", ["shopping", "shopping"], ["unknown"], ["showTomorrow"], Array(10).fill("shopping")]) {
    expect(() => read(invalid)).toThrow();
  }
});

it("validates, shares and restores the waste calendar without storing its events", async () => {
  const config = emptyConfiguration();
  delete config.settings.wasteCalendarEntity;
  delete config.settings.wasteCollectionDays;
  expect(parseConfiguration(JSON.stringify(config)).settings.wasteCalendarEntity).toBe("");
  expect(parseConfiguration(JSON.stringify(config)).settings.wasteCollectionDays).toBe(7);
  for (const wasteCalendarEntity of [null, [], 42, "x".repeat(513)]) {
    expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, wasteCalendarEntity } }))).toThrow();
  }
  for (const wasteCollectionDays of [null, "3", -1, 91, 1.5]) {
    expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, wasteCollectionDays } }))).toThrow();
  }
  const backend = server(), a = await backend.start(), b = await backend.start();
  a.updateSettings(p => ({ ...p, wasteCalendarEntity: "home|example-waste-calendar", wasteCollectionDays: 3, dashboard: { ...p.dashboard, wasteCollection: true } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  expect(b.getSnapshot().config.settings.wasteCalendarEntity).toBe("home|example-waste-calendar");
  expect(b.getSnapshot().config.settings.wasteCollectionDays).toBe(3);
  expect(b.getSnapshot().config.settings.dashboard.wasteCollection).toBe(true);
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  await b.replace(emptyConfiguration());
  await b.replace(backup);
  await a.refresh();
  expect(a.getSnapshot().config.settings.wasteCalendarEntity).toBe(backup.settings.wasteCalendarEntity);
  expect(a.getSnapshot().config.settings.wasteCollectionDays).toBe(3);
  expect(a.getSnapshot().config.settings.dashboard.wasteCollection).toBe(true);
});

it("shares dashboard sections across screens and restores them from backups", async () => {
  const backend = server();
  const a = await backend.start(), b = await backend.start();
  const order = [...dashboardSections].reverse();
  a.updateSettings(p => ({ ...p, dashboard: { ...p.dashboard, order, day: false, showTomorrow: true, week: false, shopping: false } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  expect(b.getSnapshot().config.settings.dashboard).toEqual({ ...emptyPlanner().dashboard, order, day: false, showTomorrow: true, week: false, shopping: false });
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  b.updateSettings(p => ({ ...p, dashboard: { ...p.dashboard, order: [...dashboardSections], shopping: true } }));
  await waitFor(() => expect(b.getSnapshot().dirty).toBe(false));
  await b.replace(backup);
  await a.refresh();
  expect(a.getSnapshot().config.settings.dashboard).toEqual(backup.settings.dashboard);
});

it("validates section widths and the fill choice, and restores them from backups", async () => {
  const config = emptyConfiguration();
  const read = (patch: Record<string, unknown>) => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, dashboard: { ...config.settings.dashboard, ...patch } } })).settings.dashboard;
  const { widths: _widths, fill: _fill, ...older } = config.settings.dashboard;
  expect(parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, dashboard: older } })).settings.dashboard).toMatchObject({ widths: {}, fill: "" });
  expect(read({ widths: { recentActivity: "half", home: "full" }, fill: "recentActivity" })).toMatchObject({ widths: { recentActivity: "half", home: "full" }, fill: "recentActivity" });
  // A stored half for a section that must span the board is accepted and resolved as full, so the list of full-only sections can change.
  const locked = read({ widths: { day: "half", week: "half", school: "half" } });
  expect(locked.widths).toEqual({ day: "half", week: "half", school: "half" });
  expect((["day", "week", "school"] as const).map(key => dashboardWidth(locked, key))).toEqual(["full", "full", "full"]);
  expect(dashboardWidth(locked, "daily")).toBe("half");
  expect(dashboardWidth(locked, "nextPlan")).toBe("full");
  for (const invalid of [{ widths: { shopping: "third" } }, { widths: { unknown: "half" } }, { widths: { showTomorrow: "half" } }, { widths: [] }, { widths: null },
    { fill: "day" }, { fill: "home" }, { fill: null }, { fill: true }]) expect(() => read(invalid)).toThrow();
  expect(() => parseConfiguration(`{"format":"home-harmony-config","version":3,"settings":${JSON.stringify({ ...config.settings, dashboard: { ...config.settings.dashboard, widths: "__WIDTHS__" } }).replace('"__WIDTHS__"', '{"__proto__":"half"}')}}`)).toThrow();

  const backend = server();
  const a = await backend.start(), b = await backend.start();
  a.updateSettings(p => ({ ...p, dashboard: { ...p.dashboard, recentActivity: true, widths: { recentActivity: "half", daily: "full" }, fill: "recentActivity" } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  expect(backup.settings.dashboard).toMatchObject({ widths: { recentActivity: "half", daily: "full" }, fill: "recentActivity" });
  await b.replace(emptyConfiguration()); await b.replace(backup); await a.refresh();
  expect(a.getSnapshot().config.settings.dashboard).toEqual(backup.settings.dashboard);
});

it("defaults old timetables to images and validates calendar roles without accepting event content", () => {
  const config = emptyConfiguration();
  delete config.settings.timetableSettings;
  expect(parseConfiguration(JSON.stringify(config)).settings.timetableSettings).toEqual({});
  expect(parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, timetableSettings: { example: { type: "calendar" } } } })).settings.timetableSettings.example.education).toBe("school");
  for (const settings of [{ type: "unknown" }, { education: "unknown" }, { type: "calendar", calendars: { example: "unknown" } }, { type: "calendar", events: [] }]) {
    expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, timetableSettings: { example: settings } } }))).toThrow();
  }
});

it("shares timetable types and source roles, backs them up and keeps image pages when switching", async () => {
  const backend = server();
  const a = await backend.start(), b = await backend.start();
  const settings: TimetableSettings = { type: "calendar", education: "kindergarten", calendars: { example: ["events", "popupActivities"], notices: ["message", "popupMessages"], closed: ["closures", "popupClosures"], opening: ["hours", "popupHours"], extra: ["events", "popupMeetings"] } };
  a.updateSettings(p => ({ ...p, timetables: { example: ["/example.png"] }, timetableSettings: { example: settings } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  expect(b.getSnapshot().config.settings.timetableSettings.example).toEqual(settings);
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  b.updateSettings(p => ({ ...p, timetableSettings: { example: { ...settings, type: "images" } } }));
  await waitFor(() => expect(b.getSnapshot().dirty).toBe(false));
  expect(b.getSnapshot().config.settings.timetables.example).toEqual(["/example.png"]);
  await b.replace(backup);
  await a.refresh();
  expect(a.getSnapshot().config.settings.timetableSettings.example).toEqual(settings);
});

it("uses School sections for both views and migrates older week-only settings", () => {
  const config = emptyConfiguration();
  const read = (calendars: unknown) => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, timetableSettings: { example: { type: "calendar", calendars } } } })).settings.timetableSettings.example.calendars;
  expect(read({ activities: "events", notices: "message", closed: "closures", opening: "hours" })).toEqual({
    activities: ["events", "popupActivities"], notices: ["message", "popupMessages"], closed: ["closures", "popupClosures"], opening: ["hours", "popupHours"],
  });
  expect(read({ activities: ["events"], notices: ["message", "popup"], extra: ["popup"] })).toEqual({ notices: ["message", "popupMessages"], extra: ["events", "popupActivities"] });
  expect(read({ meetings: ["popupMeetings"], old: ["hours"], mixed: ["closures", "popupHours"] })).toEqual({ meetings: ["events", "popupMeetings"], mixed: ["hours", "popupHours"] });
  expect(read({ activities: ["events"], notices: ["message"] })).toEqual({ activities: ["events", "popupActivities"], notices: ["message", "popupMessages"] });
  expect(read({})).toEqual({});
  const categories = { example: ["events", "popupActivities", "popupMeetings", "hours", "popupHours", "closures", "popupClosures", "message", "popupMessages"] };
  expect(read(categories)).toEqual(categories);
  expect(read(read({ closed: ["closures", "popup"], opening: ["hours", "popup"] }))).toEqual({ closed: ["closures", "popupClosures"], opening: ["hours", "popupHours"] });
  for (const roles of [[], ["unknown"], ["events", "events"], ["popup", "unknown"], "popup"]) expect(() => read({ example: roles })).toThrow();
});

it("restores older settings without artwork and validates artwork in backups", () => {
  const config = emptyConfiguration();
  const appearance = { theme: "light", colorPalette: "rose", compactMode: true };
  const read = (options: object) => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, appearance: { ...appearance, ...options } } })).settings.appearance;
  expect(read({})).toMatchObject({ ...appearance, artwork: "none", plannerArtwork: {} });
  expect(read({ artwork: "paper" })).toMatchObject({ ...appearance, artwork: "paper" });
  expect(() => read({ artwork: "unknown" })).toThrow();
  expect(read({ plannerArtwork: { recentActivity: true, homeStatus: false } }).plannerArtwork).toEqual({ recentActivity: true, homeStatus: false });
  expect(() => read({ plannerArtwork: { unknown: true } })).toThrow();
  expect(() => read({ plannerArtwork: { homework: "yes" } })).toThrow();
});

it("defaults older settings to Pearl and rejects unknown palettes", () => {
  const config = emptyConfiguration();
  const { colorPalette: _colorPalette, ...oldAppearance } = config.settings.appearance;
  expect(parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, appearance: oldAppearance } })).settings.appearance.colorPalette).toBe("pearl");
  config.settings.appearance.colorPalette = "unknown" as never;
  expect(() => parseConfiguration(JSON.stringify(config))).toThrow();
});

it.each(["pearl", "sage", "sand", "dusk", "mist", "rose", "olive", "clay", "lavender", "seafoam", "honey", "slate"] as const)("shares the %s palette and includes it in backups", async colorPalette => {
  const backend = server();
  const a = await backend.start(), b = await backend.start();
  a.updateSettings(p => ({ ...p, appearance: { ...p.appearance, colorPalette } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  expect(b.getSnapshot().config.settings.appearance.colorPalette).toBe(colorPalette);
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  expect(backup.settings.appearance.colorPalette).toBe(colorPalette);
  expect(backup.settings.appearance.theme).toBe("dark");
});

describe("shared configuration", () => {
  it("keeps the snapshot on unchanged polls and publishes upload and connection errors independently", async () => {
    const backend = server();
    const store = await backend.start();
    const initial = store.getSnapshot();
    const notify = vi.fn();
    store.subscribe(notify);
    await store.refresh();
    expect(store.getSnapshot()).toBe(initial);
    expect(notify).not.toHaveBeenCalled();

    const timetableError = { id: "upload-one", member: "home|person.one", message: "Conversion failed." };
    const result = { config: initial.config, revision: "0".repeat(64), timetableError };
    backend.request.mockResolvedValueOnce(response(200, result));
    await store.refresh();
    const failedUpload = store.getSnapshot();
    expect(failedUpload.timetableError).toEqual(timetableError);
    expect(failedUpload.config).toBe(initial.config);
    backend.request.mockResolvedValueOnce(response(200, result));
    await store.refresh();
    expect(store.getSnapshot()).toBe(failedUpload);
    expect(notify).toHaveBeenCalledTimes(1);

    backend.request.mockRejectedValueOnce(new Error("Network unavailable"));
    await store.refresh();
    expect(store.getSnapshot().error).toBe("Network unavailable");
    await store.retry();
    expect(store.getSnapshot()).toEqual(initial);
    expect(store.getSnapshot().config).toBe(initial.config);
    expect(notify).toHaveBeenCalledTimes(3);
  });

  it("discards a failed local edit on explicit reload even at the same server revision", async () => {
    const backend = server();
    const store = await backend.start();
    backend.request.mockRejectedValueOnce(new Error("Network unavailable"));
    store.updateSettings(settings => ({ ...settings, memberOrder: ["unsaved"] }));
    await waitFor(() => expect(store.getSnapshot().error).toBe("Network unavailable"));
    await store.refresh(true);
    expect(store.getSnapshot()).toMatchObject({ dirty: false, error: "", config: backend.current() });
  });

  it("polls upload errors without discarding unsaved settings or their conflict", async () => {
    const backend = server();
    let timetableError = null;
    const send = vi.fn(async (method: "GET" | "PUT", body?: string, revision?: string) => {
      if (method === "PUT") return response(409, {});
      const result = await backend.request(method, body, revision);
      return response(200, { ...await result.json(), timetableError });
    });
    const store = await backend.start(send);
    store.updateSettings(p => ({ ...p, memberOrder: ["unsaved"] }));
    await waitFor(() => expect(store.getSnapshot().error).toMatch(/Another screen/));
    timetableError = { id: "upload-one", member: "home|person.one", message: "This PDF could not be converted." };
    await store.refresh();
    expect(store.getSnapshot()).toMatchObject({ timetableError, dirty: true, error: expect.stringMatching(/Another screen/) });
    expect(store.getSnapshot().config.settings.memberOrder).toEqual(["unsaved"]);
    timetableError = null;
    await store.refresh();
    expect(store.getSnapshot().timetableError).toBeNull();
    expect(send.mock.calls.filter(([method]) => method === "PUT")).toHaveLength(1);
  });

  it("shares settings across devices without uploading a browser's defaults", async () => {
    const backend = server();
    const a = await backend.start(), b = await backend.start();
    expect(backend.request.mock.calls.every(([method]) => method === "GET")).toBe(true);
    a.updateSettings(planner => ({ ...planner, memberOrder: [`${url}|person.one`], hiddenMembers: [`${url}|person.one`] }));
    await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
    await b.refresh();
    expect(b.getSnapshot().config).toEqual(a.getSnapshot().config);
    expect(b.getSnapshot().config.settings.hiddenMembers).toEqual([`${url}|person.one`]);
  });

  it("serializes rapid edits made while a save is pending", async () => {
    const backend = server(), pending = deferred<Response>();
    let first = true;
    const send = vi.fn(async (method: "GET" | "PUT", body?: string, revision?: string) => {
      if (method === "PUT" && first) { first = false; const result = await backend.request(method, body, revision); pending.resolve(result); return hold.promise; }
      return backend.request(method, body, revision);
    });
    const hold = deferred<Response>();
    const store = await backend.start(send);
    store.updateSettings(p => ({ ...p, memberOrder: ["one"] }));
    const firstResult = await pending.promise;
    store.updateSettings(p => ({ ...p, timetableEnabled: { one: true } }));
    hold.resolve(firstResult);
    await waitFor(() => expect(store.getSnapshot().dirty).toBe(false));
    expect(backend.current().settings).toMatchObject({ memberOrder: ["one"], timetableEnabled: { one: true } });
    expect(send.mock.calls.filter(([method]) => method === "PUT")).toHaveLength(2);
  });

  it("preserves an unsaved draft on conflict and only discards it on explicit reload", async () => {
    const backend = server();
    const a = await backend.start(), b = await backend.start();
    a.updateSettings(p => ({ ...p, memberOrder: ["one"] }));
    await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
    b.updateSettings(p => ({ ...p, memberOrder: ["two"] }));
    await waitFor(() => expect(b.getSnapshot().error).toMatch(/Another screen/));
    expect(b.getSnapshot().config.settings.memberOrder).toEqual(["two"]);
    expect(b.getSnapshot().dirty).toBe(true);
    await b.refresh();
    expect(b.getSnapshot().dirty).toBe(true);
    expect(backend.current().settings.memberOrder).toEqual(["one"]);
    await b.refresh(true);
    expect(b.getSnapshot().dirty).toBe(false);
    expect(b.getSnapshot().config).toEqual(backend.current());
  });

  it("retains edits after a network failure and retries only on request", async () => {
    const backend = server();
    let failing = false;
    const send = vi.fn(async (method: "GET" | "PUT", body?: string, revision?: string) => {
      if (method === "PUT" && failing) throw new Error("Network unavailable");
      return backend.request(method, body, revision);
    });
    const store = await backend.start(send);
    failing = true;
    store.updateSettings(p => ({ ...p, memberOrder: ["one"] }));
    await waitFor(() => expect(store.getSnapshot().error).toBe("Network unavailable"));
    await store.refresh();
    expect(send.mock.calls.filter(([method]) => method === "PUT")).toHaveLength(1);
    failing = false;
    await store.retry();
    expect(store.getSnapshot().dirty).toBe(false);
    expect(backend.current().settings.memberOrder).toEqual(["one"]);
  });

  it("does not let a stale read or stopped session overwrite a newer draft", async () => {
    const backend = server(), waiting = deferred<Response>();
    let delay = false;
    const send = vi.fn(async (method: "GET" | "PUT", body?: string, revision?: string) => delay && method === "GET" ? waiting.promise : backend.request(method, body, revision));
    const store = await backend.start(send);
    delay = true;
    const refresh = store.refresh();
    store.updateSettings(p => ({ ...p, memberOrder: ["one"] }));
    store.stop();
    waiting.resolve(response(200, { revision: "0".repeat(64), config: emptyConfiguration() }));
    await refresh;
    expect(store.getSnapshot().config.settings.memberOrder).toEqual(["one"]);
    expect(store.getSnapshot().dirty).toBe(true);
  });

  it("ignores a stale read that arrives after a successful save", async () => {
    const backend = server(), waiting = deferred<Response>();
    let delay = false;
    const send = vi.fn(async (method: "GET" | "PUT", body?: string, revision?: string) => delay && method === "GET" ? waiting.promise : backend.request(method, body, revision));
    const store = await backend.start(send);
    delay = true;
    const refresh = store.refresh();
    store.updateSettings(p => ({ ...p, memberOrder: ["one"] }));
    await waitFor(() => expect(store.getSnapshot().dirty).toBe(false));
    waiting.resolve(response(200, { revision: "0".repeat(64), config: emptyConfiguration() }));
    await refresh;
    expect(store.getSnapshot().config).toEqual(backend.current());
    store.updateSettings(p => ({ ...p, timetableEnabled: { one: true } }));
    await waitFor(() => expect(store.getSnapshot().dirty).toBe(false));
    expect(store.getSnapshot().error).toBe("");
  });
});

it("rejects invalid or unsupported backup files instead of silently dropping their fields", () => {
  const config: Configuration = emptyConfiguration();
  expect(parseConfiguration(JSON.stringify(config))).toEqual(config);
  expect(() => parseConfiguration(JSON.stringify({ ...config, version: 4 }))).toThrow();
  expect(() => parseConfiguration(JSON.stringify({ ...config, refresh_token: "fixture" }))).toThrow();
  config.settings.calendar = { view: "invalid", startDay: "today" } as never;
  expect(() => parseConfiguration(JSON.stringify(config))).toThrow();
});

it("rejects old formats and HA data in settings backups", () => {
  const config = emptyConfiguration();
  expect(() => parseConfiguration(JSON.stringify({ ...config, version: 1 }))).toThrow();
  for (const field of ["events", "items", "people", "states"]) {
    const input = structuredClone(config);
    Object.assign(input.settings, { [field]: [] });
    expect(() => parseConfiguration(JSON.stringify(input))).toThrow();
  }
});

it("shares person colors across screens and restores them from backups", async () => {
  const backend = server();
  const a = await backend.start(), b = await backend.start();
  a.updateSettings(p => ({ ...p, memberColors: { "home|person.example": "#123456" } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  expect(b.getSnapshot().config.settings.memberColors).toEqual({ "home|person.example": "#123456" });
  const backup = parseConfiguration(JSON.stringify(b.getSnapshot().config));
  a.updateSettings(p => ({ ...p, memberColors: { "home|person.example": "#abcdef" } }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  await b.replace(backup);
  await a.refresh();
  expect(a.getSnapshot().config.settings.memberColors).toEqual(backup.settings.memberColors);
});

it("shares language changes, keeps conflicting drafts, and restores the language from backups", async () => {
  const backend = server();
  const a = await backend.start(), b = await backend.start();
  a.updateSettings(p => ({ ...p, language: "nb" }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  b.updateSettings(p => ({ ...p, appearance: { ...p.appearance, compactMode: true } }));
  await waitFor(() => expect(b.getSnapshot().error).toMatch(/Another screen/));
  expect(backend.current().settings.language).toBe("nb");
  await b.refresh(true);
  expect(b.getSnapshot().config.settings.language).toBe("nb");
  const backup = structuredClone(b.getSnapshot().config);
  a.updateSettings(p => ({ ...p, language: "en" }));
  await waitFor(() => expect(a.getSnapshot().dirty).toBe(false));
  await b.refresh();
  expect(b.getSnapshot().config.settings.language).toBe("en");
  await b.replace(backup);
  await a.refresh();
  expect(a.getSnapshot().config.settings.language).toBe("nb");
});

it("keeps older backups vehicle-free and rejects duplicate or invalid vehicle references", () => {
  const config = emptyConfiguration();
  delete config.settings.vehicles;
  expect(parseConfiguration(JSON.stringify(config)).settings.vehicles).toEqual([]);
  const car = { id: "fictional-registry-id", name: "Example car" };
  for (const selection of [car, { ...car, imageEntity: "home|image.example" },
    { ...car, id: "teslamate:example", commandVehicleId: car.id, imageEntity: "home|image.example", addressEntity: "home|sensor.example_address" }]) {
    const backup = { ...config, settings: { ...config.settings, vehicles: [selection] } };
    expect(parseConfiguration(JSON.stringify(backup)).settings.vehicles).toEqual([selection]);
  }
  for (const vehicles of [[car, car], [{ ...car, id: "" }], [{ ...car, commandVehicleId: "" }], [{ ...car, addressEntity: "" }], [null]]) {
    expect(() => parseConfiguration(JSON.stringify({ ...config, settings: { ...config.settings, vehicles } }))).toThrow();
  }
});
