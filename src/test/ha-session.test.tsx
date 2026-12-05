import { configuredCard } from "./device-card-fixtures";
import { chooseEntity } from "./entity-picker-helpers";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { MemoryRouter } from "react-router-dom";
import { AppProvider } from "@/contexts/AppProvider";
import { useApp } from "@/contexts/AppContext";
import { SmartHomeCard } from "@/components/devices/SmartHomeCard";
import * as cardFrame from "@/components/devices/CardFrame";
import * as ha from "home-assistant-js-websocket";
import type { Connection, HassEntities } from "home-assistant-js-websocket";
import { HomeAssistantClient } from "@/lib/home-assistant";
import * as familyCalendar from "@/lib/family-calendar";
import App from "@/App";
import { PinPadModal } from "@/components/devices/PinPadModal";
import { adminUser, config, registries, services, states as deviceStates, state, user } from "./ha-fixtures";
import { configurationSnapshot } from "./configuration-snapshot.mjs";
import { emptyConfiguration, emptyPlanner } from "../../shared/configuration";
import { timetableUploadPath } from "../../shared/timetables";
import { musicFolder, sonosEntities, sonosServices } from "./sonos-fixtures";
import { restoreRealTimers } from "./timers";

const states: HassEntities = { "person.everyone": state("person.everyone", "home", { friendly_name: "Everyone" }), ...deviceStates };

vi.mock("home-assistant-js-websocket", async importOriginal => ({
  ...await importOriginal<typeof import("home-assistant-js-websocket")>(),
  createConnection: vi.fn(), subscribeEntities: vi.fn(), getConfig: vi.fn(), getUser: vi.fn(), getServices: vi.fn(), callService: vi.fn(),
}));
class FakeConnection {
  connected = true;
  haVersion = "2026.10.0";
  listeners = new Map<string, Set<() => void>>();
  subscriptions = new Map<string, () => void>();
  entityCallback?: (states: HassEntities) => void;
  unsubscribeEntities = vi.fn();
  unsubscribeEvent = vi.fn(async () => {});
  close = vi.fn(() => { this.connected = false; });
  addEventListener = (name: string, listener: () => void) => { if (!this.listeners.has(name)) this.listeners.set(name, new Set()); this.listeners.get(name).add(listener); };
  removeEventListener = (name: string, listener: () => void) => { this.listeners.get(name)?.delete(listener); };
  subscribeEvents = vi.fn(async (callback: () => void, event: string) => { this.subscriptions.set(event, callback); return this.unsubscribeEvent; });
  subscribeMessage = vi.fn(async (_callback: (message: { events: unknown }) => void, _message: { type: string; entity_id: string; start: string; end: string }, _options: { resubscribe: boolean }): Promise<() => Promise<void>> => { throw { code: "unknown_command" }; });
  sendMessagePromise = vi.fn(async ({ type }: { type: string; entity_id?: string }): Promise<unknown> => ({ "config/area_registry/list": registries.areas, "config/device_registry/list": registries.devices, "config/entity_registry/list": registries.entities })[type]);
  emit(name: string) { this.connected = name === "ready"; this.listeners.get(name)?.forEach(listener => listener()); }
}
let conn: FakeConnection;
let serverConfig = emptyConfiguration();
const savedSettings = () => ({ ...serverConfig.settings, events: [], items: [] });
let haFetch = vi.fn();
const setHaFetch = (mock: typeof haFetch) => { haFetch = mock; };
const seedSettings = (value: Record<string, unknown>) => {
  const { events, items, ...settings } = value;
  if (settings.homeEntities && !Array.isArray(settings.homeEntities)) settings.homeEntities = Object.values(settings.homeEntities)[0];
  serverConfig = { ...emptyConfiguration(), settings: { ...emptyPlanner(), ...settings } };
};
let clients: HomeAssistantClient[];
const newClient = () => { const client = new HomeAssistantClient(); clients.push(client); return client; };
const connectedClient = async () => {
  const client = newClient();
  await client.connect();
  await waitFor(() => expect(client.getSnapshot().status).toBe("connected"));
  return client;
};
const confirmAction = async (name: string) => { await act(async () => { fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name })); }); };
const navigate = async (name: string) => {
  fireEvent.click(within(screen.getByRole("navigation", { name: "Main navigation" })).getByRole("link", { name }));
  await screen.findByRole("heading", { level: 1, name });
};
const deferred = <T,>() => { let resolve: (value: T) => void; let reject: (error: unknown) => void; const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve: resolve!, reject: reject! }; };

it("renders a card only when its main or supporting entity changes", async () => {
  const main = state("sensor.main", "12"), linked = state("sensor.linked", "34"), other = state("sensor.other", "56");
  const snapshot = { [main.entity_id]: main, [linked.entity_id]: linked, [other.entity_id]: other };
  function Cards() {
    const { currentHome } = useApp();
    const find = (id: string) => currentHome.entities.find(entity => entity.entityId === id);
    return <><SmartHomeCard title="Meter" entity={find(main.entity_id)} entities={[find(linked.entity_id)].filter(Boolean)} />
      <SmartHomeCard title="Second meter" entity={find(other.entity_id)} /></>;
  }
  const frame = vi.spyOn(cardFrame, "CardFrame");
  try {
    render(<AppProvider><MemoryRouter><Cards /></MemoryRouter></AppProvider>);
    await waitFor(() => expect(conn.entityCallback).toBeDefined());
    act(() => conn.entityCallback(snapshot));
    expect(await screen.findByText("34")).toBeVisible();
    frame.mockClear();
    act(() => conn.entityCallback({ ...snapshot, "sensor.unrelated": state("sensor.unrelated", "78") }));
    expect(frame).not.toHaveBeenCalled();
    const linkedUpdate = { ...snapshot, [linked.entity_id]: { ...linked, state: "45" } };
    act(() => conn.entityCallback(linkedUpdate));
    expect(screen.getByText("45")).toBeVisible();
    expect(frame.mock.calls.map(([props]) => props.title)).toEqual(["Meter"]);
    frame.mockClear();
    act(() => conn.entityCallback({ ...linkedUpdate, [main.entity_id]: { ...main, state: "91" } }));
    expect(screen.getByText("91")).toBeVisible();
    expect(frame.mock.calls.map(([props]) => props.title)).toEqual(["Meter"]);
  } finally { frame.mockRestore(); }
});

it("subscribes to selected notification events, rejects stale callbacks and cleans up late subscriptions", async () => {
  vi.mocked(ha.getUser).mockResolvedValue(adminUser);
  const client = await connectedClient(), controller = new AbortController(), receive = vi.fn();
  const pending = deferred<() => Promise<void>>(), unsubscribe = vi.fn(async () => {});
  conn.subscribeMessage.mockImplementationOnce(() => pending.promise);
  client.watchEvents("example_event", controller.signal, receive);
  const call = conn.subscribeMessage.mock.calls[conn.subscribeMessage.mock.calls.length - 1];
  expect(call[1]).toEqual({ type: "subscribe_events", event_type: "example_event" });
  expect(call[2]).toEqual({ resubscribe: false });
  const callback = call[0] as unknown as (event: unknown) => void;
  callback({ event_type: "example_event", data: { action: "pressed" } });
  expect(receive).toHaveBeenCalledOnce();
  conn.emit("disconnected");
  callback({ event_type: "example_event", data: { action: "pressed" } });
  expect(receive).toHaveBeenCalledOnce();
  controller.abort();
  pending.resolve(unsubscribe);
  await waitFor(() => expect(unsubscribe).toHaveBeenCalledOnce());
});

it("never sends subscribe_events outside Home Assistant's allowlist for a user who is not an administrator, or before the user is loaded", async () => {
  const subscribed = () => conn.subscribeMessage.mock.calls.flatMap(([, message]) => (message as { type: string }).type === "subscribe_events" ? [(message as unknown as { event_type: string }).event_type] : []);
  const client = await connectedClient();
  expect(client.isAdmin()).toBe(false);
  const refused = vi.fn(), allowed = vi.fn();
  client.watchEvents("example_event", new AbortController().signal, refused);
  expect(refused).toHaveBeenCalledWith(null);
  client.watchEvents("state_changed", new AbortController().signal, allowed);
  expect(subscribed()).toEqual(["state_changed"]);
  // Home Assistant's own registry updates stay on the allowlist and keep refreshing metadata.
  expect(conn.subscribeEvents.mock.calls.map(([, event]) => event)).toEqual(["area_registry_updated", "device_registry_updated", "entity_registry_updated", "service_registered", "service_removed"]);

  // A user that could not be loaded is unknown, and unknown is treated as not an administrator.
  vi.mocked(ha.getUser).mockRejectedValue({ code: "unknown_error" });
  conn = new FakeConnection();
  vi.mocked(ha.createConnection).mockResolvedValue(conn as unknown as Connection);
  const unknown = await connectedClient();
  expect(unknown.isAdmin()).toBeUndefined();
  unknown.watchEvents("example_event", new AbortController().signal, vi.fn());
  expect(subscribed()).toEqual([]);

  vi.mocked(ha.getUser).mockResolvedValue(adminUser);
  conn = new FakeConnection();
  vi.mocked(ha.createConnection).mockResolvedValue(conn as unknown as Connection);
  const admin = await connectedClient();
  admin.watchEvents("example_event", new AbortController().signal, vi.fn());
  expect(subscribed()).toEqual(["example_event"]);
});

it("starts without browser storage and keeps shared settings usable after HA disconnects", async () => {
  vi.spyOn(localStorage, "getItem").mockImplementation(() => { throw new Error("Browser storage disabled"); });
  vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("Browser storage disabled"); });
  const client = newClient();
  client.start();
  await waitFor(() => expect(client.getSnapshot().status).toBe("connected"));
  const options = vi.mocked(ha.createConnection).mock.calls[0][0];
  expect(options.auth.accessToken).toBe("server-managed");
  expect(options.auth.data.hassUrl).toBe(window.location.origin);
  client.disconnect();
  expect((await client.configurationRequest("GET")).ok).toBe(true);
  expect(localStorage.getItem).not.toHaveBeenCalled();
  expect(localStorage.setItem).not.toHaveBeenCalled();
});

it("uploads raw PDF bytes and loads binary images without leaking the token into URLs", async () => {
  const client = await connectedClient();
  const bytes = new Uint8Array([137, 80, 78, 71, 0, 255]);
  const fetch = vi.fn().mockImplementation(async () => new Response(bytes, { headers: { "Content-Type": "image/png" } }));
  setHaFetch(fetch);
  const image = await client.storageRequest("/api/timetables/morgan/00000000-0000-4000-8000-000000000000/1.png");
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(bytes);
  const pdf = new File(["%PDF-1.4"], "week.pdf", { type: "application/pdf" });
  const path = timetableUploadPath("home|person.morgan");
  await client.storageRequest(path, { method: "POST", body: pdf, headers: { "Content-Type": "application/pdf" } });
  expect(haFetch).toHaveBeenLastCalledWith(path, expect.objectContaining({ method: "POST", body: pdf, redirect: "error", credentials: "same-origin", headers: { "Content-Type": "application/pdf" } }));
  await expect(client.storageRequest("https://other.example/api/timetables")).rejects.toThrow("dashboard API path");
  expect(haFetch).toHaveBeenCalledTimes(2);
});

it("confirms PDF uploads, preserves failed drafts, refreshes private previews and keeps them available while HA is offline", async () => {
  vi.stubEnv("MODE", "production");
  const instance = "http://ha.local:8123", previousInstance = "http://old-ha.local:8123";
  const member = `home|person.morgan`;
  const imagePath = "/api/timetables/morgan/00000000-0000-4000-8000-000000000000/1.png";
  const saved = serverConfig = { ...emptyConfiguration(), settings: { ...emptyPlanner(), timetableEnabled: { [member]: true }, timetables: { [member]: ["/previous.png"] } } };
  const post = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: "Invalid PDF; previous timetable kept." }), { status: 400 })).mockImplementationOnce(async () => {
    saved.settings.timetables[member] = [imagePath];
    return new Response(JSON.stringify({ message: "Timetable uploaded.", pages: 1 }));
  });
  const fetch = vi.fn().mockImplementation(async (path: string, options: RequestInit) => {
    if (options.method === "POST") return post(path, options);
    if (path === "/api/config") return new Response(JSON.stringify(configurationSnapshot(saved)));
    if (path === imagePath) return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "Content-Type": "image/png" } });
    throw new Error(`Unexpected request ${path}`);
  });
  setHaFetch(fetch);
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: vi.fn(() => "blob:private-timetable"), revokeObjectURL: vi.fn() }));
  vi.mocked(ha.subscribeEntities).mockImplementation((connection, callback) => {
    conn.entityCallback = callback;
    queueMicrotask(() => callback({ ...states, "person.morgan": state("person.morgan", "home", { friendly_name: "Morgan" }) }));
    return conn.unsubscribeEntities;
  });
  window.history.replaceState(null, "", "/settings/timetables");
  const view = render(<App />);
  const picker = await screen.findByLabelText("Upload Morgan timetable PDF");
  await waitFor(() => expect(picker).toBeEnabled());
  expect(screen.getByLabelText("Morgan upload URL")).toHaveValue(new URL(timetableUploadPath(member), window.location.origin).href);
  fireEvent.click(screen.getByRole("button", { name: "Change timetable images" }));
  fireEvent.change(screen.getByLabelText("Morgan timetable image URLs"), { target: { value: "/unfinished-draft.png" } });
  const pdf = new File(["%PDF-1.4"], "week.pdf", { type: "application/pdf" });
  fireEvent.change(picker, { target: { files: [pdf] } });
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
  expect(post).not.toHaveBeenCalled();
  fireEvent.change(picker, { target: { files: [pdf] } });
  await confirmAction("Upload PDF");
  expect(within(screen.getByRole("alertdialog")).getByRole("alert")).toHaveTextContent("Invalid PDF");
  expect(screen.getByLabelText("Morgan timetable image URLs")).toHaveValue("/unfinished-draft.png");
  expect(saved.settings.timetables[member]).toEqual(["/previous.png"]);
  await confirmAction("Upload PDF");
  expect(post).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenLastCalledWith(timetableUploadPath(member), expect.objectContaining({ body: pdf }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Morgan timetable image URLs")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Change timetable images" }));
  expect(screen.getByLabelText("Morgan timetable image URLs")).toHaveValue(imagePath);
  act(() => conn.emit("disconnected"));
  expect(picker).toBeEnabled();
  fireEvent.click(screen.getByRole("link", { name: "School" }));
  await waitFor(() => expect(screen.getByRole("img", { name: "Morgan’s school timetable" })).toHaveAttribute("src", "blob:private-timetable"));
  view.unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:private-timetable");
});
beforeEach(() => {

  vi.clearAllMocks();
  clients = [];
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { get length() { return storage.size; }, key: (i: number) => [...storage.keys()][i], getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
  sessionStorage.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  window.history.replaceState(null, "", "/");
  conn = new FakeConnection();
  serverConfig = emptyConfiguration();
  setHaFetch(vi.fn().mockResolvedValue(new Response("[]")));
  vi.stubGlobal("fetch", vi.fn(async (path: string, options: RequestInit = {}) => {
    if (path === "/api/runtime") return new Response(JSON.stringify({ homeAssistantUrl: "http://ha.local:8123" }));
    if (path === "/api/config") {
      if (options.method === "PUT") serverConfig = JSON.parse(String(options.body));
      return new Response(JSON.stringify(configurationSnapshot(serverConfig)));
    }
    return haFetch(path, options);
  }));
  vi.mocked(ha.createConnection).mockResolvedValue(conn as unknown as Connection);
  vi.mocked(ha.getConfig).mockResolvedValue(config);
  vi.mocked(ha.getUser).mockResolvedValue(user);
  vi.mocked(ha.getServices).mockResolvedValue(services);
  vi.mocked(ha.subscribeEntities).mockImplementation((connection, callback) => {
    const fake = connection as unknown as FakeConnection;
    fake.entityCallback = callback;
    queueMicrotask(() => callback(states));
    return fake.unsubscribeEntities;
  });
  vi.mocked(ha.callService).mockResolvedValue({});
});
afterEach(() => { cleanup(); clients.forEach(client => client.dispose()); restoreRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("skips both weekly grids on sensor updates and refreshes both when a person changes", async () => {
  const rows = vi.spyOn(familyCalendar, "weekEventRows");
  render(<App />);
  const week = () => within(screen.getByRole("region", { name: "Family weekly calendar" }));
  await screen.findByRole("region", { name: "Family weekly calendar" });
  await week().findByRole("rowheader", { name: "Everyone" });
  await navigate("Calendar");
  await week().findByRole("rowheader", { name: "Everyone" });
  await navigate("Today");

  rows.mockClear();
  const updated = { ...states, "sensor.power": state("sensor.power", "42") };
  act(() => conn.entityCallback(updated));
  expect(rows).not.toHaveBeenCalled();

  act(() => conn.entityCallback({ ...updated, "person.everyone": state("person.everyone", "home", { friendly_name: "New name" }) }));
  expect(await week().findByRole("rowheader", { name: "New name" })).toBeVisible();
  expect(rows).toHaveBeenCalled();
  await navigate("Calendar");
  expect(week().getByRole("rowheader", { name: "New name" })).toBeVisible();
});

it.each(["/", "/calendar"])("loads uploaded person photos and falls back to initials from %s", async path => {
  const photo = "/api/image/serve/0123456789abcdef0123456789abcdef/original";
  vi.stubGlobal("Image", class extends EventTarget {
    complete = false;
    naturalWidth = 0;
    source = "";
    get src() { return this.source; }
    set src(value: string) {
      this.source = value; this.complete = false; this.naturalWidth = 0;
      queueMicrotask(() => { this.complete = true; this.naturalWidth = value === photo ? 256 : 0; this.dispatchEvent(new Event(value === photo ? "load" : "error")); });
    }
  });
  const person = (picture?: unknown) => ({ ...states, "person.morgan": state("person.morgan", "home", { friendly_name: "Morgan", entity_picture: picture }) });
  vi.mocked(ha.subscribeEntities).mockImplementation((_connection, callback) => {
    conn.entityCallback = callback;
    queueMicrotask(() => callback(person(photo)));
    return conn.unsubscribeEntities;
  });
  window.history.replaceState(null, "", path);
  render(<App />);
  const row = await screen.findByRole("rowheader", { name: "Morgan" });
  await waitFor(() => expect(row.querySelector("img")).toHaveAttribute("src", photo));
  expect(row.querySelector("img")).toHaveAttribute("alt", "");
  act(() => conn.entityCallback?.(person(photo.replace("original", "256x256"))));
  await waitFor(() => expect(row.querySelector("img")).toBeNull());
  expect(within(row).getByText("M")).toBeVisible();
  act(() => conn.entityCallback?.(person(photo)));
  await waitFor(() => expect(row.querySelector("img")).toHaveAttribute("src", photo));
  for (const picture of [undefined, 42, "https://other.example/photo.png"]) {
    act(() => conn.entityCallback?.(person(picture)));
    await waitFor(() => expect(row.querySelector("img")).toBeNull());
    expect(within(row).getByText("M")).toBeVisible();
  }
});

it("shows the morning notification on the front page, updates live, and hides stale or invalid summaries", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Already the next day in the home's timezone, even though UTC is still Sunday.
  vi.setSystemTime(new Date("2026-10-18T22:05:00Z"));
  render(<App />);
  await waitFor(() => expect(conn.entityCallback).toBeDefined());
  expect(screen.queryByRole("region", { name: "Morning summary" })).not.toBeInTheDocument();

  const entityId = "sensor.afterglow_morning_summary";
  const message = `🏡 Household: ${"Remember today's plans. ".repeat(11)}\n\n🧑 Parent: Bring gym shoes.`;
  const publish = (date: string, value: unknown, title?: unknown, icon?: unknown, icon_name?: unknown) => act(() => conn.entityCallback?.({ ...states, [entityId]: state(entityId, date, { message: value, title, icon, icon_name }) }));
  publish("2026-10-19", message);
  const panel = await screen.findByRole("region", { name: "Morning summary" });
  expect(message.length).toBeGreaterThan(255);
  expect(panel.querySelector("p")?.textContent).toBe(message);
  expect(panel.querySelector("p")).toHaveClass("whitespace-pre-wrap", "break-words");

  for (const title of ["  Today's plans  ", "Updated <b>summary</b>"]) {
    publish("2026-10-19", message, title);
    expect(screen.getByRole("region", { name: title.trim() })).toBe(panel);
    expect(within(panel).getByRole("heading", { level: 2, name: title.trim() })).toBeVisible();
    expect(panel.querySelector("b")).toBeNull();
  }
  for (const title of [undefined, null, "", "  ", 42, { text: "Title" }]) {
    publish("2026-10-19", message, title);
    expect(screen.getByRole("region", { name: "Morning summary" })).toBe(panel);
    expect(within(panel).getByRole("heading", { level: 2, name: "Morning summary" })).toBeVisible();
  }

  for (const [name, mdi] of [
    ["sunrise", "weather-sunset-up"], ["sun", "weather-sunny"], ["moon", "weather-night"],
    ["coffee", "coffee"], ["calendar-days", "calendar"], ["calendar-check", "calendar-check"],
    ["clipboard-list", "clipboard-list"], ["list-checks", "format-list-checks"], ["bell", "bell"], ["house", "home"],
  ]) {
    for (const icon of [name, `lucide:${name}`, ` mdi:${mdi} `]) {
      publish("2026-10-19", message, undefined, icon);
      const svg = within(panel).getByRole("heading", { level: 2 }).querySelector("svg");
      expect(svg).toHaveClass(`lucide-${name}`);
      expect(svg).toHaveAttribute("aria-hidden", "true");
    }
  }
  for (const icon of [undefined, null, "", "  ", 42, { name: "coffee" }, "mdi:unknown-icon", "constructor"]) {
    publish("2026-10-19", message, undefined, icon);
    expect(within(panel).getByRole("heading", { level: 2 }).querySelector("svg")).toHaveClass("lucide-sunrise");
    publish("2026-10-19", message, undefined, "mdi:coffee", icon);
    expect(within(panel).getByRole("heading", { level: 2 }).querySelector("svg")).toHaveClass("lucide-coffee");
    publish("2026-10-19", message, undefined, "mdi:unknown-icon", icon);
    expect(within(panel).getByRole("heading", { level: 2 }).querySelector("svg")).toHaveClass("lucide-sunrise");
  }
  for (const [iconName, expected] of [["sun", "sun"], [" lucide:moon ", "moon"], ["mdi:calendar", "calendar-days"]]) {
    publish("2026-10-19", message, undefined, "mdi:coffee", iconName);
    expect(within(panel).getByRole("heading", { level: 2 }).querySelector("svg")).toHaveClass(`lucide-${expected}`);
  }

  publish("2026-10-19", "🏡 Household: Updated plans. <b>Bring food.</b>");
  expect(panel).toHaveTextContent("Updated plans. <b>Bring food.</b>");
  expect(panel.querySelector("b")).toBeNull();
  act(() => conn.emit("disconnected"));
  expect(within(panel).getByText("Cached summary · Home Assistant is offline.")).toBeInTheDocument();
  act(() => conn.emit("ready"));
  publish("2026-10-19", message);
  await waitFor(() => expect(screen.queryByText("Cached summary · Home Assistant is offline.")).not.toBeInTheDocument());

  for (const [date, value] of [
    ["2026-10-18", message], ["2026-10-20", message], ["unavailable", message],
    ["unknown", message], ["2026-10-19", "  "], ["2026-10-19", null], ["2026-10-19", { text: message }],
  ] as const) {
    publish(date, value);
    expect(screen.queryByRole("region", { name: "Morning summary" })).not.toBeInTheDocument();
  }
  publish("2026-10-19", message);
  expect(screen.getByRole("region", { name: "Morning summary" })).toBeInTheDocument();
  act(() => conn.entityCallback?.(states));
  expect(screen.queryByRole("region", { name: "Morning summary" })).not.toBeInTheDocument();
  expect(ha.callService).not.toHaveBeenCalled();
});

it("shows ordered morning messages with matching faces and emoji fallbacks", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-18T22:05:00Z"));
  const photo = "/api/image/serve/0123456789abcdef0123456789abcdef/original";
  vi.stubGlobal("Image", class extends EventTarget {
    complete = true;
    naturalWidth = 256;
    set src(_value: string) { queueMicrotask(() => this.dispatchEvent(new Event("load"))); }
  });
  render(<App />);
  await waitFor(() => expect(conn.entityCallback).toBeDefined());
  const entityId = "sensor.afterglow_morning_summary";
  const messages = [
    { key: "felles", name: "Household", emoji: "🏡", text: "Shared plans." },
    { key: "example", name: "Display label", emoji: "🧑", text: "First line.\nSecond line. <b>Plain text.</b>" },
    { key: "morgan", name: "Morgan", emoji: "🧒", text: "Another message." },
    { key: "unknown", name: "Visitor", emoji: "👋", text: "Visitor message." },
    { key: "alex", name: "Ambiguous name", emoji: "🦊", text: "Do not guess a face." },
  ];
  const publish = (value: unknown, message: unknown = "Legacy block.", date = "2026-10-19") => act(() => conn.entityCallback?.({
    ...states,
    "person.example": state("person.example", "home", { friendly_name: "Example person", entity_picture: photo }),
    "person.other": state("person.other", "home", { friendly_name: "Morgan Example" }),
    "person.alex_one": state("person.alex_one", "home", { friendly_name: "Alex One" }),
    "person.alex_two": state("person.alex_two", "home", { friendly_name: "Alex Two" }),
    [entityId]: state(entityId, date, { messages: value, message, title: "Today's briefing", icon_name: "coffee" }),
  }));
  publish(messages, null);
  const panel = await screen.findByRole("region", { name: "Today's briefing" });
  const rows = within(panel).getAllByRole("listitem");
  expect(rows.map(row => row.querySelector("h3")?.textContent)).toEqual(messages.map(entry => entry.name));
  expect(rows.map(row => row.querySelector("p")?.textContent)).toEqual(messages.map(entry => entry.text));
  expect(within(panel).getByRole("heading", { level: 2 }).querySelector("svg")).toHaveClass("lucide-coffee");
  await waitFor(() => expect(rows[1].querySelector("img")).toHaveAttribute("src", photo));
  expect(rows[2].querySelector(".member-avatar")).toHaveAttribute("aria-label", "Morgan Example");
  expect(rows[0]).toHaveTextContent("🏡");
  expect(rows[3]).toHaveTextContent("👋");
  expect(rows[4]).toHaveTextContent("🦊");
  expect(panel.querySelector("b")).toBeNull();
  expect(within(panel).queryByText("Legacy block.")).not.toBeInTheDocument();
  publish([null, 42, {}, { ...messages[0], text: " " }, ...messages]);
  expect(within(panel).getAllByRole("listitem")).toHaveLength(messages.length);
  for (const value of [undefined, null, [], "[]", {}, [null, { text: "Invalid entry" }]]) {
    publish(value);
    expect(within(panel).getByText("Legacy block.")).toBeVisible();
    expect(within(panel).queryByRole("list")).not.toBeInTheDocument();
  }
  for (const date of ["2026-10-18", "2026-10-20", "unknown", "unavailable"]) {
    publish(messages, "Legacy block.", date);
    expect(screen.queryByRole("region", { name: "Today's briefing" })).not.toBeInTheDocument();
  }
  expect(ha.callService).not.toHaveBeenCalled();
});

it.each([
  ["script.morning_summary_voice", "script.morning_summary_voice", "input_boolean.example_playback"],
  ["script.example_voice", "script.example_voice", "home|input_boolean.example_playback"],
  ["home|script.example_voice", "script.example_voice", "home|input_boolean.example_playback"],
])("plays the morning summary with %s only when the selected helper is on and blocks duplicate, unavailable and offline starts", async (selected, scriptId, playbackEntity) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-19T06:00:00Z"));
  vi.mocked(ha.getServices).mockResolvedValue({ ...services, script: { turn_on: { fields: {} } } });
  serverConfig.settings.morningSummaryEntity = "home|sensor.example_summary";
  serverConfig.settings.morningSummaryScript = selected;
  serverConfig.settings.morningSummaryPlaybackEntity = playbackEntity;
  render(<App />);
  await waitFor(() => expect(conn.entityCallback).toBeDefined());
  const summaryId = "sensor.example_summary";
  const publish = (scriptState?: string, playbackState: string | null = "on") => act(() => conn.entityCallback?.({
    ...states,
    [summaryId]: state(summaryId, "2026-10-19", { message: "God morgen! Husk gymtøy." }),
    ...(scriptState ? { [scriptId]: state(scriptId, scriptState) } : {}),
    ...(playbackState ? { "input_boolean.example_playback": state("input_boolean.example_playback", playbackState) } : {}),
  }));
  publish();
  const panel = await screen.findByRole("region", { name: "Morning summary" });
  expect(within(panel).queryByRole("button", { name: "Play summary" })).not.toBeInTheDocument();
  expect(within(panel).queryByRole("alert")).not.toBeInTheDocument();
  publish("off");
  const play = within(panel).getByRole("button", { name: "Play summary" });
  await waitFor(() => expect(play).toBeEnabled());
  for (const playbackState of ["off", "unknown", "unavailable", "true", null]) {
    publish("off", playbackState);
    expect(play).toBeDisabled();
    fireEvent.click(play);
    publish("off", "on");
    expect(play).toBeEnabled();
  }
  expect(ha.callService).not.toHaveBeenCalled();

  const request = deferred<object>();
  vi.mocked(ha.callService).mockReturnValueOnce(request.promise);
  fireEvent.click(play);
  fireEvent.click(play);
  expect(ha.callService).toHaveBeenCalledExactlyOnceWith(conn, "script", "turn_on", { variables: { summary_entity: summaryId } }, { entity_id: scriptId });
  expect(play).toBeDisabled();
  expect(play).toHaveTextContent("Preparing summary…");
  publish("on");
  await act(async () => request.resolve({}));
  expect(play).toBeDisabled();
  publish("off");
  expect(play).toBeEnabled();

  vi.mocked(ha.callService).mockRejectedValueOnce(new Error("Permission denied"));
  fireEvent.click(play);
  expect(await within(panel).findByRole("alert")).toHaveTextContent("Home Assistant rejected or did not acknowledge the command");
  expect(play).toBeEnabled();
  for (const scriptState of ["unknown", "unavailable", "on"]) {
    publish(scriptState);
    expect(play).toBeDisabled();
    fireEvent.click(play);
  }
  publish();
  expect(within(panel).queryByRole("button")).not.toBeInTheDocument();
  expect(within(panel).queryByRole("alert")).not.toBeInTheDocument();
  publish("off");
  act(() => conn.emit("disconnected"));
  const offlinePlay = within(panel).getByRole("button", { name: "Play summary" });
  expect(offlinePlay).toBeDisabled();
  fireEvent.click(offlinePlay);
  expect(ha.callService).toHaveBeenCalledTimes(2);
});

it.each([true, false])("opens the summary from Everyone’s day with the panel enabled=%s and plays only from the dialog", async panelEnabled => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-19T06:00:00Z"));
  vi.mocked(ha.getServices).mockResolvedValue({ ...services, script: { turn_on: { fields: {} } } });
  serverConfig.settings.dashboard.morningSummary = panelEnabled;
  serverConfig.settings.dashboard.hideMorningSummaryContent = true;
  serverConfig.settings.dashboard.daySummaryPlayback = true;
  serverConfig.settings.morningSummaryPlaybackEntity = "input_boolean.example_playback";
  render(<App />);
  await waitFor(() => expect(conn.entityCallback).toBeDefined());
  const summaryId = "sensor.afterglow_morning_summary", scriptId = "script.morning_summary_voice";
  const publish = (date = "2026-10-19", message: unknown = "Example summary.", helper = "on") => act(() => conn.entityCallback?.({
    ...states,
    [summaryId]: state(summaryId, date, { message }),
    [scriptId]: state(scriptId, "off"),
    "input_boolean.example_playback": state("input_boolean.example_playback", helper),
  }));
  publish();
  const day = await screen.findByRole("region", { name: "Everyone’s day" });
  const show = within(day).getByRole("button", { name: "Show morning summary" });
  expect(within(day).queryByRole("button", { name: "Play summary" })).not.toBeInTheDocument();
  expect(screen.queryByText("Example summary.")).not.toBeInTheDocument();
  const panelPlay = panelEnabled ? screen.getByRole("button", { name: "Play summary" }) : undefined;
  publish("2026-10-19", "Example summary.", "off");
  fireEvent.click(show);
  const modal = screen.getByRole("dialog", { name: "Morning summary" });
  expect(within(modal).getByText("Example summary.")).toBeVisible();
  const play = within(modal).getByRole("button", { name: "Play summary" });
  expect(play).toBeDisabled();
  fireEvent.click(play);
  expect(ha.callService).not.toHaveBeenCalled();
  publish();
  const request = deferred<object>();
  vi.mocked(ha.callService).mockReturnValueOnce(request.promise);
  fireEvent.click(play);
  if (panelPlay) expect(panelPlay).toBeDisabled();
  for (const button of screen.getAllByRole("button", { name: "Preparing summary…" })) {
    expect(button).toBeDisabled();
    fireEvent.click(button);
  }
  expect(ha.callService).toHaveBeenCalledExactlyOnceWith(conn, "script", "turn_on", { variables: { summary_entity: summaryId } }, { entity_id: scriptId });
  await act(async () => request.reject(new Error("Permission denied")));
  expect(await within(modal).findByRole("alert")).toHaveTextContent("Home Assistant rejected or did not acknowledge the command");
  expect(play).toBeEnabled();
  for (const [date, message] of [["2026-10-18", "Old summary."], ["unavailable", "Example summary."], ["2026-10-19", " "], ["2026-10-19", null]]) {
    publish(date, message);
    expect(within(day).queryByRole("button", { name: "Show morning summary" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Morning summary" })).not.toBeInTheDocument();
  }
  publish();
  act(() => conn.emit("disconnected"));
  fireEvent.click(within(day).getByRole("button", { name: "Show morning summary" }));
  const offlineModal = screen.getByRole("dialog", { name: "Morning summary" });
  expect(within(offlineModal).getByText("Example summary.")).toBeVisible();
  expect(within(offlineModal).getByText("Cached summary · Home Assistant is offline.")).toBeVisible();
  expect(within(offlineModal).getByRole("button", { name: "Play summary" })).toBeDisabled();
  expect(ha.callService).toHaveBeenCalledTimes(1);
});

it("opens the summary dialog without a configured playback script", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-19T06:00:00Z"));
  serverConfig.settings.dashboard.morningSummary = false;
  serverConfig.settings.dashboard.daySummaryPlayback = true;
  serverConfig.settings.morningSummaryScript = "";
  render(<App />);
  await waitFor(() => expect(conn.entityCallback).toBeDefined());
  act(() => conn.entityCallback?.({ ...states,
    "sensor.afterglow_morning_summary": state("sensor.afterglow_morning_summary", "2026-10-19", { message: "Example summary.", title: "Today's briefing", icon_name: "coffee" }),
  }));
  const show = await screen.findByRole("button", { name: "Show morning summary" });
  fireEvent.click(show);
  const modal = screen.getByRole("dialog", { name: "Today's briefing" });
  expect(within(modal).getByText("Example summary.")).toBeVisible();
  expect(within(modal).getByRole("heading").querySelector("svg")).toHaveClass("lucide-coffee");
  expect(within(modal).queryByRole("button", { name: "Play summary" })).not.toBeInTheDocument();
  fireEvent.keyDown(modal, { key: "Escape" });
  await waitFor(() => expect(show).toHaveFocus());
  expect(ha.callService).not.toHaveBeenCalled();
});

it.each([
  ["en", "Show morning summary", "Last generated", "Last updated", "Not reported"],
  ["nb", "Vis morgenoppsummering", "Sist generert", "Sist oppdatert", "Ikke rapportert"],
] as const)("shows the reported summary generation time in %s and the home time zone", async (language, showLabel, generatedLabel, updatedLabel, missingLabel) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-19T06:00:00Z"));
  serverConfig.settings.language = language;
  serverConfig.settings.dashboard.daySummaryPlayback = true;
  render(<App />);
  await waitFor(() => expect(conn.entityCallback).toBeDefined());
  const id = "sensor.afterglow_morning_summary";
  const publish = (generatedAt: unknown, lastUpdated = "2026-10-19T05:45:00Z") => act(() => conn.entityCallback?.({ ...states,
    [id]: { ...state(id, "2026-10-19", { message: "Example summary.", generated_at: generatedAt }), last_updated: lastUpdated },
  }));
  publish("2026-10-19T05:30:00Z");
  fireEvent.click(await screen.findByRole("button", { name: showLabel }));
  const modal = screen.getByRole("dialog");
  expect(within(modal).getByText(new RegExp(`^${generatedLabel}:`))).toHaveTextContent("07:30");
  expect(modal.querySelector("time")).toHaveAttribute("dateTime", "2026-10-19T05:30:00Z");
  publish("2026-10-19T08:10:00+02:00");
  expect(within(modal).getByText(new RegExp(`^${generatedLabel}:`))).toHaveTextContent("08:10");
  for (const invalid of [undefined, null, "invalid", 42, "2026-10-19T08:10:00"]) {
    publish(invalid);
    expect(within(modal).getByText(new RegExp(`^${updatedLabel}:`))).toHaveTextContent("07:45");
    expect(modal.querySelector("time")).toHaveAttribute("dateTime", "2026-10-19T05:45:00Z");
  }
  publish(undefined, "invalid");
  expect(within(modal).getByText(`${updatedLabel}: ${missingLabel}`)).toBeVisible();
  expect(modal.querySelector("time")).not.toBeInTheDocument();
  expect(ha.callService).not.toHaveBeenCalled();
});

it.each(["", "script.missing", "home|missing", "sensor.afterglow_morning_summary"])("hides summary playback for selection %j without falling back to the default script", async selected => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-19T06:00:00Z"));
  vi.mocked(ha.getServices).mockResolvedValue({ ...services, script: { turn_on: { fields: {} } } });
  serverConfig.settings.morningSummaryScript = selected;
  render(<App />);
  await waitFor(() => expect(conn.entityCallback).toBeDefined());
  act(() => conn.entityCallback?.({
    ...states,
    "sensor.afterglow_morning_summary": state("sensor.afterglow_morning_summary", "2026-10-19", { message: "Example summary." }),
    "script.morning_summary_voice": state("script.morning_summary_voice", "off"),
  }));
  const panel = await screen.findByRole("region", { name: "Morning summary" });
  expect(within(panel).getByText("Example summary.")).toBeVisible();
  expect(within(panel).queryByRole("button")).not.toBeInTheDocument();
  expect(within(panel).queryByRole("alert")).not.toBeInTheDocument();
  expect(ha.callService).not.toHaveBeenCalled();
});

it.each(["", "input_boolean.missing", "home|missing", "switch.example_playback"])("disables summary playback for helper selection %j without falling back to another entity", async selected => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-19T06:00:00Z"));
  vi.mocked(ha.getServices).mockResolvedValue({ ...services, script: { turn_on: { fields: {} } } });
  serverConfig.settings.morningSummaryPlaybackEntity = selected;
  render(<App />);
  await waitFor(() => expect(conn.entityCallback).toBeDefined());
  act(() => conn.entityCallback?.({
    ...states,
    "sensor.afterglow_morning_summary": state("sensor.afterglow_morning_summary", "2026-10-19", { message: "Example summary." }),
    "script.morning_summary_voice": state("script.morning_summary_voice", "off"),
    "input_boolean.example_playback": state("input_boolean.example_playback", "on"),
    "switch.example_playback": state("switch.example_playback", "on"),
  }));
  const panel = await screen.findByRole("region", { name: "Morning summary" });
  const play = within(panel).getByRole("button", { name: "Play summary" });
  expect(play).toBeDisabled();
  fireEvent.click(play);
  expect(ha.callService).not.toHaveBeenCalled();
});

it("disables summary playback when script.turn_on is unsupported", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-19T06:00:00Z"));
  vi.mocked(ha.getServices).mockResolvedValue({ ...services, script: {} });
  serverConfig.settings.morningSummaryPlaybackEntity = "input_boolean.example_playback";
  render(<App />);
  await waitFor(() => expect(conn.entityCallback).toBeDefined());
  act(() => conn.entityCallback?.({
    ...states,
    "sensor.afterglow_morning_summary": state("sensor.afterglow_morning_summary", "2026-10-19", { message: "Example summary." }),
    "script.morning_summary_voice": state("script.morning_summary_voice", "off"),
    "input_boolean.example_playback": state("input_boolean.example_playback", "on"),
  }));
  const panel = await screen.findByRole("region", { name: "Morning summary" });
  const play = within(panel).getByRole("button", { name: "Play summary" });
  expect(play).toBeDisabled();
  fireEvent.click(play);
  expect(ha.callService).not.toHaveBeenCalled();
});

it("cleans subscriptions/listeners and closes obsolete connections", async () => {
  const client = await connectedClient();
  client.disconnect();
  expect(conn.close).toHaveBeenCalledOnce();
  expect(conn.unsubscribeEntities).toHaveBeenCalledOnce();
  expect(conn.unsubscribeEvent).toHaveBeenCalledTimes(5);
  expect([...conn.listeners.values()].every(set => set.size === 0)).toBe(true);
  const before = client.getSnapshot();
  conn.entityCallback?.({});
  expect(client.getSnapshot()).toBe(before);
  const late = deferred<Connection>();
  const old = new FakeConnection();
  vi.mocked(ha.createConnection).mockReturnValueOnce(late.promise);
  const first = client.connect();
  await waitFor(() => expect(ha.createConnection).toHaveBeenCalledTimes(2));
  client.disconnect();
  late.resolve(old as unknown as Connection);
  await first;
  expect(old.close).toHaveBeenCalledOnce();
  expect(client.getSnapshot().status).toBe("disconnected");
});
it("keeps readings stale through reconnect until a fresh subscription snapshot arrives", async () => {
  const client = await connectedClient();
  conn.emit("disconnected");
  expect(client.getSnapshot().status).toBe("reconnecting");
  expect(client.getSnapshot().states).toBe(states);
  await expect(client.command("light.living", "turn_off")).rejects.toThrow("fresh");
  conn.emit("ready");
  await act(async () => {});
  expect(client.getSnapshot().status).toBe("syncing");
  conn.entityCallback?.(states); // A cached callback must not unlock controls.
  await expect(client.command("light.living", "turn_off")).rejects.toThrow("fresh");
  conn.entityCallback?.({ ...states });
  expect(client.getSnapshot().status).toBe("connected");
  expect(ha.callService).not.toHaveBeenCalled();
  await client.command("light.living", "turn_off");
  expect(ha.callService).toHaveBeenCalledExactlyOnceWith(conn, "light", "turn_off", {}, { entity_id: "light.living" });
  expect(client.getSnapshot().states["light.living"].state).toBe("on");
});
it("rejects failed commands, does not leak codes and never replays after reconnect", async () => {
  const client = await connectedClient();
  vi.mocked(ha.callService).mockRejectedValueOnce({ code: "invalid_code", message: "bad secret-code" });
  await expect(client.command("alarm_control_panel.house", "alarm_disarm", undefined, "secret-code")).rejects.toThrow("Home Assistant rejected");
  expect(ha.callService).toHaveBeenCalledWith(conn, "alarm_control_panel", "alarm_disarm", { code: "secret-code" }, { entity_id: "alarm_control_panel.house" });
  expect(JSON.stringify(client.getSnapshot())).not.toContain("secret-code");
  expect(client.getSnapshot().states["alarm_control_panel.house"].state).toBe("disarmed");
  conn.emit("disconnected"); conn.emit("ready"); conn.entityCallback?.({ ...states });
  await act(async () => {});
  expect(ha.callService).toHaveBeenCalledTimes(1);
});
it("does not report success for an in-flight command across a disconnect", async () => {
  const client = await connectedClient();
  const request = deferred<unknown>();
  vi.mocked(ha.callService).mockReturnValueOnce(request.promise);
  const command = client.command("lock.front", "unlock", undefined, "code");
  const rejected = expect(command).rejects.toThrow("Connection changed");
  expect(client.getSnapshot().commands["lock.front"].pending).toBe(true);
  conn.emit("disconnected"); conn.emit("ready"); conn.entityCallback?.({ ...states });
  request.resolve({});
  await rejected;
  expect(client.getSnapshot().commands["lock.front"].pending).toBe(false);
  expect(ha.callService).toHaveBeenCalledOnce();
});
it("handles revoked credentials and failed initial connections without a mock fallback", async () => {
  const client = await connectedClient();
  conn.emit("reconnect-error");
  expect(null).toBeNull();
  expect(client.getSnapshot().status).toBe("auth-error");
  expect(client.getSnapshot().error).toContain("server token");
  await expect(client.command("light.living", "turn_on")).rejects.toThrow("fresh");
  vi.mocked(ha.createConnection).mockRejectedValueOnce(ha.ERR_CANNOT_CONNECT);
  await client.connect();
  expect(client.getSnapshot().status).toBe("disconnected");
  expect(client.getSnapshot().error).toContain("dashboard server");
});
it("loads registry metadata updates and reports unavailable registries honestly", async () => {
  const client = await connectedClient();
  conn.sendMessagePromise.mockRejectedValueOnce({ code: "unauthorized" });
  conn.subscriptions.get("area_registry_updated")?.();
  await waitFor(() => expect(client.getSnapshot().warnings.join()).toContain("areas"));
  expect(client.getSnapshot().registries.areas).toEqual([]);
  expect(client.getSnapshot().status).toBe("connected");
});
it("reads calendar ranges through the server and reports API failures", async () => {
  const client = await connectedClient();
  const events = [{ summary: "HA event", start: { date: "2026-10-06" }, end: { date: "2026-10-07" } }];
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => events });
  setHaFetch(fetchMock);
  const signal = new AbortController().signal;
  expect(await client.calendarEvents("calendar.house", "2026-10-05T22:00:00Z", "2026-10-12T22:00:00Z", signal)).toEqual(events);
  const [url, options] = fetchMock.mock.calls[0];
  expect(url).toContain("/api/calendars/calendar.house?start=");
  expect(url).not.toContain("secret");
  expect(options.credentials).toBe("same-origin");
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 });
  await expect(client.calendarEvents("calendar.house", "start", "end", signal)).rejects.toThrow("server settings");
  fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });
  await expect(client.calendarEvents("calendar.house", "start", "end", signal)).rejects.toThrow();
  expect(client.getSnapshot().status).toBe("auth-error");
  expect(null).toBeNull();
});
it("keeps non-demo alarm codes transient and shows actual command rejection", async () => {
  const request = deferred<void>();
  const submit = vi.fn().mockReturnValueOnce(request.promise).mockResolvedValueOnce(undefined);
  const close = vi.fn();
  render(<PinPadModal open onOpenChange={close} title="Disarm" description="Code sent to HA" codeRequired onSubmit={submit} />);
  fireEvent.change(screen.getByLabelText("Code"), { target: { value: "a long non-demo code" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  const confirm = screen.getByRole("button", { name: "Confirm" });
  expect(confirm).toHaveAttribute("aria-busy", "true");
  expect(confirm.querySelector(".animate-spin")).toBeInTheDocument();
  expect(screen.queryByText("Sending…")).not.toBeInTheDocument();
  await act(async () => request.reject(new Error("HA rejection")));
  expect(await screen.findByRole("alert")).toHaveTextContent("did not confirm");
  expect(confirm).toHaveAttribute("aria-busy", "false");
  expect(confirm.querySelector(".animate-spin")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Code")).toHaveValue("");
  expect(close).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Code"), { target: { value: "7" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(submit.mock.calls).toEqual([["a long non-demo code"], ["7"]]);
  expect(localStorage.length).toBe(0);
});
it("closes an alarm confirmation if the selected alarm changes", async () => {
  window.history.replaceState(null, "", "/alarm?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  const arm = await screen.findByRole("button", { name: "Arm home" });
  await waitFor(() => expect(arm).toBeEnabled());
  expect(screen.getByRole("button", { name: "Disarm" })).toBeDisabled();
  fireEvent.click(arm);
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  act(() => conn.entityCallback?.({
    ...Object.fromEntries(Object.entries(states).filter(([id]) => id !== "alarm_control_panel.house")),
    "alarm_control_panel.garage": state("alarm_control_panel.garage", "disarmed", { ...states["alarm_control_panel.house"].attributes, friendly_name: "Garage alarm" }),
  }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(ha.callService).not.toHaveBeenCalled();
});

it("uses reported state throughout navigation and disables stale controls in the UI", async () => {
  window.history.replaceState(null, "", "/?auth_callback=1&code=fixture&state=fixture");
  render(<StrictMode><App /></StrictMode>);
  const toggle = await screen.findByRole("button", { name: "Toggle Living Room Light" });
  await waitFor(() => expect(toggle).not.toBeDisabled());
  fireEvent.click(toggle);
  await waitFor(() => expect(ha.callService).toHaveBeenCalledOnce());
  expect(toggle).toHaveAttribute("aria-pressed", "true"); // No optimistic physical state.
  act(() => conn.entityCallback?.({ ...states, "light.living": state("light.living", "off", states["light.living"].attributes) }));
  expect(toggle).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(screen.getByRole("link", { name: "Living Room Light details" }));
  expect(await screen.findByRole("heading", { level: 1, name: "Multi sensor" })).toBeInTheDocument();
  expect(window.location.hash).toBe("#light.living");
  expect(screen.getByRole("article", { name: "Living Room Light" })).toHaveFocus();
  expect(screen.getByRole("button", { name: "Toggle Living Room Light" })).toHaveAttribute("aria-pressed", "false");
  act(() => conn.emit("disconnected"));
  expect(screen.getByRole("button", { name: "Toggle Living Room Light" })).toBeDisabled();
  expect(screen.getAllByText("Offline").length).toBeGreaterThan(0);
});
it("does not clear the pending guard when a duplicate action is rejected", async () => {
  const client = await connectedClient();
  const request = deferred<unknown>();
  vi.mocked(ha.callService).mockReturnValueOnce(request.promise);
  const first = client.command("light.living", "turn_off");
  await expect(client.command("light.living", "turn_off")).rejects.toThrow("already pending");
  expect(client.getSnapshot().commands["light.living"].pending).toBe(true);
  request.resolve({});
  await first;
  expect(ha.callService).toHaveBeenCalledOnce();
});

it("keeps vehicle controls busy across closing the card until the selected car reports", async () => {
  const car = { id: "demo", name: "Example vehicle", model: "Model 3" };
  const fan = "binary_sensor.example_climate", battery = "sensor.example_battery", climate = "climate.living";
  conn.sendMessagePromise.mockImplementation(async ({ type }) => ({
    "config/area_registry/list": [], "config/device_registry/list": [car],
    "config/entity_registry/list": [
      { id: "fan", entity_id: fan, original_name: "Is climate on", platform: "teslamate", device_id: car.id },
      { id: "battery", entity_id: battery, platform: "teslamate", device_id: car.id },
      { id: "control", entity_id: climate, platform: "tesla_fleet", device_id: car.id },
    ],
  })[type]);
  serverConfig.settings.vehicles = [{ id: "teslamate:demo", commandVehicleId: "demo", name: car.name }];
  window.history.replaceState(null, "", "/settings/vehicles");
  render(<App />);
  const open = await screen.findByRole("button", { name: /Open status for Example vehicle/ });
  const readings = { ...states, [fan]: state(fan, "off"), [battery]: state(battery, "50") };
  const report = (changed: HassEntities) => act(() => { conn.entityCallback({ ...readings, ...changed }); });
  report({});
  fireEvent.click(open);
  const toggle = () => screen.getByRole("switch", { name: "Cabin climate" });
  fireEvent.click(toggle());
  await waitFor(() => expect(toggle()).toBeDisabled());
  expect(toggle()).toHaveAttribute("aria-busy", "true");
  expect(screen.getByText("Command in progress")).toBeInTheDocument();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
  fireEvent.click(open);
  expect(toggle()).toBeDisabled();
  report({ [battery]: state(battery, "51") });
  expect(toggle()).toBeDisabled();
  const climateOn = state(fan, "on");
  report({ [fan]: climateOn });
  expect(toggle()).toBeEnabled();
  expect(toggle()).toBeChecked();
  expect(screen.queryByText("Command in progress")).toBeNull();

  fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowRight" });
  await waitFor(() => expect(screen.getByText("Command in progress")).toBeInTheDocument());
  report({ [fan]: climateOn, [climate]: state(climate, "heat", { ...states[climate].attributes, temperature: 21.5 }) });
  expect(screen.getByText("Command in progress")).toBeInTheDocument();
  report({ [fan]: climateOn, [battery]: state(battery, "52") });
  expect(screen.queryByText("Command in progress")).toBeNull();
  expect(ha.callService).toHaveBeenCalledTimes(2);
});

it("keeps an accepted vehicle command pending until a report and never resends it", async () => {
  const client = await connectedClient();
  vi.useFakeTimers();
  await client.command("climate.living", "temperature", 22, undefined, () => home =>
    home.entities.some(e => e.entityId === "climate.living" && e.attributes.temperature === 22));
  await vi.advanceTimersByTimeAsync(120000);
  expect(client.getSnapshot().commands["climate.living"]).toMatchObject({ pending: true, pendingAction: "temperature" });
  await expect(client.command("climate.living", "temperature", 23)).rejects.toThrow("already pending");
  conn.entityCallback({ ...states, "climate.living": state("climate.living", "heat", { temperature: 22 }) });
  expect(client.getSnapshot().commands["climate.living"].pending).toBe(false);
  expect(ha.callService).toHaveBeenCalledOnce();
});

it("remembers a vehicle report that arrives before Home Assistant accepts the command", async () => {
  const client = await connectedClient();
  const request = deferred<unknown>();
  vi.mocked(ha.callService).mockReturnValueOnce(request.promise);
  const sent = client.command("climate.living", "temperature", 22, undefined, () => home =>
    home.entities.some(e => e.entityId === "climate.living" && e.attributes.temperature === 22));
  conn.entityCallback({ ...states, "climate.living": state("climate.living", "heat", { temperature: 22 }) });
  conn.entityCallback({ ...states });
  expect(client.getSnapshot().commands["climate.living"].pending).toBe(true);
  request.resolve({});
  await sent;
  expect(client.getSnapshot().commands["climate.living"].pending).toBe(false);
});
it.each([
  ["scene.evening", "scene", undefined],
  ["scene.evening", "scene", "eva"],
  ["script.example", "script", undefined],
  ["switch.charger", "switch", "eva"],
])("waits for slow %s commands from %s/%s without resending", async (entityId, domain, platform) => {
  vi.mocked(ha.getServices).mockResolvedValue({ ...services, script: { turn_on: { fields: {} } } });
  conn.sendMessagePromise.mockImplementation(async ({ type }) => ({
    "config/area_registry/list": registries.areas,
    "config/device_registry/list": registries.devices,
    "config/entity_registry/list": [...registries.entities, { id: "slow-command", entity_id: entityId, platform }],
  })[type]);
  const client = await connectedClient();
  conn.entityCallback?.({ ...states, [entityId]: state(entityId, "off") });
  vi.useFakeTimers();
  const request = deferred<unknown>();
  vi.mocked(ha.callService).mockReturnValueOnce(request.promise);
  const command = client.command(entityId, "turn_on");
  await vi.advanceTimersByTimeAsync(95000);
  expect(client.getSnapshot().commands[entityId]).toEqual({ pending: true });
  await expect(client.command(entityId, "turn_on")).rejects.toThrow("already pending");
  request.resolve({});
  await command;
  expect(client.getSnapshot().commands[entityId]).toEqual({ pending: false, message: "Request accepted. The reading below is reported by Home Assistant." });
  expect(ha.callService).toHaveBeenCalledExactlyOnceWith(conn, domain, "turn_on", {}, { entity_id: entityId });
});
it.each([["scene.evening", 120000], ["light.living", 15000]])("reports an unknown outcome when %s exceeds its %s ms limit", async (entityId, timeout) => {
  const client = await connectedClient();
  vi.useFakeTimers();
  const request = deferred<unknown>();
  vi.mocked(ha.callService).mockReturnValueOnce(request.promise);
  const command = client.command(entityId, "turn_on");
  const rejected = expect(command).rejects.toThrow("It may still be running or already complete");
  await vi.advanceTimersByTimeAsync(timeout - 1);
  expect(client.getSnapshot().commands[entityId]).toEqual({ pending: true });
  await vi.advanceTimersByTimeAsync(1);
  await rejected;
  expect(client.getSnapshot().commands[entityId]).toEqual({ pending: false, error: expect.stringContaining("Check its state before trying again") });
  request.resolve({});
  conn.emit("disconnected"); conn.emit("ready"); conn.entityCallback?.({ ...states });
  await vi.advanceTimersByTimeAsync(0);
  expect(ha.callService).toHaveBeenCalledOnce();
});
it.each([
  { code: "timeout", message: "Service call timed out" },
  { code: "home_assistant_error", message: "Eva accepted the command but did not confirm it within 60 seconds" },
  { code: "home_assistant_error", message: "Eva accepted the command but did not confirm it within 30 seconds" },
])("distinguishes an upstream confirmation timeout from a rejected command: $message", async error => {
  const client = await connectedClient();
  vi.mocked(ha.callService).mockRejectedValueOnce(error);
  await expect(client.command("scene.evening", "turn_on")).rejects.toThrow("It may still be running or already complete");
  vi.mocked(ha.callService).mockRejectedValueOnce({ code: "home_assistant_error", message: "Eva could not complete the command" });
  await expect(client.command("scene.evening", "turn_on")).rejects.toThrow("Home Assistant rejected");
  vi.mocked(ha.callService).mockImplementationOnce(async () => { conn.emit("disconnected"); throw ha.ERR_CONNECTION_LOST; });
  await expect(client.command("scene.evening", "turn_on")).rejects.toThrow("Connection lost");
  expect(ha.callService).toHaveBeenCalledTimes(3);
});
it.each([false, true])("guards to-do commands per item and retains errors across concurrent results (failure first: %s)", async failureFirst => {
  const client = await connectedClient();
  act(() => conn.entityCallback?.({ ...states, "todo.example": state("todo.example", "2", { supported_features: 7 }) }));
  vi.mocked(ha.getServices).mockResolvedValue({ ...services, todo: { update_item: { fields: {} }, remove_item: { fields: {} } } });
  await act(async () => conn.subscriptions.get("service_registered")?.());
  await waitFor(() => expect(client.getSnapshot().services.todo).toBeDefined());
  const first = deferred<unknown>(), second = deferred<unknown>();
  vi.mocked(ha.callService).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const one = client.command("todo.example", "update_item", { item: "one", status: "completed" });
  const rejected = expect(one).rejects.toThrow("Home Assistant rejected");
  const two = client.command("todo.example", "update_item", { item: "two", status: "completed" });
  await expect(client.command("todo.example", "remove_item", { item: "one" })).rejects.toThrow("already pending");
  expect(ha.callService).toHaveBeenCalledTimes(2);
  expect(client.getSnapshot().commands["todo.example"].items.one.pending).toBe(true);
  expect(client.getSnapshot().commands["todo.example"].items.two.pending).toBe(true);
  const fail = async () => { first.reject(new Error("Example rejection")); await rejected; };
  const succeed = async () => { second.resolve({}); await two; };
  await (failureFirst ? fail() : succeed());
  expect(client.getSnapshot().commands["todo.example"].pending).toBe(true);
  await (failureFirst ? succeed() : fail());
  expect(client.getSnapshot().commands["todo.example"].pending).toBe(false);
  expect(client.getSnapshot().commands["todo.example"].error).toContain("Home Assistant rejected");
  expect(client.getSnapshot().commands["todo.example"].items.one.error).toContain("Home Assistant rejected");
  expect(client.getSnapshot().commands["todo.example"].items.two).toBeUndefined();
  await client.command("todo.example", "update_item", { item: "one", status: "completed" });
  expect(client.getSnapshot().commands["todo.example"].error).toBeUndefined();
  expect(client.getSnapshot().commands["todo.example"].items).toEqual({});
});
it("loads calendar ranges for the active and preloaded pages without saving events in shared settings", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-06T12:00:00Z"));
  vi.mocked(ha.subscribeEntities).mockImplementation((connection, callback) => {
    (connection as unknown as FakeConnection).entityCallback = callback;
    queueMicrotask(() => callback({ ...states, "calendar.house": state("calendar.house", "off", { friendly_name: "House calendar" }) }));
    return conn.unsubscribeEntities;
  });
  const event = { summary: "Imported read-only event", start: { date: "2026-10-06" }, end: { date: "2026-10-08" }, location: null };
  const timedEvent = { summary: "Read-only appointment", start: "2026-10-06T15:00:00Z", end: "2026-10-06T16:00:00Z" };
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => [event, timedEvent] });
  setHaFetch(fetchMock);
  seedSettings({ events: [], items: [], timetables: {}, calendarMembers: { "home|calendar.house": "home|person.everyone" } });
  window.history.replaceState(null, "", "/calendar?auth_callback=1&code=fixture&state=fixture");
  const view = render(<App />);
  expect(await screen.findAllByRole("button", { name: /Imported read-only event/ })).toHaveLength(1);
  expect(screen.getByRole("button", { name: /Imported read-only event/ }).closest("td")).toHaveAttribute("colspan", "2");
  const firstUrl = new URL(fetchMock.mock.calls[0][0], window.location.origin);
  expect(firstUrl.searchParams.get("start")).toBe("2026-10-05T22:00:00.000Z");
  expect(firstUrl.searchParams.get("end")).toBe("2026-10-12T22:00:00.000Z");
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(fetchMock.mock.calls[1][0]).toBe(fetchMock.mock.calls[0][0]);
  fireEvent.click(screen.getAllByRole("button", { name: /Imported read-only event/ })[0]);
  expect(screen.getByText(/does not support editing existing events/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save plan" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: /Read-only appointment.*17:00 – 18:00/ }));
  expect(within(screen.getByRole("dialog")).getByText(/17:00 – 18:00/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })).not.toContain(event.summary);
  const nextResponse = deferred<unknown>();
  fetchMock.mockReturnValueOnce(nextResponse.promise);
  fireEvent.click(screen.getByRole("button", { name: "Next week" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  const [nextUrl, nextOptions] = fetchMock.mock.calls[2];
  expect(new URL(nextUrl, window.location.origin).searchParams.get("start")).toBe("2026-10-12T22:00:00.000Z");
  expect(new URL(nextUrl, window.location.origin).searchParams.get("end")).toBe("2026-10-19T22:00:00.000Z");
  view.unmount();
  expect(nextOptions.signal.aborted).toBe(true);
  await act(async () => nextResponse.resolve({ ok: true, json: async () => [event] }));
});
it.each(["2026-10-07", "2026-10-08", null])("skips all-day plans in Today’s Up next card with the next timed plan on %s", async date => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-07T10:00:00Z"));
  vi.mocked(ha.subscribeEntities).mockImplementation((connection, callback) => {
    queueMicrotask(() => callback({ ...states, "calendar.house": state("calendar.house", "off") }));
    return conn.unsubscribeEntities;
  });
  const events = [
    { summary: "All-day trip", start: "2026-10-07", end: "2026-10-09" },
    { summary: "Past appointment", start: "2026-10-07T08:00:00Z", end: "2026-10-07T09:00:00Z" },
    ...(date ? [
      { summary: "Later appointment", start: `${date}T15:00:00Z`, end: `${date}T16:00:00Z` },
      { summary: "Next appointment", start: `${date}T13:00:00Z`, end: `${date}T14:00:00Z` },
    ] : []),
  ];
  setHaFetch(vi.fn().mockResolvedValue({ ok: true, json: async () => events }));
  seedSettings({ events: [], items: [], timetables: {}, calendarMembers: { "home|calendar.house": "home|person.everyone" } });
  window.history.replaceState(null, "", "/?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  const calendar = within(await screen.findByRole("region", { name: "Family weekly calendar" }));
  expect(await calendar.findAllByRole("button", { name: /All-day trip/ })).toHaveLength(1);
  const next = within(screen.getByRole("region", { name: "Next family plan" }));
  expect(next.getByRole("heading", { level: 2, name: "Next family plan" })).toBeInTheDocument();
  if (date) {
    expect(next.getByRole("heading", { level: 3, name: "Next appointment" })).toBeInTheDocument();
    expect(next.getByText("15:00 – 16:00")).toBeInTheDocument();
  } else expect(next.getByText("No more timed plans today.")).toBeInTheDocument();
});
const setupWritableCalendars = (features = 1) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-07T10:00:00Z"));
  const household = { ...states,
    "person.morgan": state("person.morgan", "home", { friendly_name: "Morgan" }),
    "calendar.house": state("calendar.house", "off", { friendly_name: "Family calendar", supported_features: features }),
    "calendar.work": state("calendar.work", "off", { friendly_name: "Work calendar", supported_features: 1 }),
    "calendar.morgan": state("calendar.morgan", "off", { friendly_name: "Morgan calendar", supported_features: 1 }),
    "calendar.holidays": state("calendar.holidays", "off", { friendly_name: "Holidays", supported_features: 0 }),
  };
  vi.mocked(ha.subscribeEntities).mockImplementation((connection, callback) => {
    (connection as unknown as FakeConnection).entityCallback = callback;
    queueMicrotask(() => callback(household));
    return conn.unsubscribeEntities;
  });
  seedSettings({ events: [], items: [], timetables: {}, calendarMembers: {
    "home|calendar.house": "home|person.everyone", "home|calendar.work": "home|person.everyone",
    "home|calendar.holidays": "home|person.everyone", "home|calendar.morgan": "home|person.morgan",
  } });
  setHaFetch(vi.fn().mockResolvedValue({ ok: true, json: async () => [] }));
  return { household };
};

it.each([
  { path: "/", features: 3, recurring: false },
  { path: "/calendar", features: 3, recurring: true },
  { path: "/calendar", features: 7, recurring: false },
])("confirms HA event deletion and refreshes only after success: %j", async ({ path, features, recurring }) => {
  setupWritableCalendars(features);
  const target = { uid: "event-uid", summary: "Delete this plan", start: "2026-10-07T14:00:00Z", end: "2026-10-07T15:00:00Z",
    ...(recurring && { recurrence_id: "google-instance-1", rrule: "FREQ=DAILY" }),
  };
  const remaining = { ...target, uid: recurring ? target.uid : "other-uid", summary: "Keep this plan", start: "2026-10-08T14:00:00Z", end: "2026-10-08T15:00:00Z",
    ...(recurring && { recurrence_id: "google-instance-2" }),
  };
  let events = [target, remaining];
  vi.mocked(haFetch).mockImplementation(async input => ({ ok: true, json: async () => String(input).includes("calendar.house") ? events : [] }) as Response);
  window.history.replaceState(null, "", `${path}?auth_callback=1&code=fixture&state=fixture`);
  render(<App />);
  const grid = within(await screen.findByRole("region", { name: "Family weekly calendar" }));
  fireEvent.click(await grid.findByRole("button", { name: /Delete this plan/ }));
  expect(await screen.findByRole("button", { name: "Delete" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Remove event" })).not.toBeInTheDocument();
  if (features === 3) expect(screen.queryByRole("button", { name: "Save plan" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  const confirmation = screen.getByRole("alertdialog", { name: "Confirm event deletion" });
  expect(confirmation).toHaveTextContent("Delete this plan");
  expect(confirmation).toHaveTextContent("Family calendar and its source calendar");
  if (recurring) expect(confirmation).toHaveTextContent("only this occurrence");
  fireEvent.click(screen.getByRole("button", { name: "Keep event" }));
  expect(screen.queryByRole("alertdialog", { name: "Confirm event deletion" })).not.toBeInTheDocument();
  expect(conn.sendMessagePromise.mock.calls.filter(([message]) => message.type === "calendar/event/delete")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  const request = deferred<unknown>();
  conn.sendMessagePromise.mockReturnValueOnce(request.promise);
  fireEvent.click(screen.getByRole("button", { name: "Remove event" }));
  expect(screen.getByRole("button", { name: "Deleting…" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Keep event" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Deleting…" }));
  fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
  expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  expect(conn.sendMessagePromise).toHaveBeenLastCalledWith({ type: "calendar/event/delete", entity_id: "calendar.house", uid: "event-uid", ...(recurring && { recurrence_id: "google-instance-1" }) });
  expect(conn.sendMessagePromise.mock.calls.filter(([message]) => message.type === "calendar/event/delete")).toHaveLength(1);
  events = [remaining];
  await act(async () => request.resolve({}));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(await grid.findByRole("button", { name: /Keep this plan/ })).toBeInTheDocument();
  expect(grid.queryByRole("button", { name: /Delete this plan/ })).not.toBeInTheDocument();
  expect(ha.callService).not.toHaveBeenCalled();
  expect(JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!).events).toEqual([]);
});

it.each([
  { features: 4, uid: "event", recurrence_id: null, rrule: null },
  { features: 3, uid: null, recurrence_id: null, rrule: null },
  { features: 3, uid: "series", recurrence_id: null, rrule: "FREQ=WEEKLY" },
])("hides deletion without capability or safe occurrence identity: %j", async ({ features, ...identity }) => {
  setupWritableCalendars(features);
  const event = { ...identity, summary: "Keep this event", start: "2026-10-07", end: "2026-10-08" };
  vi.mocked(haFetch).mockImplementation(async input => ({ ok: true, json: async () => String(input).includes("calendar.house") ? [event] : [] }) as Response);
  window.history.replaceState(null, "", "/calendar?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Keep this event/ }));
  expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Remove event" })).not.toBeInTheDocument();
});

it("keeps failed deletions visible and blocks confirmation after disconnect or capability loss", async () => {
  const { household } = setupWritableCalendars(3);
  const event = { uid: "event", summary: "Still here", start: "2026-10-07", end: "2026-10-08" };
  vi.mocked(haFetch).mockImplementation(async input => ({ ok: true, json: async () => String(input).includes("calendar.house") ? [event] : [] }) as Response);
  window.history.replaceState(null, "", "/calendar?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Still here/ }));
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  conn.sendMessagePromise.mockRejectedValueOnce(new Error("Permission denied with private details"));
  fireEvent.click(screen.getByRole("button", { name: "Remove event" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("could not confirm the deletion");
  expect(screen.queryByText(/private details/)).not.toBeInTheDocument();
  expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  act(() => conn.emit("disconnected"));
  expect(screen.getByRole("button", { name: "Remove event" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Remove event" }));
  act(() => conn.emit("ready"));
  act(() => conn.entityCallback?.({ ...household }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Remove event" })).toBeEnabled());
  act(() => conn.entityCallback?.({ ...household, "calendar.house": state("calendar.house", "unavailable", { supported_features: 3 }) }));
  expect(screen.getByRole("button", { name: "Remove event" })).toBeDisabled();
  act(() => conn.entityCallback?.({ ...household, "calendar.house": state("calendar.house", "off", { supported_features: 1 }) }));
  expect(screen.getByRole("button", { name: "Remove event" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Remove event" }));
  fireEvent.click(screen.getByRole("button", { name: "Keep event" }));
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(await screen.findByRole("button", { name: /Still here/ })).toBeInTheDocument();
  expect(conn.sendMessagePromise.mock.calls.filter(([message]) => message.type === "calendar/event/delete")).toHaveLength(1);
  expect(JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!).events).toEqual([]);
});

it.each(["/", "/calendar"])("shows continuous spans and unique person cards from %s", async path => {
  setupWritableCalendars(4);
  const events = [
    { uid: "trip", summary: "Family trip", start: "2026-10-06", end: "2026-10-16" },
    { uid: "train", summary: "Night train", start: "2026-10-07T20:00:00Z", end: "2026-10-08T06:00:00Z" },
    { uid: "midnight", summary: "Midnight finish", start: "2026-10-08T20:00:00Z", end: "2026-10-08T22:00:00Z" },
  ];
  vi.mocked(haFetch).mockImplementation(async input => ({ ok: true, json: async () => String(input).includes("calendar.house") ? events : [] }) as Response);
  window.history.replaceState(null, "", `${path}?auth_callback=1&code=fixture&state=fixture`);
  render(<App />);
  const grid = within(await screen.findByRole("region", { name: "Family weekly calendar" }));
  const trip = await grid.findByRole("button", { name: /Family trip/ });
  const train = grid.getByRole("button", { name: /Night train/ });
  expect(trip.closest("td")).toHaveAttribute("colspan", "7");
  expect(trip).toHaveAccessibleName(/Tue 6 Oct – Thu 15 Oct/);
  expect(trip).toHaveClass("event-continues-before", "event-continues-after");
  expect(train.closest("td")).toHaveAttribute("colspan", "2");
  expect(train).toHaveTextContent("22:00 – Thu 8 Oct, 08:00");
  expect(train.closest("tr")).not.toBe(trip.closest("tr"));
  expect(grid.getByRole("button", { name: /Midnight finish/ }).closest("td")).toHaveAttribute("colspan", "1");
  expect(grid.queryAllByRole("button", { name: /Add a plan for Everyone/ })).toHaveLength(path === "/calendar" ? 1 : 0);
  if (path === "/calendar") expect(screen.getByRole("button", { name: "Add a plan" })).toBeEnabled();
  else expect(screen.queryByRole("button", { name: "Add a family plan" })).not.toBeInTheDocument();
  fireEvent.click(train);
  expect(await screen.findByLabelText("Date")).toHaveValue("2026-10-07");
  expect(screen.getByLabelText("Time")).toHaveValue("22:00:00");
  expect(screen.getByLabelText("End date")).toHaveValue("2026-10-08");
  expect(screen.getByLabelText("End time")).toHaveValue("08:00:00");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  if (path === "/calendar") {
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    const continuation = await grid.findByRole("button", { name: /Family trip/ });
    expect(continuation.closest("td")).toHaveAttribute("colspan", "2");
    expect(continuation).toHaveClass("event-continues-before");
    expect(continuation).not.toHaveClass("event-continues-after");
    fireEvent.click(screen.getByRole("button", { name: "Previous week" }));
    await grid.findByRole("button", { name: /Night train/ });
  }
  fireEvent.click(screen.getByRole("button", { name: "Calendar settings" }));
  fireEvent.click(screen.getByRole("button", { name: "By person" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Calendar settings" })).getByRole("button", { name: "Close" }));
  const week = path === "/" ? within(screen.getByRole("region", { name: "Everyone’s week" })) : screen;
  expect(week.getAllByRole("button", { name: /Family trip/ })).toHaveLength(1);
  expect(week.getByText("Tue 6 Oct – Thu 15 Oct")).toBeVisible();
  expect(week.getByText(/^3 plans/)).toBeInTheDocument();
  if (path === "/calendar") {
    fireEvent.click(screen.getByRole("button", { name: "Friday 9 October" }));
    expect(await screen.findByRole("button", { name: /Family trip/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Night train/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Midnight finish/ })).not.toBeInTheDocument();
  }
});

it.each(["/", "/calendar"])("edits a recurring HA event from %s and refreshes without a local duplicate", async path => {
  setupWritableCalendars(4);
  let event = { uid: "dinner-series", recurrence_id: "20261007T160000", rrule: "FREQ=WEEKLY", summary: "Family dinner", start: { dateTime: "2026-10-07T14:00:15Z" }, end: { dateTime: "2026-10-07T15:00:30Z" }, location: "Home", description: "Bring bread\nAnd cheese" };
  const subscriptions: ((message: { events: unknown }) => void)[] = [];
  conn.subscribeMessage.mockImplementation(async (receive, message) => {
    if (message.entity_id === "calendar.house") subscriptions.push(receive);
    queueMicrotask(() => receive({ events: message.entity_id === "calendar.house" ? [event] : [] }));
    return vi.fn(async () => {});
  });
  window.history.replaceState(null, "", `${path}?auth_callback=1&code=fixture&state=fixture`);
  render(<App />);
  const grid = within(await screen.findByRole("region", { name: "Family weekly calendar" }));
  fireEvent.click(await grid.findByRole("button", { name: /Family dinner/ }));
  await waitFor(() => expect(subscriptions).toHaveLength(2));
  expect(await screen.findByLabelText("Time")).toHaveValue("16:00:15");
  expect(screen.getByLabelText("End time")).toHaveValue("17:00:30");
  expect(screen.getByLabelText("A little reminder")).toHaveValue("Bring bread\nAnd cheese");
  expect(screen.getByText("Only this occurrence will be changed.")).toBeInTheDocument();
  expect(screen.getByLabelText("Who’s going?")).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("What’s happening?"), { target: { value: "Dinner outside" } });
  fireEvent.change(screen.getByLabelText("Where?"), { target: { value: "Garden" } });
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "15:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Save plan" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("End date and time must be after the start.");
  expect(conn.sendMessagePromise.mock.calls.filter(([message]) => message.type === "calendar/event/update")).toHaveLength(0);
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "18:30" } });
  const request = deferred<unknown>();
  conn.sendMessagePromise.mockReturnValueOnce(request.promise);
  fireEvent.click(screen.getByRole("button", { name: "Save plan" }));
  expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
  fireEvent.submit(screen.getByLabelText("What’s happening?").closest("form")!);
  expect(conn.sendMessagePromise).toHaveBeenLastCalledWith({ type: "calendar/event/update", entity_id: "calendar.house", uid: "dinner-series", recurrence_id: "20261007T160000", event: {
    summary: "Dinner outside", dtstart: "2026-10-07T14:00:15.000Z", dtend: "2026-10-07T16:30:00.000Z", location: "Garden", description: "Bring bread\nAnd cheese",
  } });
  expect(conn.sendMessagePromise.mock.calls.filter(([message]) => message.type === "calendar/event/update")).toHaveLength(1);
  event = { ...event, summary: "Dinner outside", end: { dateTime: "2026-10-07T16:30:00Z" }, location: "Garden" };
  await act(async () => request.resolve({}));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(await grid.findByRole("button", { name: /Dinner outside/ })).toBeInTheDocument();
  expect(subscriptions).toHaveLength(3);
  expect(ha.callService).not.toHaveBeenCalled();
  expect(JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!).events).toEqual([]);
});

it("edits an all-day continuation using the original start and an exclusive HA end date", async () => {
  setupWritableCalendars(4);
  const event = { uid: "trip", summary: "Family trip", start: { date: "2026-10-06" }, end: { date: "2026-10-09" } };
  vi.mocked(haFetch).mockImplementation(async input => ({ ok: true, json: async () => String(input).includes("calendar.house") ? [event] : [] }) as Response);
  window.history.replaceState(null, "", "/calendar?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Family trip/ }));
  expect(await screen.findByLabelText("Date")).toHaveValue("2026-10-06");
  expect(screen.getByLabelText("End date")).toHaveValue("2026-10-08");
  expect(screen.queryByLabelText("Time")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-10-10" } });
  fireEvent.click(screen.getByRole("button", { name: "Save plan" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(conn.sendMessagePromise).toHaveBeenLastCalledWith({ type: "calendar/event/update", entity_id: "calendar.house", uid: "trip", event: {
    summary: "Family trip", dtstart: "2026-10-06", dtend: "2026-10-11", location: "", description: "",
  } });
});

it.each([
  { features: 1, uid: "event", recurrence_id: null, rrule: null, reason: /does not support editing existing events/ },
  { features: 3, uid: "google-event", recurrence_id: null, rrule: null, reason: /does not support editing existing events/ },
  { features: 4, uid: null, recurrence_id: null, rrule: null, reason: /did not provide the event ID/ },
  { features: 4, uid: "series", recurrence_id: null, rrule: "FREQ=WEEKLY", reason: /did not identify this occurrence/ },
])("explains why an event cannot be edited: %j", async ({ features, reason, ...identity }) => {
  setupWritableCalendars(features);
  const event = { ...identity, summary: "Read-only plan", start: "2026-10-07T14:00:00Z", end: "2026-10-07T15:00:00Z" };
  vi.mocked(haFetch).mockImplementation(async input => ({ ok: true, json: async () => String(input).includes("calendar.house") ? [event] : [] }) as Response);
  window.history.replaceState(null, "", "/calendar?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Read-only plan/ }));
  expect(screen.getByText(reason)).toBeInTheDocument();
  if (features === 1 || features === 3) {
    expect(screen.getByText(reason)).toHaveClass("sr-only");
    const editHelp = screen.getByRole("button", { name: "Editing unavailable" });
    expect(editHelp.closest(".form-actions")).not.toBeNull();
    fireEvent.click(editHelp);
    expect(screen.getByRole("dialog", { name: "Editing unavailable" })).toHaveTextContent(reason);
  }
  expect(screen.queryByRole("button", { name: "Save plan" })).not.toBeInTheDocument();
  expect(conn.sendMessagePromise.mock.calls.filter(([message]) => message.type === "calendar/event/update")).toHaveLength(0);
});

it("retains failed update drafts and prevents writes offline or to unavailable calendars", async () => {
  const { household } = setupWritableCalendars(4);
  const event = { uid: "visit", summary: "Family visit", start: "2026-10-07T14:00:00Z", end: "2026-10-07T15:00:00Z" };
  vi.mocked(haFetch).mockImplementation(async input => ({ ok: true, json: async () => String(input).includes("calendar.house") ? [event] : [] }) as Response);
  window.history.replaceState(null, "", "/calendar?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Family visit/ }));
  fireEvent.change(await screen.findByLabelText("What’s happening?"), { target: { value: "Keep my edits" } });
  conn.sendMessagePromise.mockRejectedValueOnce(new Error("Permission denied with private details"));
  fireEvent.click(screen.getByRole("button", { name: "Save plan" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("could not confirm the update");
  expect(screen.getByLabelText("What’s happening?")).toHaveValue("Keep my edits");
  expect(screen.queryByText(/private details/)).not.toBeInTheDocument();
  act(() => conn.emit("disconnected"));
  expect(screen.getByRole("button", { name: "Save plan" })).toBeDisabled();
  fireEvent.submit(screen.getByLabelText("What’s happening?").closest("form")!);
  act(() => conn.emit("ready"));
  act(() => conn.entityCallback?.({ ...household, "calendar.house": state("calendar.house", "unavailable", { supported_features: 4 }) }));
  expect(screen.getByRole("button", { name: "Save plan" })).toBeDisabled();
  fireEvent.submit(screen.getByLabelText("What’s happening?").closest("form")!);
  expect(conn.sendMessagePromise.mock.calls.filter(([message]) => message.type === "calendar/event/update")).toHaveLength(1);
  expect(ha.callService).not.toHaveBeenCalled();
  expect(JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!).events).toEqual([]);
});

it.each(["/", "/calendar"])("saves new plans through Calendar starting from %s without a local duplicate", async path => {
  setupWritableCalendars();
  window.history.replaceState(null, "", `${path}?auth_callback=1&code=fixture&state=fixture`);
  render(<App />);
  await waitFor(() => expect(haFetch).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText("Loading plans…")).not.toBeInTheDocument());
  if (path === "/") fireEvent.click(within(screen.getByRole("navigation", { name: "Main navigation" })).getByRole("link", { name: "Calendar" }));
  fireEvent.click(await screen.findByRole("button", { name: "Add a plan" }));
  fireEvent.change(await screen.findByLabelText("What’s happening?"), { target: { value: "Evening walk" } });
  const select = screen.getByRole("button", { name: "Calendar" });
  expect(select).toHaveTextContent("Choose a calendar");
  expect(screen.getByRole("button", { name: "Save plan" })).toBeDisabled();
  fireEvent.click(select);
  expect(screen.getByRole("button", { name: /Holidays · calendar/ })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: /Work calendar · calendar.work/ }));
  fireEvent.change(screen.getByLabelText("Where?"), { target: { value: "Park" } });
  fireEvent.change(screen.getByLabelText("A little reminder"), { target: { value: "Bring cocoa" } });
  expect(screen.getByLabelText("Time")).toHaveValue("12:30");
  expect(screen.getByLabelText("End time")).toHaveValue("13:30");
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "16:00" } });
  expect(screen.getByLabelText("End time")).toHaveValue("17:00");
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "15:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Save plan" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("End date and time must be after the start.");
  expect(ha.callService).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "17:00" } });
  const request = deferred<unknown>();
  vi.mocked(ha.callService).mockReturnValueOnce(request.promise);
  fireEvent.click(screen.getByRole("button", { name: "Save plan" }));
  expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
  fireEvent.submit(screen.getByLabelText("What’s happening?").closest("form")!);
  expect(ha.callService).toHaveBeenCalledExactlyOnceWith(conn, "calendar", "create_event", {
    summary: "Evening walk", start_date_time: "2026-10-07T16:00:00", end_date_time: "2026-10-07T17:00:00", location: "Park", description: "Bring cocoa",
  }, { entity_id: "calendar.work" });
  vi.mocked(haFetch).mockImplementation(async input => ({ ok: true, json: async () => String(input).includes("calendar.work") ? [{ summary: "Evening walk", start: "2026-10-07T14:00:00Z", end: "2026-10-07T15:00:00Z", location: "Park", description: "Bring cocoa" }] : [] }) as Response);
  await act(async () => request.resolve({}));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  const grid = within(screen.getByRole("region", { name: "Family weekly calendar" }));
  expect(await grid.findAllByRole("button", { name: /Evening walk/ })).toHaveLength(1);
  expect(JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!).events).toEqual([]);
});

it("preserves a failed calendar draft and blocks writes offline or without a writable calendar", async () => {
  const { household } = setupWritableCalendars();
  window.history.replaceState(null, "", "/calendar?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  await waitFor(() => expect(haFetch).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText("Loading plans…")).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "Add a plan for Morgan" }));
  expect(await screen.findByLabelText("Date")).toHaveValue("2026-10-07");
  expect(screen.getByLabelText("End date")).toHaveValue("2026-10-07");
  expect(screen.getByRole("button", { name: "Calendar" })).toHaveTextContent("Morgan calendar");
  fireEvent.change(screen.getByLabelText("What’s happening?"), { target: { value: "Keep this draft" } });
  vi.mocked(ha.callService).mockRejectedValueOnce(new Error("Permission denied with private details"));
  fireEvent.click(screen.getByRole("button", { name: "Save plan" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Check the calendar before trying again");
  expect(screen.getByLabelText("What’s happening?")).toHaveValue("Keep this draft");
  expect(screen.queryByText(/private details/)).not.toBeInTheDocument();
  expect(JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!).events).toEqual([]);
  act(() => conn.emit("disconnected"));
  expect(screen.getByRole("button", { name: "Save plan" })).toBeDisabled();
  act(() => conn.emit("ready"));
  act(() => conn.entityCallback?.({ ...household, "calendar.morgan": state("calendar.morgan", "off", { supported_features: 0 }) }));
  expect(await screen.findByText(/No writable calendar is available for Morgan/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save plan" })).toBeDisabled();
  fireEvent.submit(screen.getByLabelText("What’s happening?").closest("form")!);
  expect(ha.callService).toHaveBeenCalledOnce();
});

it("keeps calendar subscriptions across navigation and replaces them for date ranges and reconnects", async () => {
  setupWritableCalendars();
  const subscriptions: { id: string; receive: (message: { events: unknown }) => void; unsubscribe: typeof haFetch }[] = [];
  conn.subscribeMessage.mockImplementation(async (receive, message) => {
    const unsubscribe = vi.fn(async () => {});
    if (message.type !== "calendar/event/subscribe") return unsubscribe;
    subscriptions.push({ id: message.entity_id, receive, unsubscribe });
    queueMicrotask(() => receive({ events: [] }));
    return unsubscribe;
  });
  window.history.replaceState(null, "", "/calendar?auth_callback=1&code=fixture&state=fixture");
  const view = render(<App />);
  await waitFor(() => expect(subscriptions).toHaveLength(8));
  expect(conn.subscribeMessage).toHaveBeenCalledWith(expect.any(Function), { type: "calendar/event/subscribe", entity_id: "calendar.house", start: "2026-10-06T22:00:00.000Z", end: "2026-10-13T22:00:00.000Z" }, { resubscribe: false });
  const house = subscriptions.find(s => s.id === "calendar.house")!;
  const event = { summary: "Created in Home Assistant", start: "2026-10-07T14:00:00+02:00", end: "2026-10-07T15:00:00+02:00" };
  act(() => house.receive({ events: [event] }));
  expect(screen.getByRole("button", { name: /Created in Home Assistant/ })).toBeInTheDocument();
  act(() => house.receive({ events: [{ ...event, summary: "Updated in Google" }] }));
  expect(screen.queryByRole("button", { name: /Created in Home Assistant/ })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Updated in Google/ })).toBeInTheDocument();
  act(() => house.receive({ events: [] }));
  expect(screen.queryByRole("button", { name: /Updated in Google/ })).not.toBeInTheDocument();
  act(() => house.receive({ events: [{ summary: "Invalid event", start: 123 }] }));
  expect(screen.getByRole("alert")).toHaveTextContent("Could not read calendar.house");
  act(() => house.receive({ events: [event] }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Next week" }));
  expect(house.unsubscribe).toHaveBeenCalledOnce();
  act(() => house.receive({ events: [event] }));
  expect(screen.queryByRole("button", { name: /Created in Home Assistant/ })).not.toBeInTheDocument();
  await waitFor(() => expect(subscriptions).toHaveLength(12));
  const retained = subscriptions.filter(subscription => !subscription.unsubscribe.mock.calls.length);
  await navigate("School");
  expect(retained.every(subscription => !subscription.unsubscribe.mock.calls.length)).toBe(true);
  await navigate("Calendar");
  expect(subscriptions).toHaveLength(12);
  act(() => conn.emit("disconnected"));
  expect(subscriptions.every(s => s.unsubscribe.mock.calls.length === 1)).toBe(true);
  act(() => conn.emit("ready"));
  act(() => conn.entityCallback?.({ ...states, "calendar.house": state("calendar.house", "off") }));
  await waitFor(() => expect(subscriptions).toHaveLength(14));
  expect(haFetch).not.toHaveBeenCalled();
  view.unmount();
  expect(subscriptions.every(s => s.unsubscribe.mock.calls.length === 1)).toBe(true);
});

it("cleans up a calendar subscription acknowledged after its range was closed", async () => {
  const client = await connectedClient();
  const pending = deferred<() => Promise<void>>();
  conn.subscribeMessage.mockReturnValueOnce(pending.promise);
  const controller = new AbortController(), receive = vi.fn(), unsubscribe = vi.fn(async () => {});
  client.watchCalendarEvents("calendar.house", "2026-10-07T00:00:00Z", "2026-10-08T00:00:00Z", controller.signal, receive);
  controller.abort();
  await act(async () => pending.resolve(unsubscribe));
  conn.subscribeMessage.mock.calls[0][0]({ events: [] });
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(receive).not.toHaveBeenCalled();
});

it("refreshes older HA calendars after state changes and polls changes that leave entity state unchanged", async () => {
  const client = await connectedClient();
  vi.useFakeTimers();
  const event = { summary: "Google event", start: "2026-10-07T14:00:00Z", end: "2026-10-07T15:00:00Z" };
  setHaFetch(vi.fn().mockResolvedValue({ ok: true, json: async () => [event] }));
  const controller = new AbortController(), receive = vi.fn();
  client.watchCalendarEvents("calendar.house", "2026-10-07T00:00:00Z", "2026-10-08T00:00:00Z", controller.signal, receive);
  await act(async () => {});
  expect(receive).toHaveBeenLastCalledWith([event]);
  act(() => conn.entityCallback?.({ ...states, "calendar.house": state("calendar.house", "off") }));
  await act(async () => {});
  expect(haFetch).toHaveBeenCalledTimes(2);
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(haFetch).toHaveBeenCalledTimes(3);
  controller.abort();
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(haFetch).toHaveBeenCalledTimes(3);
});

it("rejects malformed calendar dates instead of crashing the planner", async () => {
  const client = await connectedClient();
  setHaFetch(vi.fn().mockResolvedValue({ ok: true, json: async () => [{ summary: "Broken", start: 123, end: "no date" }] }));
  await expect(client.calendarEvents("calendar.house", "start", "end", new AbortController().signal)).rejects.toThrow("could not be read");
});
it("disables an already-open physical confirmation when its connection becomes stale", async () => {
  const submit = vi.fn().mockResolvedValue(undefined);
  const view = render(<PinPadModal open onOpenChange={() => {}} title="Unlock" description="Confirm action" onSubmit={submit} />);
  expect(screen.getByRole("button", { name: "Confirm" })).not.toBeDisabled();
  view.rerender(<PinPadModal open disabled onOpenChange={() => {}} title="Unlock" description="Confirm action" onSubmit={submit} />);
  expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
  fireEvent.submit(screen.getByRole("button", { name: "Confirm" }).closest("form"));
  expect(submit).not.toHaveBeenCalled();
});

it("restores the dashboard in a new tab without replaying commands or changing planner storage", async () => {
  const client = await connectedClient();
  await client.command("light.living", "turn_off");
  seedSettings({ memberOrder: ["home|person.morgan"] });
  client.dispose();
  sessionStorage.clear();
  conn = new FakeConnection();
  vi.mocked(ha.createConnection).mockResolvedValue(conn as unknown as Connection);
  const restored = newClient();
  restored.start();
  await waitFor(() => expect(restored.getSnapshot().status).toBe("connected"));
  expect(restored.getSnapshot().states).toEqual(states);
  expect(restored.getSnapshot().commands).toEqual({});
  expect(ha.callService).toHaveBeenCalledOnce();
  expect(serverConfig.settings.memberOrder).toEqual(["home|person.morgan"]);
});

it("shows HA zones with live presence, passive metadata and honest missing or stale readings", async () => {
  const zoneStates = {
    ...states,
    "zone.home": state("zone.home", "2", { friendly_name: "Our home", radius: 100, latitude: 0, longitude: 0, passive: false }),
    "zone.school": state("zone.school", "0", { friendly_name: "School zone", radius: 250, passive: true }),
    "zone.work": state("zone.work", "unknown", { friendly_name: "Work zone", latitude: 999, radius: -1 }),
    "zone.other": state("zone.other", "unavailable", { friendly_name: "Other zone" }),
  };
  vi.mocked(ha.subscribeEntities).mockImplementation((connection, callback) => {
    const fake = connection as unknown as FakeConnection;
    fake.entityCallback = callback;
    queueMicrotask(() => callback(zoneStates));
    return fake.unsubscribeEntities;
  });
  window.history.replaceState(null, "", "/zones?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  const home = within(await screen.findByRole("article", { name: "Our home" }));
  expect(home.getByText("2 people")).toBeInTheDocument();
  expect(home.getByText("100 m")).toBeInTheDocument();
  expect(home.getAllByText("0")).toHaveLength(2);
  expect(home.getByText("Active")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Manage zones in Home Assistant" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Zone settings" }));
  expect(screen.getByRole("link", { name: "Manage zones in Home Assistant" })).toHaveAttribute("href", "http://ha.local:8123/config/zone");
  expect(within(screen.getByRole("article", { name: "School zone" })).getByText("Passive · automations only")).toBeInTheDocument();
  const work = within(screen.getByRole("article", { name: "Work zone" }));
  expect(work.getByText("unknown")).toBeInTheDocument();
  expect(work.getAllByText("Not reported")).toHaveLength(4);
  expect(screen.getByText("unavailable")).toBeInTheDocument();
  act(() => conn.entityCallback?.({ ...zoneStates, "zone.home": state("zone.home", "1", zoneStates["zone.home"].attributes) }));
  expect(home.getByText("1 person")).toBeInTheDocument();
  act(() => conn.emit("disconnected"));
  expect(home.getByText("Stale · 1 person")).toBeInTheDocument();
  expect(screen.getByText("Cached zone readings are stale while Home Assistant is offline.")).toBeInTheDocument();
  expect(ha.callService).not.toHaveBeenCalled();
});

it("keeps dimmers on the family dashboard, including off lights without a brightness reading", async () => {
  window.history.replaceState(null, "", "/?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  const slider = await screen.findByRole("slider", { name: "Living Room Light brightness" });
  await waitFor(() => expect(slider).not.toHaveAttribute("data-disabled"));
  const off = state("light.living", "off", { friendly_name: "Living Room Light", supported_color_modes: ["brightness"] });
  act(() => conn.entityCallback?.({ ...states, "light.living": off }));
  expect(slider).toHaveAttribute("aria-valuenow", "1");
  fireEvent.keyDown(slider, { key: "ArrowRight" });
  await waitFor(() => expect(ha.callService).toHaveBeenCalledWith(conn, "light", "turn_on", { brightness: 5 }, { entity_id: "light.living" }));
  expect(screen.getByRole("button", { name: "Toggle Living Room Light" })).toHaveAttribute("aria-pressed", "false");
  act(() => conn.entityCallback?.({ ...states, "light.living": { ...off, attributes: { ...off.attributes, supported_color_modes: ["onoff"] } } }));
  expect(screen.queryByRole("slider", { name: "Living Room Light brightness" })).not.toBeInTheDocument();
  act(() => conn.entityCallback?.({ ...states, "light.living": { ...off, state: "unavailable" } }));
  expect(screen.getByRole("slider", { name: "Living Room Light brightness" })).toHaveAttribute("data-disabled");
});

it("saves grouped favorites, preserves groups through renames and cancel, and clears removed assignments", async () => {
  window.history.replaceState(null, "", "/?auth_callback=1&code=fixture&state=fixture");
  const view = render(<App />);
  await screen.findByRole("button", { name: "Toggle Living Room Light" });
  fireEvent.click(screen.getByRole("button", { name: "Customize home favorites" }));
  fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
  await confirmAction("Remove favorites");
  fireEvent.click(screen.getByRole("button", { name: "Choose favorites: Light" }));
  fireEvent.click(screen.getByRole("button", { name: /All entities/ }));
  fireEvent.change(screen.getByRole("searchbox", { name: "Search devices and entities" }), { target: { value: "Living Room" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Living Room Light" }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  fireEvent.click(screen.getByRole("button", { name: /^Sensor \d+ available/ }));
  fireEvent.click(screen.getByRole("button", { name: "Choose favorites: Sensor" }));
  fireEvent.click(screen.getByRole("button", { name: /All entities/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Power" }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  fireEvent.click(screen.getByRole("button", { name: /^Scene \d+ available/ }));
  fireEvent.click(screen.getByRole("button", { name: "Choose favorites: Scene" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Evening" }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  const addGroup = (name: string) => {
    fireEvent.change(screen.getByRole("textbox", { name: "New group name" }), { target: { value: name } });
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
  };
  const chooseGroup = (card: string, group: string) => {
    fireEvent.click(screen.getByRole("button", { name: `Card group for ${card}` }));
    fireEvent.click(screen.getByRole("option", { name: group }));
  };
  addGroup("  Example group  ");
  addGroup("Empty example");
  chooseGroup("Living Room Light", "Example group");
  chooseGroup("Evening", "Example group");
  fireEvent.click(screen.getByRole("button", { name: "Save favorites" }));
  const favorites = () => within(screen.getByRole("region", { name: "Home favorites" }));
  expect(favorites().getAllByRole("article")).toHaveLength(3);
  expect(favorites().getByRole("button", { name: "Activate Evening" })).toBeInTheDocument();
  expect(favorites().getByRole("heading", { name: "Example group" }).parentElement.querySelectorAll("article")).toHaveLength(2);
  expect(favorites().getByRole("heading", { name: "Other" }).parentElement.querySelectorAll("article")).toHaveLength(1);
  const saved = JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!);
  expect(saved.homeEntities).toEqual(["home|stable-light", "home|stable-sensor", "home|scene.evening"]);
  expect(saved.homeEntityGroups).toEqual({ "home|stable-light": "Example group", "home|scene.evening": "Example group" });
  expect(saved.homeGroups).toEqual(["Example group", "Empty example"]);
  fireEvent.click(screen.getByRole("button", { name: "Customize home favorites" }));
  addGroup("Unsaved group");
  chooseGroup("Living Room Light", "Unsaved group");
  fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
  await confirmAction("Remove favorites");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(favorites().getAllByRole("article")).toHaveLength(3);
  expect(favorites().queryByRole("heading", { name: "Unsaved group" })).not.toBeInTheDocument();
  view.unmount();
  conn = new FakeConnection();
  conn.sendMessagePromise.mockImplementation(async ({ type }) => ({ "config/area_registry/list": registries.areas, "config/device_registry/list": registries.devices, "config/entity_registry/list": registries.entities.map(e => e.id === "stable-light" ? { ...e, name: "Sofa light" } : e) })[type]);
  vi.mocked(ha.createConnection).mockResolvedValue(conn as unknown as Connection);
  render(<App />);
  await screen.findByRole("button", { name: "Toggle Sofa light" });
  expect(within(favorites().getByRole("heading", { name: "Example group" }).parentElement).getByRole("article", { name: "Sofa light" })).toBeInTheDocument();
  expect(favorites().getAllByRole("article")).toHaveLength(3);
  expect(favorites().queryByRole("button", { name: "Toggle Charger power" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Customize home favorites" }));
  fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
  await confirmAction("Remove favorites");
  fireEvent.click(screen.getByRole("button", { name: "Save favorites" }));
  expect(favorites().queryByRole("article")).not.toBeInTheDocument();
  expect(favorites().queryByRole("button", { name: "Activate Evening" })).not.toBeInTheDocument();
  expect(JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!).homeEntities).toEqual([]);
  expect(serverConfig.settings.homeEntityGroups).toEqual({});
  expect(serverConfig.settings.homeGroups).toEqual(["Example group", "Empty example"]);
  expect(JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!).events).toEqual(saved.events);
  fireEvent.click(within(screen.getByRole("navigation", { name: "Main navigation" })).getByRole("link", { name: "Smart home" }));
  fireEvent.click(within(screen.getByRole("navigation", { name: "Main navigation" })).getByRole("link", { name: "Today" }));
  expect(favorites().queryByRole("article")).not.toBeInTheDocument();
  expect(ha.callService).not.toHaveBeenCalled();
});

it("offers temperature, mode and blind controls without duplicating raw state labels", async () => {
  serverConfig.settings.smartHome.layout = [configuredCard("home|climate.living", "climate"), configuredCard("home|cover.blind", "cover"), configuredCard("home|lock.front", "lock")];
  window.history.replaceState(null, "", "/home?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  const target = await screen.findByRole("button", { name: "Increase temperature for Living" });
  await waitFor(() => expect(target).toBeEnabled());
  fireEvent.click(target);
  await waitFor(() => expect(ha.callService).toHaveBeenCalledWith(conn, "climate", "set_temperature", { temperature: 21.5 }, { entity_id: "climate.living" }));
  fireEvent.click(within(screen.getByRole("article", { name: "Living" })).getByRole("button", { name: "More controls" }));
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Living mode" })).toBeEnabled());
  fireEvent.change(screen.getByRole("combobox", { name: "Living mode" }), { target: { value: "off" } });
  await confirmAction("Confirm");
  await waitFor(() => expect(ha.callService).toHaveBeenCalledWith(conn, "climate", "set_hvac_mode", { hvac_mode: "off" }, { entity_id: "climate.living" }));
  fireEvent.keyDown(screen.getByRole("slider", { name: "Blind open" }), { key: "ArrowLeft" });
  await waitFor(() => expect(ha.callService).toHaveBeenCalledWith(conn, "cover", "set_cover_position", { position: 49 }, { entity_id: "cover.blind" }));
  const lock = within(screen.getByRole("article", { name: "Front" }));
  expect(lock.queryByRole("button", { name: "Lock Front" })).not.toBeInTheDocument();
  fireEvent.click(lock.getByRole("button", { name: "Unlock Front" }));
  expect(await screen.findByLabelText("Code")).toBeInTheDocument();
  expect(ha.callService).toHaveBeenCalledTimes(3);
});

it("shows spinners on busy device and scene controls, clears them on completion, and keeps errors", async () => {
  window.history.replaceState(null, "", "/?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  const toggle = await screen.findByRole("button", { name: "Toggle Living Room Light" });
  await waitFor(() => expect(toggle).toBeEnabled());
  const request = deferred<unknown>();
  vi.mocked(ha.callService).mockReturnValueOnce(request.promise);
  fireEvent.click(toggle);
  const controller = toggle.closest(".command-controller")!;
  expect(controller).toHaveAttribute("aria-busy", "true");
  expect(within(controller as HTMLElement).getByRole("status").querySelector(".animate-spin")).toBeInTheDocument();
  expect(toggle).toBeDisabled();
  expect(screen.queryByText(/Sending…|Request sent/)).not.toBeInTheDocument();
  await act(async () => request.resolve({}));
  expect(controller).toHaveAttribute("aria-busy", "false");
  expect(within(controller as HTMLElement).queryByRole("status")).not.toBeInTheDocument();
  expect(toggle).toBeEnabled();
  expect(toggle).toHaveAttribute("aria-pressed", "true"); // Service acceptance still does not invent a physical state change.
  expect(screen.queryByText(/Sending…|Request sent/)).not.toBeInTheDocument();
  const rejected = deferred<unknown>();
  vi.mocked(ha.callService).mockReturnValueOnce(rejected.promise);
  const scene = screen.getByRole("button", { name: "Activate Evening" });
  fireEvent.click(scene);
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  const sceneController = scene.closest(".command-controller")!;
  expect(sceneController).toHaveAttribute("aria-busy", "true");
  expect(within(sceneController as HTMLElement).getByRole("status", { hidden: true }).querySelector(".animate-spin")).toBeInTheDocument();
  expect(scene).toBeDisabled();
  await act(async () => rejected.reject(new Error("HA rejection")));
  expect(within(sceneController as HTMLElement).getByRole("alert")).toHaveTextContent("Home Assistant rejected");
  expect(within(sceneController as HTMLElement).queryByRole("status")).not.toBeInTheDocument();
  expect(sceneController).toHaveAttribute("aria-busy", "false");
  expect(scene).toBeEnabled();
});

it.each([["Example person", "home|person.example"], ["Everyone", "home|person.everyone"]])("saves preset and custom colors for %s, retains them after reordering and reload, and uses them in calendars and lists", async (name, member) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-07T10:00:00Z"));
  const household = { ...states,
    "person.example": state("person.example", "home", { friendly_name: "Example person" }),
    "person.other": state("person.other", "home", { friendly_name: "Other person" }),
    "calendar.example": state("calendar.example", "off"),
    "todo.example": state("todo.example", "0"),
  };
  vi.mocked(ha.subscribeEntities).mockImplementation((connection, callback) => {
    (connection as unknown as FakeConnection).entityCallback = callback;
    queueMicrotask(() => callback(household));
    return conn.unsubscribeEntities;
  });
  setHaFetch(vi.fn().mockResolvedValue({ ok: true, json: async () => [{ summary: "Example event", start: "2026-10-07", end: "2026-10-08" }] }));
  seedSettings({ calendarMembers: { "home|calendar.example": member }, todoLists: { "home|todo.example": { kind: "tasks", member } } });
  window.history.replaceState(null, "", "/settings/people");
  const view = render(<App />);
  const trigger = await screen.findByRole("button", { name: `Color for ${name}` });
  await waitFor(() => expect(trigger).toBeEnabled());
  await act(async () => fireEvent.click(trigger));
  expect(within(screen.getByRole("group", { name: "Preset colors" })).getAllByRole("button")).toHaveLength(12);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Teal" })));
  expect(serverConfig.settings.memberColors[member]).toBe("#a5c9bd");
  expect(screen.getByRole("button", { name: "Teal" })).toHaveAttribute("aria-pressed", "true");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Custom color" })));
  fireEvent.change(screen.getByLabelText("Hex color"), { target: { value: "invalid" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply color" }));
  expect(screen.getByLabelText("Hex color")).toHaveAttribute("aria-invalid", "true");
  expect(serverConfig.settings.memberColors[member]).toBe("#a5c9bd");
  fireEvent.change(screen.getByLabelText("Choose custom color"), { target: { value: "#112233" } });
  expect(screen.getByLabelText("Hex color")).toHaveValue("#112233");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply color" })));
  expect(serverConfig.settings.memberColors[member]).toBe("#112233");
  await act(async () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Move Other person up" })));
  const avatar = () => screen.getByLabelText(name, { selector: ".member-avatar" });
  expect(avatar()).toHaveStyle({ background: "#112233", color: "#ffffff", borderColor: "#112233" });
  await navigate("Calendar");
  const event = await screen.findByRole("button", { name: /Example event/ });
  expect(event.style.getPropertyValue("--member")).toBe("#112233");
  expect(event.closest("tbody")?.style.getPropertyValue("--member")).toBe("#112233");
  fireEvent.click(screen.getByRole("button", { name: "Calendar settings" }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "By person" })));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Calendar settings" })).getByRole("button", { name: "Close" }));
  expect(screen.getByRole("button", { name: /Example event/ }).style.getPropertyValue("--member")).toBe("#112233");
  expect(screen.getByRole("button", { name: /Example event/ }).closest<HTMLElement>(".calendar-lane")?.style.getPropertyValue("--member")).toBe("#112233");
  await navigate("Lists");
  fireEvent.click(await screen.findByRole("button", { name: /Family tasks/ }));
  expect(avatar()).toHaveStyle({ background: "#112233" });
  view.unmount();
  conn = new FakeConnection();
  vi.mocked(ha.createConnection).mockResolvedValue(conn as unknown as Connection);
  window.history.replaceState(null, "", "/settings/people");
  render(<App />);
  await waitFor(() => expect(screen.getByRole("button", { name: `Color for ${name}` })).toBeEnabled());
  expect(avatar()).toHaveStyle({ background: "#112233" });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: `Color for ${name}` })));
  expect(screen.getByLabelText("Hex color")).toHaveValue("#112233");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Green" })));
  expect(screen.queryByLabelText("Hex color")).not.toBeInTheDocument();
  expect(serverConfig.settings.memberColors[member]).toBe("#c7d29c");
});

it("assigns HA calendars to real people in both views, persists setup, without local event storage", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-07T10:00:00Z"));
  const household = { ...states,
    "person.morgan": state("person.morgan", "home", { friendly_name: "Morgan" }),
    "person.riley": state("person.riley", "not_home", { friendly_name: "Riley" }),
    "calendar.morgan": state("calendar.morgan", "off", { friendly_name: "Morgan calendar" }),
  };
  vi.mocked(ha.subscribeEntities).mockImplementation((connection, callback) => {
    (connection as unknown as FakeConnection).entityCallback = callback;
    queueMicrotask(() => callback(household));
    return conn.unsubscribeEntities;
  });
  const event = { summary: "Dentist appointment", start: { dateTime: "2026-10-07T13:00:00Z" }, end: { dateTime: "2026-10-07T14:00:00Z" } };
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => [event] });
  setHaFetch(fetchMock);
  seedSettings({ events: [{ id: "legacy", title: "Local library visit", date: "2026-10-08", time: "16:00", member: "home|person.riley", location: "", note: "" }], items: [], timetables: {} });
  window.history.replaceState(null, "", "/settings/calendars?auth_callback=1&code=fixture&state=fixture");
  const view = render(<App />);
  const assignment = within(await screen.findByRole("group", { name: "Morgan" })).getByRole("button", { name: "Add calendar for Morgan" });
  await waitFor(() => expect(assignment).not.toBeDisabled());
  expect(assignment).toHaveTextContent("Add calendar…");
  expect(fetchMock).not.toHaveBeenCalled();
  chooseEntity(assignment, "calendar.morgan");
  fireEvent.click(within(screen.getByRole("navigation", { name: "Main navigation" })).getByRole("link", { name: "Calendar" }));
  expect(await screen.findByRole("button", { name: /Dentist appointment.*15:00 – 16:00/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Calendar settings" }));
  expect(screen.getByRole("button", { name: "Weekly grid" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(within(screen.getByRole("dialog", { name: "Calendar settings" })).getByRole("button", { name: "Close" }));
  const row = (name: string) => within(screen.getByRole("rowheader", { name }).closest("tr")!);
  expect(row("Morgan").getByRole("button", { name: /Dentist appointment/ })).toBeInTheDocument();
  expect(row("Riley").queryByRole("button", { name: /Dentist appointment/ })).not.toBeInTheDocument();
  expect(row("Riley").queryByRole("button", { name: /Local library visit/ })).not.toBeInTheDocument();
  expect(JSON.stringify(serverConfig)).not.toMatch(/Local library visit|Dentist appointment/);
  view.unmount();
  conn = new FakeConnection();
  vi.mocked(ha.createConnection).mockResolvedValue(conn as unknown as Connection);
  const restored = render(<App />);
  expect(await within(await screen.findByRole("table")).findByRole("button", { name: /Dentist appointment/ })).toBeInTheDocument();
  expect(serverConfig.settings.calendarMembers).toEqual({ "home|calendar.morgan": "home|person.morgan" });

});

it("selects multiple calendars per person, moves and clears assignments, and restores the saved selections", async () => {
  const instance = "http://ha.local:8123";
  const household = { ...states,
    "person.morgan": state("person.morgan", "home", { friendly_name: "Morgan" }),
    "person.riley": state("person.riley", "home", { friendly_name: "Riley" }),
    "calendar.personal": state("calendar.personal", "off", { friendly_name: "Personal" }),
    "calendar.work": state("calendar.work", "off", { friendly_name: "Work" }),
    "calendar.shared": state("calendar.shared", "off", { friendly_name: "Shared" }),
  };
  vi.mocked(ha.subscribeEntities).mockImplementation((connection, callback) => {
    (connection as unknown as FakeConnection).entityCallback = callback;
    queueMicrotask(() => callback(household));
    return conn.unsubscribeEntities;
  });
  seedSettings({ events: [], items: [], timetables: {}, calendarMembers: {
    [`home|calendar.personal`]: `home|person.morgan`, [`home|calendar.shared`]: "home|person.everyone",
  } });
  window.history.replaceState(null, "", "/settings/calendars?auth_callback=1&code=fixture&state=fixture");
  const view = render(<App />);
  await screen.findByRole("group", { name: "Morgan" });
  const selected = (person: string, calendar: string) => within(screen.getByRole("group", { name: person })).getByRole("button", { name: `Remove ${calendar} from ${person}` });
  const dropdown = (person: string) => screen.getByRole("button", { name: `Add calendar for ${person}` });
  const add = (person: string, calendar: string) => chooseEntity(dropdown(person), `calendar.${calendar}`);
  await waitFor(() => expect(dropdown("Morgan")).not.toBeDisabled());
  expect(selected("Morgan", "Personal")).toBeInTheDocument();
  expect(selected("Everyone", "Shared")).toBeInTheDocument();
  fireEvent.click(dropdown("Morgan"));
  expect(screen.queryByRole("button", { name: "Personal · calendar.personal" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(dropdown("Riley"));
  expect(screen.getByText("— move from Morgan")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  add("Morgan", "work");
  expect(dropdown("Morgan")).toHaveTextContent("Add calendar…");
  expect(selected("Morgan", "Work")).toBeInTheDocument();
  expect(selected("Morgan", "Personal")).toBeInTheDocument();
  add("Riley", "personal");
  expect(JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!).calendarMembers[`home|calendar.personal`]).toBe(`home|person.morgan`);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(selected("Morgan", "Personal")).toBeInTheDocument();
  add("Riley", "personal");
  await confirmAction("Move calendar");
  expect(selected("Riley", "Personal")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Remove Personal from Morgan" })).not.toBeInTheDocument();
  fireEvent.click(selected("Riley", "Personal"));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(selected("Riley", "Personal")).toBeInTheDocument();
  fireEvent.click(selected("Riley", "Personal"));
  await confirmAction("Unlink calendar");
  expect(savedSettings().calendarMembers[`home|calendar.personal`]).toBeUndefined();
  fireEvent.click(dropdown("Riley"));
  expect(screen.getByRole("button", { name: "Personal · calendar.personal" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  add("Everyone", "personal");
  add("Everyone", "work");
  await confirmAction("Move calendar");
  expect(dropdown("Everyone")).toBeDisabled();
  expect(dropdown("Everyone")).toHaveTextContent("All calendars selected");
  add("Morgan", "work");
  await confirmAction("Move calendar");
  act(() => conn.emit("disconnected"));
  expect(dropdown("Morgan")).toBeDisabled();
  expect(selected("Morgan", "Work")).toBeDisabled();
  expect(selected("Everyone", "Personal")).toBeDisabled();
  view.unmount();
  conn = new FakeConnection();
  vi.mocked(ha.createConnection).mockResolvedValue(conn as unknown as Connection);
  render(<App />);
  await screen.findByRole("group", { name: "Morgan" });
  await waitFor(() => expect(dropdown("Morgan")).not.toBeDisabled());
  expect(selected("Morgan", "Work")).toBeInTheDocument();
  expect(selected("Everyone", "Personal")).toBeInTheDocument();
  expect(selected("Everyone", "Shared")).toBeInTheDocument();
});

it("keeps successful calendar reads visible alongside errors and during disconnects", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-07T10:00:00Z"));
  vi.mocked(ha.subscribeEntities).mockImplementation((connection, callback) => {
    (connection as unknown as FakeConnection).entityCallback = callback;
    queueMicrotask(() => callback({ ...states, "person.morgan": state("person.morgan", "home", { friendly_name: "Morgan" }), "calendar.good": state("calendar.good", "off"), "calendar.denied": state("calendar.denied", "off") }));
    return conn.unsubscribeEntities;
  });
  setHaFetch(vi.fn(async (url: string) => url.includes("calendar.denied") ? { ok: false, status: 403 } : { ok: true, json: async () => [{ summary: "Shared day", start: "2026-10-07", end: "2026-10-08" }] }));
  seedSettings({ events: [], items: [], timetables: {}, calendarMembers: { "home|calendar.good": "home|person.everyone", "home|calendar.denied": "home|person.everyone" } });
  window.history.replaceState(null, "", "/calendar?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  const plan = await screen.findByRole("button", { name: /Shared day/ });
  expect(plan).toBeVisible();
  expect(within(screen.getByRole("rowheader", { name: "Everyone" }).closest("tr")!).getByRole("button", { name: /Shared day/ })).toBeVisible();
  expect(within(screen.getByRole("rowheader", { name: "Morgan" }).closest("tr")!).queryByRole("button", { name: /Shared day/ })).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("Could not read calendar.denied");
  act(() => conn.emit("disconnected"));
  expect(screen.getByRole("button", { name: /Shared day/ })).toBe(plan);
  expect(plan).toBeVisible();
  expect(screen.getByText("Showing last loaded plans.")).toBeInTheDocument();
  expect(screen.queryByText(/Anna|Erik|Emma|Leo/)).not.toBeInTheDocument();
});

it("keeps shopping usable without people and hides tasks assigned to the removed built-in person", async () => {
  vi.mocked(ha.subscribeEntities).mockImplementation((_connection, callback) => {
    queueMicrotask(() => callback({ ...deviceStates, "todo.shopping": state("todo.shopping", "1"), "todo.legacy": state("todo.legacy", "1") }));
    return conn.unsubscribeEntities;
  });
  const originalRead = conn.sendMessagePromise.getMockImplementation()!;
  conn.sendMessagePromise.mockImplementation(async message => message.type === "todo/item/list"
    ? { items: [{ uid: "milk", summary: "Milk", status: "needs_action" }] } : originalRead(message));
  seedSettings({ todoLists: {
    "home|todo.shopping": { kind: "shopping", member: "everyone" },
    "home|todo.legacy": { kind: "tasks", member: "everyone" },
  } });
  window.history.replaceState(null, "", "/lists");
  render(<App />);
  expect(await screen.findByRole("checkbox", { name: "Milk" })).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Shopping" }).querySelector(".shopping-avatar .lucide-shopping-basket")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Shopping 1" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Family tasks/ }));
  expect(screen.getByText("No lists selected.")).toBeInTheDocument();
  expect(conn.sendMessagePromise).not.toHaveBeenCalledWith({ type: "todo/item/list", entity_id: "todo.legacy" });
});

it("assigns one task and daily list per person plus shared shopping, moves selections and restores them", async () => {
  const instance = "http://ha.local:8123";
  const household = { ...states, "person.morgan": state("person.morgan", "home", { friendly_name: "Morgan" }),
    ...Object.fromEntries(["family", "personal", "daily", "routine", "shopping", "weekend"].map(id => [`todo.${id}`, state(`todo.${id}`, "0", { friendly_name: id })])),
  };
  vi.mocked(ha.subscribeEntities).mockImplementation((connection, callback) => {
    (connection as unknown as FakeConnection).entityCallback = callback;
    queueMicrotask(() => callback(household));
    return conn.unsubscribeEntities;
  });
  window.history.replaceState(null, "", "/settings/lists?auth_callback=1&code=fixture&state=fixture");
  const view = render(<App />);
  const select = (name: string) => screen.getByRole("button", { name });
  const panel = (name: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Settings sections" })).getByRole("link", { name }));
  fireEvent.click(await screen.findByRole("link", { name: "Morgan" }));
  await waitFor(() => expect(select("Tasks for Morgan")).toBeEnabled());
  const choose = async (name: string, list: string) => {
    panel(name.includes(" for ") ? name.split(" for ")[1] : "Shopping lists");
    if (list) chooseEntity(select(name), `todo.${list}`);
    else { fireEvent.click(select(name)); fireEvent.click(screen.getByRole("button", { name: "No list selected" })); }
    await act(async () => {});
  };
  await choose("Tasks for Everyone", "family");
  await choose("Tasks for Morgan", "personal");
  await choose("Daily tasks for Everyone", "daily");
  await choose("Daily tasks for Morgan", "routine");
  await choose("Add shopping list", "shopping");
  await choose("Add shopping list", "weekend");
  expect(savedSettings().todoLists).toEqual({
    [`home|todo.family`]: { kind: "tasks", member: "home|person.everyone" },
    [`home|todo.personal`]: { kind: "tasks", member: `home|person.morgan` },
    [`home|todo.daily`]: { kind: "daily", member: "home|person.everyone" },
    [`home|todo.routine`]: { kind: "daily", member: `home|person.morgan` },
    [`home|todo.weekend`]: { kind: "shopping", member: "everyone" },
    [`home|todo.shopping`]: { kind: "shopping", member: "everyone" },
  });
  const iconButton = screen.getByRole("button", { name: "Choose list icon for weekend" });
  fireEvent.click(iconButton);
  const iconDialog = () => within(screen.getByRole("dialog", { name: "Choose list icon for weekend" }));
  expect(iconDialog().getByRole("button", { name: "Shopping basket" })).toHaveAttribute("aria-pressed", "true");
  const search = iconDialog().getByRole("searchbox", { name: "Search icons" });
  fireEvent.change(search, { target: { value: "no match" } });
  expect(iconDialog().getByRole("status")).toHaveTextContent("No matching icons");
  fireEvent.change(search, { target: { value: "CHRISTMAS" } });
  expect(iconDialog().queryByRole("button", { name: "Hardware" })).toBeNull();
  fireEvent.click(iconDialog().getByRole("button", { name: "Christmas tree" }));
  await waitFor(() => expect(savedSettings().todoLists["home|todo.weekend"].display.shoppingIcon).toBe("christmas"));
  await waitFor(() => expect(iconButton).toHaveFocus());
  fireEvent.click(iconButton);
  expect(iconDialog().getByRole("searchbox")).toHaveValue("");
  expect(iconDialog().getByRole("button", { name: "Christmas tree" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() => expect(iconButton).toHaveFocus());
  expect(savedSettings().todoLists["home|todo.shopping"].display).toBeUndefined();
  await choose("Tasks for Morgan", "family");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  panel("Everyone");
  expect(select("Tasks for Everyone")).toHaveTextContent("family");
  panel("Morgan");
  expect(select("Tasks for Morgan")).toHaveTextContent("personal");
  await choose("Tasks for Morgan", "family");
  await confirmAction("Change list");
  panel("Everyone");
  expect(select("Tasks for Everyone")).toHaveTextContent("Add list");
  expect(savedSettings().todoLists[`home|todo.personal`]).toBeUndefined();
  await choose("Tasks for Morgan", "");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  panel("Morgan");
  expect(select("Tasks for Morgan")).toHaveTextContent("family");
  await choose("Tasks for Morgan", "");
  act(() => conn.emit("disconnected"));
  expect(screen.getByRole("button", { name: "Unlink list" })).toBeDisabled();
  act(() => conn.emit("ready"));
  act(() => conn.entityCallback?.({ ...household }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Unlink list" })).toBeEnabled());
  await confirmAction("Unlink list");
  expect(savedSettings().todoLists[`home|todo.family`]).toBeUndefined();
  await choose("Tasks for Everyone", "family");
  view.unmount();
  conn = new FakeConnection();
  vi.mocked(ha.createConnection).mockResolvedValue(conn as unknown as Connection);
  const restored = render(<App />);
  await waitFor(() => expect(select("Tasks for Everyone")).toBeEnabled());
  panel("Morgan");
  expect(select("Daily tasks for Morgan")).toHaveTextContent("routine");
  panel("Shopping lists");
  expect(select("shopping")).toHaveTextContent("shopping");
  panel("Shopping lists");
  expect(select("weekend")).toHaveTextContent("weekend");
  act(() => conn.emit("disconnected"));
  panel("Everyone");
  expect(select("Tasks for Everyone")).toBeDisabled();
  restored.unmount();
  conn = new FakeConnection();
  vi.mocked(ha.createConnection).mockResolvedValue(conn as unknown as Connection);
  render(<App />);
  await waitFor(() => expect(select("Tasks for Everyone")).toHaveTextContent("family"));
  panel("Shopping lists");
  expect(select("shopping")).toHaveTextContent("shopping");
  panel("Shopping lists");
  expect(select("weekend")).toHaveTextContent("weekend");
  await choose("weekend", "");
  await confirmAction("Unlink list");
  expect(savedSettings().todoLists["home|todo.weekend"]).toBeUndefined();
  expect(savedSettings().todoLists["home|todo.shopping"]).toBeDefined();
  expect(ha.callService).not.toHaveBeenCalled();
});

it("uses saved people order for connected lists and retains missing people across screens", async () => {
  const instance = "http://ha.local:8123";
  const personId = (name: string) => `home|person.${name}`;
  const household = { ...states,
    "person.morgan": state("person.morgan", "home", { friendly_name: "Morgan" }),
    "person.riley": state("person.riley", "home", { friendly_name: "Riley" }),
  };
  vi.mocked(ha.subscribeEntities).mockImplementation((connection, callback) => {
    (connection as unknown as FakeConnection).entityCallback = callback;
    queueMicrotask(() => callback(household));
    return conn.unsubscribeEntities;
  });
  const todoLists = Object.fromEntries(["daily", "tasks"].flatMap(kind => ["morgan", "everyone", "riley"].map(name => [
    `home|todo.${name}_${kind}`, { kind, member: personId(name) },
  ])));
  seedSettings({ events: [], items: [], timetables: {}, todoLists });
  window.history.replaceState(null, "", "/settings/people?auth_callback=1&code=fixture&state=fixture");
  const view = render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Move Riley up" }));
  const order = () => JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!).memberOrder;
  expect(order()).toEqual([personId("everyone"), personId("riley"), personId("morgan")]);
  const listOrder = (kind: string) => screen.getAllByRole("group", { name: new RegExp(` ${kind}$`) }).map(group => group.getAttribute("aria-label"));
  await navigate("Today");
  await screen.findByRole("heading", { level: 1, name: "Today" });
  expect(screen.getAllByRole("rowheader").map(row => row.textContent)).toEqual(["EEveryone", "RRiley", "MMorgan"]);
  expect(listOrder("daily tasks")).toEqual(["Everyone daily tasks", "Riley daily tasks", "Morgan daily tasks"]);
  await navigate("Lists");
  fireEvent.click(await screen.findByRole("button", { name: /Daily rhythm/ }));
  expect(listOrder("daily tasks")).toEqual(["Everyone daily tasks", "Riley daily tasks", "Morgan daily tasks"]);
  fireEvent.click(screen.getByRole("button", { name: /Family tasks/ }));
  expect(listOrder("tasks")).toEqual(["Everyone tasks", "Riley tasks", "Morgan tasks"]);
  const filters = within(screen.getByRole("group", { name: "Filter by person" }));
  fireEvent.click(filters.getByRole("button", { name: "Riley" }));
  expect(filters.getByRole("button", { name: "Riley" })).toHaveAttribute("aria-pressed", "true");
  expect(listOrder("tasks")).toEqual(["Riley tasks"]);
  expect(new URLSearchParams(window.location.search).get("list")).toBe("home|todo.riley_tasks");
  fireEvent.click(filters.getByRole("button", { name: "All lists" }));
  act(() => conn.entityCallback?.({ ...states, "person.morgan": household["person.morgan"] }));
  expect(listOrder("tasks")).toEqual(["Everyone tasks", "Person unavailable tasks", "Morgan tasks"]);
  const newPerson = { "person.alex": state("person.alex", "home", { friendly_name: "Alex" }) };
  act(() => conn.entityCallback?.({ ...newPerson, ...household }));
  await navigate("Calendar");
  await screen.findByRole("heading", { level: 1, name: "Calendar" });
  expect(screen.getAllByRole("rowheader").map(row => row.textContent)).toEqual(["EEveryone", "RRiley", "MMorgan", "AAlex"]);
  expect(order()).toEqual([personId("everyone"), personId("riley"), personId("morgan")]);
  view.unmount();
  conn = new FakeConnection();
  vi.mocked(ha.createConnection).mockResolvedValue(conn as unknown as Connection);
  const restored = render(<App />);
  await screen.findByRole("rowheader", { name: "Riley" });
  expect(screen.getAllByRole("rowheader").map(row => row.textContent)).toEqual(["EEveryone", "RRiley", "MMorgan"]);
  restored.unmount();
  render(<App />);
  expect(serverConfig.settings.memberOrder).toEqual([personId("everyone"), personId("riley"), personId("morgan")]);
  expect(order()).toEqual([personId("everyone"), personId("riley"), personId("morgan")]);
  expect(JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!).todoLists).toEqual(todoLists);
  expect(ha.callService).not.toHaveBeenCalled();
});

it("hides connected people and their plans and lists without losing assignments", async () => {
  const { household } = setupWritableCalendars();
  const morgan = "home|person.morgan";
  const planner = { ...JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!),
    events: [],
    todoLists: { "home|todo.morgan": { kind: "daily", member: morgan }, "home|todo.shared": { kind: "daily", member: "home|person.everyone" } },
  };
  seedSettings(planner);
  vi.mocked(haFetch).mockImplementation(async input => ({ ok: true, json: async () => String(input).includes("calendar.morgan") ? [
    { uid: "remote", summary: "Morgan remote plan", start: "2026-10-07T13:00:00Z", end: "2026-10-07T14:00:00Z" },
  ] : [] }) as Response);
  window.history.replaceState(null, "", "/calendar?auth_callback=1&code=fixture&state=fixture");
  const view = render(<App />);
  expect(await screen.findByText("Morgan remote plan")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: "Open app settings" }));
  fireEvent.click(await screen.findByRole("button", { name: /^Household/ }));
  fireEvent.click(screen.getByRole("link", { name: "People" }));
  fireEvent.click(screen.getByRole("switch", { name: "Show Morgan in family planner" }));
  fireEvent.click(screen.getByRole("link", { name: "All settings" }));
  fireEvent.click(within(await screen.findByRole("navigation", { name: "Settings navigation" })).getByRole("link", { name: "Calendars" }));
  expect(screen.getByRole("button", { name: "Remove Morgan calendar from Morgan" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: "All settings" }));
  fireEvent.click(within(await screen.findByRole("navigation", { name: "Settings navigation" })).getByRole("link", { name: "To-do lists" }));
  fireEvent.click(screen.getByRole("link", { name: "Morgan" }));
  expect(screen.getByRole("button", { name: "Daily tasks for Morgan" })).toHaveTextContent("Entity unavailable · todo.morgan");
  await navigate("Today");
  expect(screen.getAllByRole("rowheader").map(row => row.textContent)).toEqual(["EEveryone"]);
  expect(screen.queryByText("Morgan remote plan")).not.toBeInTheDocument();
  expect(screen.queryByText("Morgan local plan")).not.toBeInTheDocument();
  expect(screen.queryByRole("group", { name: "Morgan daily tasks" })).not.toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Everyone daily tasks" })).toBeInTheDocument();
  expect(screen.queryByText(/select calendars under each person/)).not.toBeInTheDocument();
  act(() => conn.entityCallback?.(states));
  expect(screen.queryByRole("rowheader", { name: "Person unavailable" })).not.toBeInTheDocument();
  act(() => conn.entityCallback?.(household));
  await navigate("Lists");
  fireEvent.click(screen.getByRole("button", { name: /Daily rhythm/ }));
  expect(screen.queryByRole("group", { name: "Morgan daily tasks" })).not.toBeInTheDocument();
  view.unmount();
  conn = new FakeConnection();
  vi.mocked(ha.createConnection).mockResolvedValue(conn as unknown as Connection);
  window.history.replaceState(null, "", "/settings/people");
  const restored = render(<App />);
  expect(await screen.findByRole("switch", { name: "Show Morgan in family planner" })).not.toBeChecked();
  expect(JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!)).toMatchObject({ ...planner, hiddenMembers: [morgan] });
  fireEvent.click(screen.getByRole("switch", { name: "Show Morgan in family planner" }));
  await navigate("Calendar");
  expect(await screen.findByText("Morgan remote plan")).toBeInTheDocument();
  expect(screen.queryByText("Morgan local plan")).not.toBeInTheDocument();
  await navigate("Lists");
  fireEvent.click(screen.getByRole("button", { name: /Daily rhythm/ }));
  expect(screen.getByRole("group", { name: "Morgan daily tasks" })).toBeInTheDocument();
  restored.unmount();
  render(<App />);
  expect(JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!).hiddenMembers).toEqual([]);
  expect(ha.callService).not.toHaveBeenCalled();
});

it("remembers timetable toggles across school, dashboard and reload without losing saved images", async () => {
  const instance = "http://ha.local:8123";
  const riley = `home|person.riley`;
  const household = { ...states,
    "person.morgan": state("person.morgan", "home", { friendly_name: "Morgan" }),
    "person.riley": state("person.riley", "home", { friendly_name: "Riley" }),
  };
  vi.mocked(ha.subscribeEntities).mockImplementation((connection, callback) => {
    (connection as unknown as FakeConnection).entityCallback = callback;
    queueMicrotask(() => callback(household));
    return conn.unsubscribeEntities;
  });
  const timetables = { [riley]: ["https://school.example/riley.png"] };
  const migratedTimetables = timetables;
  seedSettings({ events: [], items: [], timetables });
  window.history.replaceState(null, "", "/settings/people?auth_callback=1&code=fixture&state=fixture");
  const view = render(<App />);
  expect(await screen.findByRole("switch", { name: "Timetable for Riley" })).toBeChecked();
  expect(screen.getByRole("switch", { name: "Timetable for Morgan" })).not.toBeChecked();
  fireEvent.click(screen.getByRole("switch", { name: "Timetable for Riley" }));
  if (screen.queryByRole("alertdialog")) await confirmAction("Hide timetable");
  await navigate("School");
  expect(screen.getByText(/No timetables enabled/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Enable timetables" })).toHaveAttribute("href", "/settings/people");
  expect(screen.queryByRole("heading", { name: /’s school week/ })).not.toBeInTheDocument();
  await navigate("Today");
  expect(screen.queryByRole("button", { name: /Enlarge .* timetable/ })).not.toBeInTheDocument();
  expect(screen.getByRole("rowheader", { name: "Riley" })).toBeInTheDocument();
  view.unmount();
  conn = new FakeConnection();
  vi.mocked(ha.createConnection).mockResolvedValue(conn as unknown as Connection);
  window.history.replaceState(null, "", "/settings/people");
  const restored = render(<App />);
  expect(await screen.findByRole("switch", { name: "Timetable for Riley" })).not.toBeChecked();
  expect(JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!).timetables).toEqual(migratedTimetables);
  fireEvent.click(screen.getByRole("switch", { name: "Timetable for Riley" }));
  if (screen.queryByRole("alertdialog")) await confirmAction("Hide timetable");
  fireEvent.click(screen.getByRole("switch", { name: "Timetable for Morgan" }));
  fireEvent.click(screen.getByRole("button", { name: "Move Riley up" }));
  await navigate("School");
  expect(screen.getAllByRole("heading", { level: 2 }).map(heading => heading.textContent)).toEqual(["Riley’s school week", "Morgan’s school week"]);
  expect(screen.getByRole("img", { name: "Riley’s school timetable" })).toHaveAttribute("src", timetables[riley][0]);
  expect(screen.getByText("No timetable yet.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Add timetable images" })).not.toBeInTheDocument();
  await navigate("Today");
  expect(screen.getAllByRole("button", { name: /Enlarge .* timetable/ }).map(button => button.getAttribute("aria-label"))).toEqual(["Enlarge Riley’s timetable"]);
  expect(screen.getByRole("link", { name: "Add a timetable" })).toHaveAttribute("href", "/settings/timetables");
  await waitFor(() => expect(screen.getByRole("status", { name: "Settings storage" })).toHaveTextContent("Shared settings saved."));
  restored.unmount();
  render(<App />);
  await waitFor(() => expect(serverConfig.settings.timetableEnabled).toEqual({ [riley]: true, "home|person.morgan": true }));
  expect(JSON.parse(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })!).timetables).toEqual(migratedTimetables);
  expect(ha.callService).not.toHaveBeenCalled();
});

it("reads and edits assigned HA lists in the dashboard and Lists without storing remote items", async () => {
  const instance = "http://ha.local:8123";
  const household = { ...states, "person.morgan": state("person.morgan", "home", { friendly_name: "Morgan" }),
    ...Object.fromEntries(["family", "personal", "daily", "shopping"].map(id => [`todo.${id}`, state(`todo.${id}`, "1", { friendly_name: id, supported_features: 7 })])),
  };
  const lists = {
    "todo.family": [{ uid: "shared", summary: "Book holiday", status: "needs_action" }],
    "todo.personal": [{ uid: "personal", summary: "Book dentist", status: "needs_action" }],
    "todo.daily": [{ uid: "daily", summary: "Pack bag", status: "completed" }],
    "todo.shopping": [{ uid: "milk", summary: "Milk", status: "needs_action" }],
  };
  const originalRead = conn.sendMessagePromise.getMockImplementation()!;
  conn.sendMessagePromise.mockImplementation(async message => message.type === "todo/item/list" ? { items: lists[message.entity_id].map(item => ({ ...item })) } : originalRead(message));
  vi.mocked(ha.subscribeEntities).mockImplementation((connection, callback) => {
    (connection as unknown as FakeConnection).entityCallback = callback;
    queueMicrotask(() => callback(household));
    return conn.unsubscribeEntities;
  });
  vi.mocked(ha.getServices).mockResolvedValue({ ...services, todo: { add_item: { fields: {} }, update_item: { fields: {} }, remove_item: { fields: {} } } });
  vi.mocked(ha.callService).mockImplementation(async (_connection, domain, service, data, target) => {
    expect(domain).toBe("todo");
    const id = target.entity_id as string;
    const value = data as { item: string; status?: string; rename?: string };
    if (service === "add_item") lists[id].push({ uid: "new-item", summary: value.item, status: "needs_action" });
    if (service === "update_item") lists[id] = lists[id].map(item => item.uid === value.item ? { ...item, status: value.status ?? item.status, summary: value.rename ?? item.summary } : item);
    if (service === "remove_item") lists[id] = lists[id].filter(item => item.uid !== value.item);
    return {};
  });
  seedSettings({ events: [], items: [], timetables: {}, todoLists: {
    [`home|todo.family`]: { kind: "tasks", member: "home|person.everyone" },
    [`home|todo.personal`]: { kind: "tasks", member: `home|person.morgan` },
    [`home|todo.daily`]: { kind: "daily", member: `home|person.morgan` },
    [`home|todo.shopping`]: { kind: "shopping", member: "everyone" },
  } });
  window.history.replaceState(null, "", "/?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  const daily = within(await screen.findByRole("group", { name: "Morgan daily tasks" }));
  fireEvent.click(await daily.findByText("Completed (1)"));
  expect(daily.getByRole("checkbox", { name: "Pack bag" })).toBeChecked();
  expect(await screen.findByRole("checkbox", { name: "Milk" })).not.toBeChecked();
  expect(ha.callService).not.toHaveBeenCalled(); // Viewing a daily list never resets HA completion.
  fireEvent.click(daily.getByRole("button", { name: "Edit Pack bag" }));
  expect(within(screen.getByRole("dialog")).getByRole("textbox", { name: "Task" })).toHaveValue("Pack bag");
  expect(ha.callService).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(ha.callService).not.toHaveBeenCalled();
  fireEvent.click(daily.getByRole("button", { name: "Edit Pack bag" }));
  fireEvent.change(within(screen.getByRole("dialog")).getByRole("textbox", { name: "Task" }), { target: { value: "Pack lunch" } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(daily.getByRole("checkbox", { name: "Pack lunch" })).toBeVisible();
  expect(daily.getByRole("checkbox", { name: "Pack lunch" })).toBeChecked();
  expect(ha.callService).toHaveBeenLastCalledWith(conn, "todo", "update_item", { item: "daily", rename: "Pack lunch" }, { entity_id: "todo.daily" });
  const milk = screen.getByRole("checkbox", { name: "Milk" });
  const rejectedCompletion = deferred<unknown>();
  vi.mocked(ha.callService).mockReturnValueOnce(rejectedCompletion.promise);
  fireEvent.click(milk);
  expect(milk).toBeDisabled();
  expect(milk).toHaveAttribute("aria-busy", "true");
  expect(milk.parentElement.querySelector(".lucide-loader-circle")).toBeInTheDocument();
  expect(milk).not.toBeChecked();
  expect(milk.closest(".check-row")).not.toHaveClass("completing");
  await act(async () => rejectedCompletion.reject(new Error("Permission denied")));
  expect(milk).toBeEnabled();
  expect(milk).toHaveAttribute("aria-busy", "false");
  expect(milk.parentElement.querySelector(".lucide-loader-circle")).not.toBeInTheDocument();
  expect(milk).not.toBeChecked();
  expect(milk.closest(".check-row")).not.toHaveClass("completing");
  const refreshedItems = deferred<{ items: typeof lists["todo.shopping"] }>();
  const readItems = conn.sendMessagePromise.getMockImplementation()!;
  conn.sendMessagePromise.mockImplementationOnce(() => refreshedItems.promise);
  fireEvent.click(milk);
  await screen.findByText("Refreshing list…");
  expect(screen.queryByText("Loading to-do items…")).not.toBeInTheDocument();
  expect(milk).toBeInTheDocument();
  expect(milk).toBeDisabled();
  expect(milk).toHaveAttribute("aria-busy", "true");
  expect(milk.parentElement.querySelector(".lucide-loader-circle")).toBeInTheDocument();
  expect(milk).not.toBeChecked();
  await act(async () => refreshedItems.resolve({ items: lists["todo.shopping"].map(item => ({ ...item })) }));
  conn.sendMessagePromise.mockImplementation(readItems);
  expect(milk).toBeChecked();
  expect(milk.closest(".check-row")).toHaveClass("completing");
  expect(milk).toHaveAttribute("aria-busy", "false");
  expect(milk.parentElement.querySelector(".lucide-loader-circle")).not.toBeInTheDocument();
  await waitFor(() => expect(milk).not.toBeInTheDocument());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  const shopping = within(screen.getByRole("group", { name: "shopping" }));
  await shopping.findByText("Completed (1)");
  expect(shopping.getByText("Completed (1)").closest("details")).not.toHaveAttribute("open");
  fireEvent.click(shopping.getByText("Completed (1)"));
  expect(shopping.getByRole("checkbox", { name: "Milk" })).toBeVisible();
  expect(shopping.getByRole("checkbox", { name: "Milk" })).toBeChecked();
  expect(ha.callService).toHaveBeenCalledWith(conn, "todo", "update_item", { item: "milk", status: "completed" }, { entity_id: "todo.shopping" });
  fireEvent.click(shopping.getByRole("button", { name: "Add item" }));
  const shoppingInput = shopping.getByRole("textbox", { name: "New item in shopping" });
  expect(shoppingInput).toHaveFocus();
  expect(shopping.getByRole("button", { name: "Cancel" })).toHaveAttribute("aria-controls", shoppingInput.closest("form")!.id);
  expect(shopping.getByRole("button", { name: "Save item to shopping" })).toBeDisabled();
  fireEvent.change(shoppingInput, { target: { value: "Keep this item" } });
  fireEvent.click(shopping.getByRole("button", { name: "Cancel" }));
  expect(shopping.queryByRole("textbox")).not.toBeInTheDocument();
  fireEvent.click(shopping.getByRole("button", { name: "Add item" }));
  expect(shopping.getByRole("textbox", { name: "New item in shopping" })).toHaveValue("Keep this item");
  const reopenedShoppingInput = shopping.getByRole("textbox", { name: "New item in shopping" });
  fireEvent.change(reopenedShoppingInput, { target: { value: "mi" } });
  const suggestion = within(shopping.getByRole("group", { name: "Existing items" })).getByRole("button", { name: "Milk" });
  fireEvent.click(suggestion);
  expect(suggestion).toHaveAttribute("aria-busy", "true");
  expect(suggestion).toBeDisabled();
  await waitFor(() => expect(shopping.getByRole("checkbox", { name: "Milk" })).not.toBeChecked());
  expect(shopping.queryByRole("textbox")).not.toBeInTheDocument();
  expect(ha.callService).toHaveBeenLastCalledWith(conn, "todo", "update_item", { item: "milk", status: "needs_action" }, { entity_id: "todo.shopping" });
  const calls = vi.mocked(ha.callService).mock.calls.length;
  fireEvent.click(shopping.getByRole("button", { name: "Add item" }));
  fireEvent.change(shopping.getByRole("textbox", { name: "New item in shopping" }), { target: { value: "MILK" } });
  fireEvent.click(shopping.getByRole("button", { name: "Save item to shopping" }));
  expect(ha.callService).toHaveBeenCalledTimes(calls);
  expect(lists["todo.shopping"]).toHaveLength(1);
  fireEvent.click(within(screen.getByRole("navigation", { name: "Main navigation" })).getByRole("link", { name: "Lists" }));
  fireEvent.click(await screen.findByRole("button", { name: /Family tasks/ }));
  expect(await screen.findByRole("checkbox", { name: "Book holiday" })).toBeInTheDocument();
  expect(await screen.findByRole("checkbox", { name: "Book dentist" })).toBeInTheDocument();
  expect(screen.getAllByRole("group").filter(group => /^(Everyone|Morgan) tasks$/.test(group.getAttribute("aria-label") ?? "")).map(group => group.getAttribute("aria-label"))).toEqual(["Everyone tasks", "Morgan tasks"]);
  const shared = within(screen.getByRole("group", { name: "Everyone tasks" }));
  fireEvent.click(shared.getByRole("button", { name: "Edit Book holiday" }));
  fireEvent.change(within(screen.getByRole("dialog")).getByRole("textbox", { name: "Task" }), { target: { value: "Plan holiday" } });
  const saving = deferred<unknown>();
  vi.mocked(ha.callService).mockReturnValueOnce(saving.promise);
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await act(async () => saving.reject(new Error("Permission denied")));
  expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent("Home Assistant rejected");
  expect(within(screen.getByRole("dialog")).getByRole("textbox", { name: "Task" })).toHaveValue("Plan holiday");
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(await shared.findByRole("checkbox", { name: "Plan holiday" })).not.toBeChecked();
  expect(ha.callService).toHaveBeenLastCalledWith(conn, "todo", "update_item", { item: "shared", rename: "Plan holiday" }, { entity_id: "todo.family" });
  fireEvent.click(shared.getByRole("button", { name: "Add task" }));
  fireEvent.change(shared.getByRole("textbox", { name: "New item in family" }), { target: { value: "Fix bike" } });
  const failedAdd = deferred<unknown>();
  vi.mocked(ha.callService).mockReturnValueOnce(failedAdd.promise);
  fireEvent.click(shared.getByRole("button", { name: "Save item to family" }));
  expect(shared.getByRole("button", { name: "Cancel" })).toBeDisabled();
  expect(shared.getByRole("button", { name: "Save item to family" })).toBeDisabled();
  await act(async () => failedAdd.reject(new Error("Permission denied")));
  expect(shared.getByRole("textbox", { name: "New item in family" })).toHaveValue("Fix bike");
  expect(shared.getByRole("alert")).toHaveTextContent("Home Assistant rejected");
  fireEvent.click(shared.getByRole("button", { name: "Save item to family" }));
  expect(await shared.findByRole("checkbox", { name: "Fix bike" })).toBeInTheDocument();
  expect(ha.callService).toHaveBeenLastCalledWith(conn, "todo", "add_item", { item: "Fix bike" }, { entity_id: "todo.family" });
  fireEvent.keyDown(shared.getByRole("button", { name: "Actions for Fix bike" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Remove Fix bike" }));
  expect(lists["todo.family"].some(item => item.summary === "Fix bike")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(lists["todo.family"].some(item => item.summary === "Fix bike")).toBe(true);
  const bike = shared.getByRole("checkbox", { name: "Fix bike" });
  expect(bike.closest(".check-row-shell")).not.toHaveAttribute("aria-hidden");
  fireEvent.keyDown(shared.getByRole("button", { name: "Actions for Fix bike" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Remove Fix bike" }));
  const deletion = deferred<unknown>();
  vi.mocked(ha.callService).mockReturnValueOnce(deletion.promise);
  fireEvent.click(screen.getByRole("button", { name: "Remove item" }));
  expect(screen.getByRole("button", { name: "Removing…" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  expect(bike.closest(".check-row-shell")).not.toHaveAttribute("aria-hidden");
  await act(async () => deletion.reject(new Error("Permission denied")));
  expect(within(screen.getByRole("alertdialog")).getByRole("alert")).toHaveTextContent("Home Assistant rejected");
  expect(lists["todo.family"].some(item => item.summary === "Fix bike")).toBe(true);
  expect(bike.closest(".check-row-shell")).not.toHaveAttribute("aria-hidden");
  act(() => conn.emit("disconnected"));
  expect(screen.getByRole("button", { name: "Remove item" })).toBeDisabled();
  act(() => conn.emit("ready"));
  act(() => conn.entityCallback?.({ ...household }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Remove item" })).toBeEnabled());
  const confirmedBike = shared.getByLabelText("Fix bike", { selector: "input" });
  const deletedItems = deferred<{ items: typeof lists["todo.family"] }>();
  conn.sendMessagePromise.mockImplementation(message => message.type === "todo/item/list" && message.entity_id === "todo.family" ? deletedItems.promise : readItems(message));
  await confirmAction("Remove item");
  expect(confirmedBike).toBeInTheDocument();
  expect(confirmedBike.closest(".check-row-shell")).not.toHaveAttribute("aria-hidden");
  await act(async () => deletedItems.resolve({ items: lists["todo.family"].map(item => ({ ...item })) }));
  conn.sendMessagePromise.mockImplementation(readItems);
  expect(confirmedBike).toBeInTheDocument();
  expect(confirmedBike.closest(".check-row-shell")).toHaveAttribute("aria-hidden", "true");
  expect(confirmedBike).not.toBeChecked();
  expect(confirmedBike.closest(".check-row")).not.toHaveClass("completing");
  await waitFor(() => expect(confirmedBike).not.toBeInTheDocument());
  expect(ha.callService).toHaveBeenLastCalledWith(conn, "todo", "remove_item", { item: "new-item" }, { entity_id: "todo.family" });
  vi.mocked(ha.callService).mockRejectedValueOnce(new Error("Permission denied"));
  fireEvent.click(shared.getByRole("checkbox", { name: "Plan holiday" }));
  expect(await shared.findByRole("alert")).toHaveTextContent("Home Assistant rejected");
  expect(shared.getByRole("checkbox", { name: "Plan holiday" })).not.toBeChecked();
  expect(JSON.stringify({ ...serverConfig.settings, events: [], items: [] })).not.toMatch(/Book holiday|Plan holiday|Book dentist|Pack bag|Pack lunch|Milk|Fix bike/);
  act(() => conn.emit("disconnected"));
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.getByText("List items unavailable.")).toBeVisible();
  expect(screen.queryByText(/Set the table|Oat milk/)).not.toBeInTheDocument();
});

it("keeps optional and nullable due dates and descriptions from Home Assistant", async () => {
  const client = await connectedClient();
  act(() => conn.entityCallback?.({ ...states, "todo.list": state("todo.list", "3", { supported_features: 127 }) }));
  const items = [
    { uid: "plain", summary: "Example task", status: "needs_action" },
    { uid: "dated", summary: "Example dated task", status: "needs_action", due: "2026-10-29", description: "Example notes" },
    { uid: "timed", summary: "Example timed task", status: "completed", due: "2026-10-29T09:00:00+01:00", description: null },
    { uid: "empty", summary: "Example without details", status: null, due: null, description: null },
  ];
  conn.sendMessagePromise.mockResolvedValueOnce({ items });
  await expect(client.todoItems("todo.list")).resolves.toEqual(items);
  conn.sendMessagePromise.mockResolvedValueOnce({ items: [{ ...items[0], due: 123 }] });
  await expect(client.todoItems("todo.list")).rejects.toThrow("could not be read");
});

it("rejects malformed or stale to-do reads and blocks unsupported and offline writes", async () => {
  const client = await connectedClient();
  const household = { ...states, "todo.list": state("todo.list", "1", { supported_features: 4 }) };
  act(() => conn.entityCallback?.(household));
  conn.sendMessagePromise.mockResolvedValueOnce({ items: [{ uid: "one", summary: "Test", status: "invalid-private-response" }] });
  await expect(client.todoItems("todo.list")).rejects.toThrow("could not be read");
  await expect(client.todoItems("light.living")).rejects.toThrow("could not be read");
  await expect(client.command("todo.list", "add_item", { item: "No support" })).rejects.toThrow("not supported");
  expect(ha.callService).not.toHaveBeenCalled();
  const pending = deferred<unknown>();
  conn.sendMessagePromise.mockReturnValueOnce(pending.promise);
  const read = client.todoItems("todo.list");
  conn.emit("disconnected");
  pending.resolve({ items: [{ uid: "one", summary: "Old session", status: "needs_action" }] });
  await expect(read).rejects.toThrow("could not be read");
  await expect(client.command("todo.list", "update_item", { item: "one", status: "completed" })).rejects.toThrow("fresh");
  expect(ha.callService).not.toHaveBeenCalled();
});

it("shows unavailable and failed lists separately while keeping readable lists usable", async () => {
  const instance = "http://ha.local:8123";
  const household = { ...states, "person.morgan": state("person.morgan", "home", { friendly_name: "Morgan" }), "person.riley": state("person.riley", "home", { friendly_name: "Riley" }),
    "todo.readonly": state("todo.readonly", "1", { supported_features: 0 }),
    "todo.denied": state("todo.denied", "2", { supported_features: 7 }),
  };
  const originalRead = conn.sendMessagePromise.getMockImplementation()!;
  conn.sendMessagePromise.mockImplementation(async message => {
    if (message.type !== "todo/item/list") return originalRead(message);
    if (message.entity_id === "todo.denied") throw new Error("private server details");
    return { items: [{ uid: "one", summary: "Read only item", status: "needs_action" }] };
  });
  vi.mocked(ha.subscribeEntities).mockImplementation((_connection, callback) => {
    queueMicrotask(() => callback(household));
    return conn.unsubscribeEntities;
  });
  seedSettings({ events: [], items: [], timetables: {}, todoLists: {
    [`home|todo.readonly`]: { kind: "tasks", member: "home|person.everyone" },
    [`home|todo.denied`]: { kind: "tasks", member: `home|person.morgan` },
    [`home|todo.missing`]: { kind: "tasks", member: `home|person.riley` },
  } });
  window.history.replaceState(null, "", "/lists?tab=tasks&auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  expect(await screen.findByRole("checkbox", { name: "Read only item" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Edit Read only item" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Actions for Read only item" })).toBeDisabled();
  expect(screen.getByText("This list is read-only.")).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Add task" })).toHaveLength(3);
  screen.getAllByRole("button", { name: "Add task" }).forEach(button => expect(button).toBeDisabled());
  expect(await screen.findByRole("alert")).toHaveTextContent("To-do items could not be read");
  expect(screen.queryByText(/private server details/)).not.toBeInTheDocument();
  expect(screen.getByText(/This to-do list is unavailable/)).toBeInTheDocument();
  expect(conn.sendMessagePromise).not.toHaveBeenCalledWith({ type: "todo/item/list", entity_id: "todo.missing" });
  expect(ha.callService).not.toHaveBeenCalled();
});

it.each(["/settings/automations", "/devices", "/devices/automation.sunset", "/areas/unassigned", "/home"])("confirms automation disabling from %s", async path => {
  serverConfig.settings.smartHome.layout = [configuredCard("home|automation.sunset", "automation")];
  window.history.replaceState(null, "", `${path}?auth_callback=1&code=fixture&state=fixture`);
  render(<App />);
  await act(vi.dynamicImportSettled);
  if (path === "/devices") fireEvent.click(await screen.findByText(/^Other controls/));
  const toggle = await screen.findByRole((path === "/home" || path.startsWith("/areas/")) ? "button" : "switch", { name: "Toggle Sunset" });
  await waitFor(() => expect(toggle).toBeEnabled());
  fireEvent.click(toggle);
  expect(screen.getByRole("alertdialog")).toHaveTextContent("Disable Sunset?");
  expect(ha.callService).not.toHaveBeenCalled();
  if (path === "/home" || path.startsWith("/areas/")) expect(toggle).toHaveAttribute("aria-pressed", "true"); else expect(toggle).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  if (path === "/home" || path.startsWith("/areas/")) expect(toggle).toHaveAttribute("aria-pressed", "true"); else expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  act(() => conn.emit("disconnected"));
  expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
  act(() => conn.emit("ready"));
  act(() => conn.entityCallback?.({ ...states }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled());
  await confirmAction("Confirm");
  expect(ha.callService).toHaveBeenCalledExactlyOnceWith(conn, "automation", "turn_off", {}, { entity_id: "automation.sunset" });
});

it("asks before running an automation from Settings, closes once sent, shows progress and never replays a failed run", async () => {
  vi.mocked(ha.getServices).mockResolvedValue({ ...services, automation: { ...services.automation, trigger: { fields: {} } } });
  window.history.replaceState(null, "", "/settings/automations?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  await act(vi.dynamicImportSettled);
  const run = await screen.findByRole("button", { name: "Run actions" });
  await waitFor(() => expect(run).toBeEnabled());
  fireEvent.click(run);
  expect(screen.getByRole("alertdialog")).toHaveTextContent("Confirm action for Sunset");
  expect(screen.getByRole("alertdialog")).toHaveTextContent("This runs the configured actions in Home Assistant.");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(ha.callService).not.toHaveBeenCalled();
  const outcome = deferred<never>();
  vi.mocked(ha.callService).mockReturnValueOnce(outcome.promise);
  fireEvent.click(run);
  await confirmAction("Confirm");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  expect(ha.callService).toHaveBeenCalledExactlyOnceWith(conn, "automation", "trigger", {}, { entity_id: "automation.sunset" });
  const controller = run.closest(".command-controller") as HTMLElement;
  expect(controller).toHaveAttribute("aria-busy", "true");
  expect(within(controller).getByText("Command in progress")).toBeInTheDocument();
  await act(async () => outcome.reject(new Error("Permission denied")));
  expect(within(controller).getByRole("alert")).toHaveTextContent("Home Assistant rejected");
  act(() => conn.emit("disconnected"));
  act(() => conn.emit("ready"));
  act(() => conn.entityCallback?.({ ...states }));
  expect(ha.callService).toHaveBeenCalledOnce();
});

it.each(["/", "/moods", "/devices/scene.evening"])("confirms scene activation from %s", async path => {
  window.history.replaceState(null, "", `${path}?auth_callback=1&code=fixture&state=fixture`);
  render(<App />);
  await act(vi.dynamicImportSettled);
  const activate = await screen.findByRole("button", { name: "Activate Evening" });
  await waitFor(() => expect(activate).toBeEnabled());
  fireEvent.click(activate);
  expect(ha.callService).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(ha.callService).not.toHaveBeenCalled();
  fireEvent.click(activate);
  await confirmAction("Confirm");
  expect(ha.callService).toHaveBeenCalledExactlyOnceWith(conn, "scene", "turn_on", {}, { entity_id: "scene.evening" });
});

it("closes the script confirmation once sent and reports the run on the card", async () => {
  vi.mocked(ha.getServices).mockResolvedValue({ ...services, script: { turn_on: { fields: {} }, turn_off: { fields: {} } } });
  window.history.replaceState(null, "", "/devices/script.example?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  await act(vi.dynamicImportSettled);
  act(() => conn.entityCallback?.({ ...states, "script.example": state("script.example", "off", { friendly_name: "Example script" }) }));
  const run = await screen.findByRole("button", { name: "Run script" });
  await waitFor(() => expect(run).toBeEnabled());
  const outcome = deferred<never>();
  vi.mocked(ha.callService).mockReturnValueOnce(outcome.promise);
  fireEvent.click(run);
  expect(screen.getByRole("alertdialog")).toHaveTextContent("Confirm action for Example script");
  await confirmAction("Confirm");
  expect(ha.callService).toHaveBeenCalledExactlyOnceWith(conn, "script", "turn_on", {}, { entity_id: "script.example" });
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  expect(screen.getByText("Command in progress")).toBeInTheDocument();
  await act(async () => outcome.reject(new Error("Permission denied")));
  expect(screen.getByText(/Home Assistant rejected/)).toBeInTheDocument();
  expect(ha.callService).toHaveBeenCalledOnce();
});

it.each(["en", "nb"])("closes the scene confirmation once sent and shows an unconfirmed outcome on the card in %s", async language => {
  seedSettings({ language });
  window.history.replaceState(null, "", "/devices/scene.evening");
  vi.mocked(ha.callService).mockRejectedValueOnce({ code: "home_assistant_error", message: "Eva accepted the command but did not confirm it within 60 seconds" });
  render(<App />);
  const activate = await screen.findByRole("button", { name: language === "nb" ? "Aktiver Evening" : "Activate Evening" });
  await waitFor(() => expect(activate).toBeEnabled());
  fireEvent.click(activate);
  await confirmAction(language === "nb" ? "Bekreft" : "Confirm");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  expect(screen.getByText(/^Home Assistant has not confirmed|^Home Assistant har ikke bekreftet/)).toHaveTextContent(language === "nb"
    ? "Den kan fortsatt kjøre eller allerede være fullført. Kontroller status før du prøver igjen."
    : "It may still be running or already complete. Check its state before trying again.");
  expect(ha.callService).toHaveBeenCalledOnce();
});

it("confirms door and gate movement while keeping Stop immediate", async () => {
  window.history.replaceState(null, "", "/devices/cover.blind?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  await screen.findByRole("button", { name: "Close Blind" });
  act(() => conn.entityCallback?.({ ...states, "cover.blind": state("cover.blind", "open", { supported_features: 15, current_position: 50, device_class: "garage" }) }));
  fireEvent.click(screen.getByRole("button", { name: "Close Blind" }));
  expect(ha.callService).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.keyDown(screen.getByRole("slider", { name: "Blind open" }), { key: "ArrowLeft" });
  expect(ha.callService).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("slider", { name: "Blind open" })).toHaveAttribute("aria-valuenow", "50");
  fireEvent.keyDown(screen.getByRole("slider", { name: "Blind open" }), { key: "ArrowLeft" });
  await confirmAction("Confirm");
  expect(ha.callService).toHaveBeenCalledExactlyOnceWith(conn, "cover", "set_cover_position", { position: 49 }, { entity_id: "cover.blind" });
  fireEvent.click(screen.getByRole("button", { name: "Stop Blind" }));
  await waitFor(() => expect(ha.callService).toHaveBeenLastCalledWith(conn, "cover", "stop_cover", {}, { entity_id: "cover.blind" }));
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("keeps favorites intact when individual or bulk removal is canceled", async () => {
  window.history.replaceState(null, "", "/?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  await screen.findByRole("button", { name: "Toggle Living Room Light" });
  fireEvent.click(screen.getByRole("button", { name: "Customize home favorites" }));
  const checkbox = () => {
    if (!screen.queryByRole("dialog", { name: "Choose favorites: Light" })) {
      fireEvent.click(screen.getByRole("button", { name: "Choose favorites: Light" }));
      fireEvent.click(screen.getByRole("button", { name: /All entities/ }));
    }
    return screen.getByRole("checkbox", { name: "Living Room Light" });
  };
  fireEvent.click(checkbox());
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(checkbox()).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(checkbox()).toBeChecked();
  fireEvent.click(checkbox());
  await confirmAction("Remove favorites");
  expect(checkbox()).not.toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  fireEvent.click(screen.getByRole("button", { name: "Save favorites" }));
  expect(screen.queryByRole("button", { name: "Toggle Living Room Light" })).not.toBeInTheDocument();
});

it("lists devices once, searches their metadata and child readings, and keeps standalone controls secondary", async () => {
  window.history.replaceState(null, "", "/devices?auth_callback=1&code=fixture&state=fixture");
  render(<App />);
  const card = await screen.findByRole("link", { name: "Multi sensor details" });
  expect(screen.getAllByRole("link", { name: "Multi sensor details" })).toHaveLength(1);
  expect(card).toHaveTextContent("Hall");
  expect(card).toHaveTextContent("Some readings unavailable");
  expect(card.querySelector(".device-symbol svg")).toHaveClass("lucide-lightbulb");
  expect(screen.queryByRole("switch", { name: "Toggle Living Room Light" })).not.toBeInTheDocument();
  const other = screen.getByText(/^Other controls/).closest("details")!;
  expect(other).not.toHaveAttribute("open");
  const search = screen.getByRole("textbox", { name: "Search devices" });
  for (const query of [" MULTI ", "Hall", "Reported manufacturer", "Living Room Light", "sensor.power", "Living Room"]) {
    fireEvent.change(search, { target: { value: query } });
    expect(screen.getByRole("link", { name: "Multi sensor details" })).toBeInTheDocument();
  }
  fireEvent.change(search, { target: { value: "charger" } });
  expect(screen.queryByRole("link", { name: "Multi sensor details" })).not.toBeInTheDocument();
  expect(screen.queryByText("No devices match your search.")).not.toBeInTheDocument();
  expect(screen.getByText(/^Other controls/).closest("details")).toHaveAttribute("open");
  fireEvent.click(screen.getByRole("link", { name: "Charger power details" }));
  expect(await screen.findByRole("heading", { level: 1, name: "Charger power" })).toBeInTheDocument();
  expect(window.location.pathname).toBe("/entities/switch.charger");
  expect(screen.getByRole("link", { name: "Devices" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("switch", { name: "Toggle Charger power" })).toBeEnabled();
  fireEvent.click(screen.getByRole("link", { name: "Back to devices" }));
  expect(screen.getByRole("textbox", { name: "Search devices" })).toHaveValue("charger");
  fireEvent.change(screen.getByRole("textbox", { name: "Search devices" }), { target: { value: "" } });
  fireEvent.click(screen.getByRole("link", { name: "Multi sensor details" }));
  expect(window.location.pathname).toBe("/devices/physical-1");
  expect(await screen.findByRole("heading", { level: 1, name: "Multi sensor" })).toBeInTheDocument();
  expect(document.querySelector(".device-page .device-symbol svg")).toHaveClass("lucide-lightbulb");
  expect(screen.getByRole("link", { name: "Hall" })).toHaveAttribute("href", "/areas/hall");
  expect(screen.getAllByRole("article")).toHaveLength(2);
  const light = screen.getByRole("article", { name: "Living Room Light" });
  expect(light).toHaveTextContent("Living Room");
  expect(within(light).getByText("Entity ID")).not.toBeVisible();
  fireEvent.click(within(light).getByText("Technical details"));
  expect(within(light).getByText("Entity ID")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Toggle Living Room Light" }));
  await waitFor(() => expect(ha.callService).toHaveBeenCalledExactlyOnceWith(conn, "light", "turn_off", {}, { entity_id: "light.living" }));
});

it.each(["/devices/light.living", "/entities/light.living", "/devices/physical-1#light.living"])("opens the parent device and focuses its control from %s after loading", async path => {
  window.history.replaceState(null, "", path);
  const metadata = deferred<typeof registries.devices>();
  conn.sendMessagePromise.mockImplementation(async ({ type }) => type === "config/device_registry/list" ? metadata.promise : ({ "config/area_registry/list": registries.areas, "config/entity_registry/list": registries.entities })[type]);
  render(<App />);
  await waitFor(() => expect(conn.entityCallback).toBeDefined());
  await act(async () => metadata.resolve(registries.devices));
  expect(await screen.findByRole("heading", { level: 1, name: "Multi sensor" })).toBeInTheDocument();
  expect(window.location.pathname).toBe("/devices/physical-1");
  expect(window.location.hash).toBe("#light.living");
  expect(screen.getByRole("article", { name: "Living Room Light" })).toHaveFocus();
  act(() => conn.emit("disconnected"));
  expect(screen.getByRole("button", { name: "Toggle Living Room Light" })).toBeDisabled();
  expect(screen.getByText("Home Assistant offline")).toBeInTheDocument();
});

it("retains empty devices, custom names, models and unassigned rooms", async () => {
  window.history.replaceState(null, "", "/devices?auth_callback=1&code=fixture&state=fixture");
  conn.sendMessagePromise.mockImplementation(async ({ type }) => ({
    "config/area_registry/list": registries.areas,
    "config/device_registry/list": [...registries.devices, { id: "empty", name: "Original", name_by_user: "Bedroom thermostat", model: "T100", sw_version: "1.0" }],
    "config/entity_registry/list": registries.entities,
  })[type]);
  render(<App />);
  const card = await screen.findByRole("link", { name: "Bedroom thermostat details" });
  expect(card).toHaveTextContent("Unassigned");
  expect(card).toHaveTextContent("No controls or readings");
  expect(card.querySelector(".device-symbol svg")).toHaveClass("lucide-cpu");
  fireEvent.change(screen.getByRole("textbox", { name: "Search devices" }), { target: { value: "T100" } });
  expect(screen.queryByRole("link", { name: "Multi sensor details" })).not.toBeInTheDocument();
  fireEvent.click(card);
  expect(await screen.findByRole("heading", { level: 1, name: "Bedroom thermostat" })).toBeInTheDocument();
  expect(screen.getByText(/This device has no visible controls/)).toBeInTheDocument();
  expect(screen.queryByRole("article")).not.toBeInTheDocument();
  expect(screen.queryByText("1.0")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Device settings" }));
  expect(screen.getByText("1.0")).toBeVisible();
});

it.each(["config/device_registry/list", "config/entity_registry/list"])("keeps controls accessible when %s cannot be loaded", async failed => {
  window.history.replaceState(null, "", "/devices?auth_callback=1&code=fixture&state=fixture");
  conn.sendMessagePromise.mockImplementation(async ({ type }) => {
    if (type === failed) throw new Error("Unavailable");
    return ({ "config/area_registry/list": registries.areas, "config/device_registry/list": registries.devices, "config/entity_registry/list": registries.entities })[type];
  });
  render(<App />);
  expect(await screen.findByText(/Device information may be incomplete/)).toBeInTheDocument();
  fireEvent.click(screen.getByText(/^Other controls/));
  const control = screen.getByRole("switch", { name: "Toggle Living Room Light" });
  expect(control).toBeEnabled();
  fireEvent.click(screen.getByRole("link", { name: "Living Room Light details" }));
  expect(window.location.pathname).toBe("/entities/light.living");
  expect(await screen.findByRole("switch", { name: "Toggle Living Room Light" })).toBeEnabled();
});

it("opens legacy links with readable states when services cannot load", async () => {
  window.history.replaceState(null, "", "/devices/light.living?auth_callback=1&code=fixture&state=fixture");
  vi.mocked(ha.getServices).mockRejectedValueOnce(new Error("Unavailable"));
  render(<App />);
  expect(await screen.findByRole("heading", { level: 1, name: "Multi sensor" })).toBeInTheDocument();
  expect(window.location.pathname).toBe("/devices/physical-1");
  expect(screen.getByRole("article", { name: "Living Room Light" })).toHaveTextContent("Offline");
  expect(ha.callService).not.toHaveBeenCalled();
});

it("switches room and type grouping while retaining search through detail navigation and reloads", async () => {
  window.history.replaceState(null, "", "/devices?auth_callback=1&code=fixture&state=fixture");
  conn.sendMessagePromise.mockImplementation(async ({ type }) => ({
    "config/area_registry/list": registries.areas,
    "config/device_registry/list": [...registries.devices, { id: "other-device", name: "Bedroom sensor" }],
    "config/entity_registry/list": registries.entities,
  })[type]);
  const view = render(<App />);
  const hall = await screen.findByRole("region", { name: "Hall" });
  expect(within(hall).getByText("1 device")).toBeInTheDocument();
  expect(within(hall).getByRole("link", { name: "Multi sensor details" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Device settings" }));
  expect(screen.getByRole("button", { name: "Room" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("region", { name: "Unassigned" })).toHaveTextContent("Bedroom sensor");
  fireEvent.click(screen.getByRole("button", { name: "Device type" }));
  expect(screen.getByRole("region", { name: "Lights" })).toHaveTextContent("Multi sensor");
  expect(screen.getByRole("region", { name: "Other" })).toHaveTextContent("Bedroom sensor");
  fireEvent.click(within(screen.getByRole("dialog", { name: "Device settings" })).getByRole("button", { name: "Close" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Search devices" }), { target: { value: "lights" } });
  expect(screen.queryByRole("region", { name: "Other" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: "Multi sensor details" }));
  expect(await screen.findByRole("heading", { level: 1, name: "Multi sensor" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back to devices" })).toHaveAttribute("href", "/devices?group=type&q=lights");
  fireEvent.click(screen.getByRole("link", { name: "Back to devices" }));
  fireEvent.click(screen.getByRole("button", { name: "Device settings" }));
  expect(screen.getByRole("button", { name: "Device type" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("textbox", { name: "Search devices" })).toHaveValue("lights");
  view.unmount();
  conn.connected = true;
  render(<App />);
  expect(await screen.findByRole("link", { name: "Multi sensor details" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Device settings" }));
  expect(screen.getByRole("button", { name: "Device type" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("textbox", { name: "Search devices" })).toHaveValue("lights");
  fireEvent.click(screen.getByRole("button", { name: "None" }));
  expect(screen.getByRole("region", { name: "All devices" })).toHaveTextContent("Multi sensor");
  fireEvent.change(screen.getByRole("textbox", { name: "Search devices" }), { target: { value: "" } });
  expect(within(screen.getByRole("region", { name: "All devices" })).getByText("2 devices")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "Search devices" }), { target: { value: "does not exist" } });
  expect(screen.getByText("No devices match your search.")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "All devices" })).not.toBeInTheDocument();
  expect(ha.callService).not.toHaveBeenCalled();
});

it("falls back to room grouping for an invalid bookmarked view", async () => {
  window.history.replaceState(null, "", "/devices?group=invalid&q=multi");
  render(<App />);
  expect(await screen.findByRole("region", { name: "Hall" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Device settings" }));
  expect(screen.getByRole("button", { name: "Room" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("textbox", { name: "Search devices" })).toHaveValue("multi");
});


it("closes camera playback immediately when HA disconnects and rejects offline or invalid camera requests", async () => {
  const client = await connectedClient();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("probably");
  const url = "/api/hls/0123456789abcdef/master_playlist.m3u8";
  conn.sendMessagePromise.mockImplementation(async ({ type }) => type === "camera/capabilities" ? { frontend_stream_types: ["hls"] } : { url });
  const video = document.createElement("video"), controller = new AbortController(), failed = vi.fn();
  client.watchCameraStream("camera.example", video, controller.signal, failed);
  await waitFor(() => expect(video).toHaveAttribute("src", url));
  conn.emit("disconnected");
  expect(video).not.toHaveAttribute("src"); expect(failed).not.toHaveBeenCalled();
  conn.sendMessagePromise.mockClear();
  client.watchCameraStream("camera.example", video, controller.signal, failed);
  expect(failed).toHaveBeenCalledOnce(); expect(conn.sendMessagePromise).not.toHaveBeenCalled();
  conn.close.mockImplementation(() => {}); conn.connected = true;
  await client.connect(); await waitFor(() => expect(client.getSnapshot().status).toBe("connected"));
  conn.sendMessagePromise.mockClear();
  client.watchCameraStream("light.example", video, controller.signal, failed);
  expect(failed).toHaveBeenCalledTimes(2); expect(conn.sendMessagePromise).not.toHaveBeenCalled();
  controller.abort();
});

it("validates forecast messages and unsubscribes even when a subscription resolves after abort", async () => {
  const client = await connectedClient();
  let receive: (message: unknown) => void;
  const subscribed = deferred<() => Promise<void>>(), unsubscribe = vi.fn(async () => {});
  conn.subscribeMessage.mockImplementation((callback) => { receive = callback; return subscribed.promise; });
  const controller = new AbortController(), listener = vi.fn();
  client.watchForecast("weather.example", "daily", controller.signal, listener);
  receive({ forecast: [{ datetime: "2030-01-01T00:00:00Z", temperature: 12 }] });
  expect(listener).toHaveBeenLastCalledWith([{ datetime: "2030-01-01T00:00:00Z", temperature: 12 }]);
  receive({ forecast: [{ datetime: "invalid", temperature: "bad" }] });
  expect(listener).toHaveBeenLastCalledWith(null);
  controller.abort();
  subscribed.resolve(unsubscribe);
  await waitFor(() => expect(unsubscribe).toHaveBeenCalledOnce());
  listener.mockClear();
  receive({ forecast: [] });
  expect(listener).not.toHaveBeenCalled();
});

it("requests only one sensor's history, validates data and rejects responses after disconnect", async () => {
  const client = await connectedClient();
  conn.sendMessagePromise.mockResolvedValueOnce({ "sensor.example": [{ s: "12", lu: 1893456000 }] });
  const controller = new AbortController();
  expect(await client.entityHistory("sensor.example", 1, controller.signal)).toEqual([{ s: "12", lu: 1893456000 }]);
  expect(conn.sendMessagePromise).toHaveBeenLastCalledWith(expect.objectContaining({ type: "history/history_during_period", entity_ids: ["sensor.example"], minimal_response: true, no_attributes: true }));
  await expect(client.entityHistory("camera.example", 1, controller.signal)).rejects.toThrow();
  conn.sendMessagePromise.mockResolvedValueOnce({ "sensor.example": [{ s: "12", lu: "invalid" }] });
  await expect(client.entityHistory("sensor.example", 1, controller.signal)).rejects.toThrow();
  const result = deferred<unknown>(); conn.sendMessagePromise.mockReturnValueOnce(result.promise);
  const pending = client.entityHistory("sensor.example", 7, controller.signal);
  client.disconnect(); result.resolve({ "sensor.example": [] });
  await expect(pending).rejects.toThrow("History request cancelled");
});

it("reads Energy preferences without changing them and reports a missing setup", async () => {
  const client = await connectedClient();
  const controller = new AbortController();
  conn.sendMessagePromise.mockResolvedValueOnce({ energy_sources: [{ type: "grid" }], device_consumption: [] });
  await expect(client.energySetup(controller.signal)).resolves.toBe("configured");
  expect(conn.sendMessagePromise).toHaveBeenLastCalledWith({ type: "energy/get_prefs" });
  conn.sendMessagePromise.mockResolvedValueOnce({ energy_sources: [], device_consumption: [] });
  await expect(client.energySetup(controller.signal)).resolves.toBe("missing");
  conn.sendMessagePromise.mockRejectedValueOnce({ code: "not_found", message: "No prefs" });
  await expect(client.energySetup(controller.signal)).resolves.toBe("missing");
  conn.sendMessagePromise.mockRejectedValueOnce({ code: "unauthorized", message: "Unauthorized" });
  await expect(client.energySetup(controller.signal)).rejects.toThrow("unavailable");
  const result = deferred<unknown>(); conn.sendMessagePromise.mockReturnValueOnce(result.promise);
  const pending = client.energySetup(controller.signal);
  client.disconnect(); result.resolve({ energy_sources: [] });
  await expect(pending).rejects.toThrow("cancelled");
  await expect(client.energySetup(controller.signal)).rejects.toThrow("unavailable");
});

it("reads one day of prices from the chosen Nord Pool sensor's entry without changing anything", async () => {
  // Fictional entry, area and prices.
  vi.mocked(ha.getServices).mockResolvedValue({ ...services, nordpool: { get_prices_for_date: { fields: {} } } });
  conn.sendMessagePromise.mockImplementation(async ({ type }) => ({
    "config/area_registry/list": [], "config/device_registry/list": [],
    "config/entity_registry/list": [
      { id: "price", entity_id: "sensor.example_electricity_price", platform: "nordpool", config_entry_id: "example-entry", unique_id: "XX1-current_price" },
      { id: "other", entity_id: "sensor.example_other_price", platform: "template" },
    ],
  })[type]);
  const client = await connectedClient();
  const controller = new AbortController();
  const slot = { start: "2026-11-23T23:00:00Z", end: "2026-11-23T23:15:00Z", price: 1500 };
  conn.sendMessagePromise.mockResolvedValueOnce({ response: { XX1: [slot], XX2: [{ ...slot, price: 1 }] } });
  await expect(client.priceSeries("sensor.example_electricity_price", "2026-11-24", controller.signal)).resolves.toEqual([{ start: Date.parse(slot.start), end: Date.parse(slot.end), price: 1.5 }]);
  expect(conn.sendMessagePromise).toHaveBeenLastCalledWith({ type: "call_service", domain: "nordpool", service: "get_prices_for_date", service_data: { config_entry: "example-entry", date: "2026-11-24" }, return_response: true });
  // A sensor from another integration has no series to ask for.
  const calls = conn.sendMessagePromise.mock.calls.length;
  await expect(client.priceSeries("sensor.example_other_price", "2026-11-24", controller.signal)).resolves.toBeNull();
  expect(conn.sendMessagePromise.mock.calls.length).toBe(calls);
  // Tomorrow before publication: Home Assistant refuses or answers empty.
  conn.sendMessagePromise.mockRejectedValueOnce({ code: "service_validation_error", message: "No data" });
  await expect(client.priceSeries("sensor.example_electricity_price", "2026-11-25", controller.signal)).rejects.toBeTruthy();
  conn.sendMessagePromise.mockResolvedValueOnce({ response: { XX1: [] } });
  await expect(client.priceSeries("sensor.example_electricity_price", "2026-11-25", controller.signal)).rejects.toThrow("unavailable");
  await expect(client.priceSeries("sensor.example_electricity_price", "tomorrow", controller.signal)).rejects.toThrow("unavailable");
  const result = deferred<unknown>(); conn.sendMessagePromise.mockReturnValueOnce(result.promise);
  const pending = client.priceSeries("sensor.example_electricity_price", "2026-11-24", controller.signal);
  client.disconnect(); result.resolve({ response: { XX1: [slot] } });
  await expect(pending).rejects.toThrow("cancelled");
});

const connectedSonosClient = async () => {
  const entities = sonosEntities();
  vi.mocked(ha.getServices).mockResolvedValue(sonosServices);
  conn.sendMessagePromise.mockImplementation(async ({ type }) => ({
    "config/area_registry/list": [], "config/device_registry/list": [],
    "config/entity_registry/list": entities.map(entity => ({ id: entity.preferenceId, entity_id: entity.entityId, platform: "sonos" })),
  })[type]);
  const client = await connectedClient();
  conn.entityCallback(Object.fromEntries(entities.map(entity => [entity.entityId, state(entity.entityId, entity.state, entity.attributes)])));
  return client;
};
it("reads and validates the Sonos media browser and native queue response", async () => {
  const client = await connectedSonosClient();
  conn.sendMessagePromise.mockResolvedValueOnce(musicFolder());
  expect(await client.browseMedia("media_player.lounge", { media_content_type: "favorites", media_content_id: "" })).toEqual(musicFolder());
  expect(conn.sendMessagePromise).toHaveBeenLastCalledWith({ type: "media_player/browse_media", entity_id: "media_player.lounge", media_content_type: "favorites", media_content_id: "" });
  const queue = [{ media_title: "Example track", media_content_id: "example" }];
  conn.sendMessagePromise.mockResolvedValueOnce({ response: { "media_player.lounge": queue } });
  expect(await client.sonosQueue("media_player.lounge")).toEqual(queue);
  expect(conn.sendMessagePromise).toHaveBeenLastCalledWith({ type: "call_service", domain: "sonos", service: "get_queue", target: { entity_id: "media_player.lounge" }, return_response: true });
  conn.sendMessagePromise.mockResolvedValueOnce({ children: [{ title: 42 }] });
  await expect(client.browseMedia("media_player.lounge")).rejects.toThrow("Music could not be loaded");
  conn.sendMessagePromise.mockResolvedValueOnce({ response: { "media_player.lounge": [{ media_title: 42 }] } });
  await expect(client.sonosQueue("media_player.lounge")).rejects.toThrow("queue could not be loaded");
  const reads = conn.sendMessagePromise.mock.calls.length;
  await expect(client.browseMedia("media_player.terrace")).rejects.toThrow();
  await expect(client.sonosQueue("sensor.not_a_speaker")).rejects.toThrow();
  expect(conn.sendMessagePromise).toHaveBeenCalledTimes(reads);
});
it("discards Sonos browser and queue responses after connection loss", async () => {
  const client = await connectedSonosClient();
  const media = deferred<unknown>(), queue = deferred<unknown>();
  conn.sendMessagePromise.mockImplementationOnce(() => media.promise).mockImplementationOnce(() => queue.promise);
  const browsing = client.browseMedia("media_player.lounge"), reading = client.sonosQueue("media_player.lounge");
  const assertions = Promise.all([expect(browsing).rejects.toThrow("Music could not be loaded"), expect(reading).rejects.toThrow("queue could not be loaded")]);
  conn.emit("disconnected");
  media.resolve(musicFolder()); queue.resolve({ response: { "media_player.lounge": [] } });
  await assertions;
});
it("validates live grouping targets before sending and routes native queue actions", async () => {
  const client = await connectedSonosClient();
  await expect(client.command("media_player.lounge", "join", ["media_player.missing"])).rejects.toThrow("unavailable");
  await expect(client.command("media_player.lounge", "join", ["media_player.terrace"])).rejects.toThrow("unavailable");
  expect(ha.callService).not.toHaveBeenCalled();
  await client.command("media_player.lounge", "join", ["media_player.studio"]);
  expect(ha.callService).toHaveBeenLastCalledWith(conn, "media_player", "join", { group_members: ["media_player.studio"] }, { entity_id: "media_player.lounge" });
  await client.command("media_player.lounge", "play_queue", 0);
  expect(ha.callService).toHaveBeenLastCalledWith(conn, "sonos", "play_queue", { queue_position: 0 }, { entity_id: "media_player.lounge" });
  conn.emit("disconnected");
  await expect(client.command("media_player.lounge", "play_queue", 1)).rejects.toThrow("paused");
  expect(ha.callService).toHaveBeenCalledTimes(2);
});

it("keeps grouping pending beyond 15 seconds until HA confirms and does not resend", async () => {
  const client = await connectedSonosClient();
  vi.useFakeTimers();
  try {
    const request = deferred<unknown>();
    vi.mocked(ha.callService).mockReturnValueOnce(request.promise);
    const command = client.command("media_player.lounge", "join", ["media_player.studio"]);
    await vi.advanceTimersByTimeAsync(31000);
    expect(client.getSnapshot().commands["media_player.lounge"]).toEqual({ pending: true });
    request.resolve(undefined);
    await command;
    expect(client.getSnapshot().commands["media_player.lounge"].pending).toBe(false);
    expect(ha.callService).toHaveBeenCalledTimes(1);
  } finally { restoreRealTimers(); }
});

it("preserves the HA grouping failure reason and leaves normal command errors unchanged", async () => {
  const client = await connectedSonosClient();
  vi.mocked(ha.callService).mockRejectedValue({ code: "home_assistant_error", message: "Example speaker did not respond" });
  await expect(client.command("media_player.lounge", "join", ["media_player.studio"])).rejects.toThrow("Home Assistant could not change the group: Example speaker did not respond");
  await expect(client.command("media_player.lounge", "volume_set", .2)).rejects.toThrow("Home Assistant rejected or did not acknowledge");
  expect(ha.callService).toHaveBeenCalledTimes(2);
});
