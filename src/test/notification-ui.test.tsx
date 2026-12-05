import { cameraSettings } from "./camera-fixtures";
import { chooseEntity } from "./entity-picker-helpers";
import { act, cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { NotificationRow } from "@/components/NotificationCenter";
import { NotificationPreview } from "@/components/NotificationPreview";
import { NotificationSettings } from "@/components/NotificationSettings";
import { NotificationIcon, NotificationIconPicker } from "@/components/NotificationIcon";
import { cardDesigns } from "@/components/devices/card-designs";
import { nb } from "@/locales/nb";
import { NotificationBell, NotificationCamera, NotificationList } from "@/components/NotificationCenter";
import { NotificationContext } from "@/contexts/NotificationContext";
import { PageActivityContext } from "@/contexts/PageActivityContext";
import { NotificationProvider } from "@/contexts/NotificationProvider";
import { HaHealthContext, noHealth } from "@/contexts/HaHealthContext";
import type { RepairIssue } from "@/lib/ha-health";
import { emptyRegistries, mapHome } from "@/lib/ha-model";
import { emptyConfiguration, emptyPlanner } from "../../shared/configuration";
import { notificationIcons, notificationRuleSchema } from "../../shared/notifications";
import { state } from "./ha-fixtures";
import { playGo2rtcStream } from "@/lib/go2rtc-stream";
import * as imageTrimming from "@/lib/trim-transparent-image";
import { restoreRealTimers } from "./timers";

const mocks = vi.hoisted(() => ({ app: {} as Record<string, unknown>, family: {} as Record<string, unknown>, shared: { state: { loaded: true, error: "", config: undefined as ReturnType<typeof emptyConfiguration> } } }));
vi.mock("@/contexts/AppContext", () => ({ useApp: (select = value => value) => select(mocks.app) }));
vi.mock("@/contexts/FamilyContext", async importOriginal => ({ ...await importOriginal<object>(), useFamily: () => mocks.family }));
vi.mock("@/contexts/SharedConfigurationContext", () => ({ useSharedConfiguration: () => mocks.shared }));
vi.mock("@/contexts/CameraPersonImageContext", () => ({ useCameraPersonImage: (id: string) => ({ src: `/api/cameras/${id}/person.jpg`, failed: false, refresh: vi.fn() }) }));
vi.mock("@/lib/go2rtc-stream", () => ({ playGo2rtcStream: vi.fn() }));

const setNotifications = vi.fn((_settings: Partial<ReturnType<typeof emptyPlanner>["notifications"]>) => true);
const openEditorSection = async (name: string) => {
  const trigger = screen.getByRole("button", { name });
  if (trigger.getAttribute("aria-expanded") === "false") fireEvent.click(trigger);
  await waitFor(() => expect(screen.getByRole("region", { name }).querySelector("fieldset")).toBeVisible());
};
function openPreviewPopup(name = "Example doorbell") {
  fireEvent.click(screen.getByRole("button", { name: "Open full size" }));
  return screen.getByRole("dialog", { name });
}
function closePreviewPopup(popup: HTMLElement) {
  fireEvent.click(within(popup).getByRole("button", { name: "Close" }));
}
const watchEvents = vi.fn();
const watchCameraStream = vi.fn();
const home = (value = "off") => mapHome({ "binary_sensor.example": state("binary_sensor.example", value, { friendly_name: "Example detector" }), "camera.example": state("camera.example", "idle", { friendly_name: "Example camera" }) }, emptyRegistries, "home");
const cameraRule = () => notificationRuleSchema.parse({ id: "example-camera", title: "Example doorbell", kind: "camera", cameraEntity: "example-camera", trigger: { type: "state", entity: "home|binary_sensor.example", operator: "eq", value: "on" }, durationSeconds: 10 });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  mocks.app = { currentHome: home(), homeOnline: true, userIsAdmin: true, watchEvents, watchCameraStream, watchCalendarEvents: vi.fn() };
  mocks.family = { ...emptyPlanner(), today: "2026-10-24", setNotifications };
  mocks.shared.state = { loaded: true, error: "", config: emptyConfiguration() };
  mocks.shared.state.config.settings.cameras.items = [{ id: "example-camera", name: "Example camera", connectionId: "home-assistant", source: "camera.example", personSnapshot: { type: "none" } }];
  setNotifications.mockReturnValue(true);
});
afterEach(() => { cleanup(); restoreRealTimers(); vi.unstubAllGlobals(); });

it.each([
  ["activity", "footer"], ["activity-compact", "right"], ["activity", "left"],
] as const)("opens the configured %s card from its live preview without restarting its %s camera", async (presentation, cameraPlacement) => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", title: "Example print", icon: "printer_3d", presentation, cameraPlacement,
    imageEntity: "home|image.model", imagePlacement: "left", detailEntities: ["home|sensor.remaining"], pages: "main",
    progress: { current: { type: "entity", entity: "home|sensor.percent" }, start: { type: "value", value: 0 }, end: { type: "value", value: 100 } } });
  const currentHome = home();
  currentHome.entities.push(...mapHome({
    "sensor.remaining": state("sensor.remaining", "42", { unit_of_measurement: "min" }),
    "sensor.percent": state("sensor.percent", "36"), "image.model": state("image.model", "ready"),
  }, emptyRegistries, "home").entities);
  mocks.app.currentHome = currentHome;
  const item = { id: rule.id, rule, startedAt: 0, popup: false };
  const content = (running: boolean, active = true) => <MemoryRouter initialEntries={["/calendar"]}><NotificationContext.Provider value={{
    notifications: running ? [item] : [], errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn(),
  }}><NotificationBell /><PageActivityContext.Provider value={active}><NotificationList compact /></PageActivityContext.Provider></NotificationContext.Provider></MemoryRouter>;
  const view = render(content(true, false));
  expect(watchCameraStream).not.toHaveBeenCalled();
  view.rerender(content(true));
  const row = screen.getByRole("listitem");
  const video = row.querySelector("video");
  expect(video).toBeInstanceOf(HTMLVideoElement);
  expect(screen.getByText("42 min left")).toBeVisible();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "36");
  expect(row.querySelector(".notification-image-feed")).toBeNull();
  const toggle = screen.getByRole("button", { name: "Open activity card for Example print" });
  toggle.focus();
  fireEvent.click(toggle);
  const dialog = screen.getByRole("dialog", { name: "Example print" });
  expect(row).toHaveClass("notification-glance");
  expect(within(dialog).getByRole("heading", { name: "Example print" })).toHaveFocus();
  const progress = within(dialog).getByRole("progressbar", { name: "Progress for Example print" });
  expect(progress).toHaveAttribute("aria-valuenow", "36");
  expect(progress.parentElement).toHaveTextContent("36%");
  expect(progress.parentElement).toHaveTextContent("42 min left");
  expect(dialog.querySelector(".notification-dialog-body").classList.contains("notification-activity-compact")).toBe(presentation === "activity-compact");
  expect(dialog.querySelector('[data-placement="left"] .notification-image-feed')).not.toBeNull();
  expect(dialog.querySelector(".notification-camera-feed").closest("[data-placement]")?.getAttribute("data-placement")).toBe(cameraPlacement === "footer" ? undefined : cameraPlacement);
  expect(within(dialog).getByRole("button", { name: "Show camera" })).toBeVisible();
  expect(dialog.querySelector("video")).toBe(video);
  expect(video.controls).toBe(false);
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => expect(toggle).toHaveFocus());
  expect(toggle).toHaveAttribute("aria-haspopup", "dialog");
  expect(row.querySelector("video")).toBe(video);
  expect(watchCameraStream).toHaveBeenCalledOnce();
  item.rule = { ...rule, pages: "today" };
  view.rerender(content(true));
  expect(screen.queryByRole("listitem")).toBeNull();
  expect(screen.getByRole("link", { name: /Notifications/ })).toHaveFocus();
  item.rule = rule;
  view.rerender(content(true));
  fireEvent.click(screen.getByRole("button", { name: /Open activity card/ }));
  view.rerender(content(false));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("list")).toBeNull();
  await waitFor(() => expect(screen.getByRole("link", { name: /Notifications/ })).toHaveFocus());
});

it("shows an image-only alert below the title and restores its image viewer and dismiss action in the dialog", () => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "current", title: "Delivery", presentation: "section", imageEntity: "home|image.parcel" });
  const currentHome = home();
  currentHome.entities.push(...mapHome({ "image.parcel": state("image.parcel", "ready", { friendly_name: "Parcel photo", entity_picture: "/api/image_proxy/image.parcel" }) }, emptyRegistries, "home").entities);
  mocks.app.currentHome = currentHome;
  const value = { notifications: [{ id: rule.id, rule, startedAt: 0, popup: false }], errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() };
  render(<MemoryRouter><NotificationContext.Provider value={value}><NotificationList compact /></NotificationContext.Provider></MemoryRouter>);
  const row = screen.getByRole("listitem");
  expect(row.querySelector(".notification-image-feed img")).not.toBeNull();
  expect(row.querySelector(".notification-image-feed")).toHaveAttribute("inert");
  expect(screen.queryByRole("progressbar")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show details for Delivery" }));
  const detail = screen.getByRole("dialog", { name: "Delivery" });
  expect(detail.querySelector(".notification-image-feed")).not.toHaveAttribute("inert");
  fireEvent.click(screen.getByRole("button", { name: "Expand Parcel photo" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("Parcel photo");
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
  expect(value.dismiss).toHaveBeenCalledWith(rule.id);
});

it("edits an image-only current alert and previews the draft image in both places before saving", async () => {
  const currentHome = home();
  currentHome.entities.push(...mapHome({ "image.parcel": state("image.parcel", "ready", { friendly_name: "Parcel photo" }) }, emptyRegistries, "home").entities);
  mocks.app.currentHome = currentHome;
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "current", title: "Delivery", cameraEntity: "" });
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [rule] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Delivery" }));
  await openEditorSection("Image");
  expect(screen.queryByLabelText("Show in notification")).toBeNull();
  chooseEntity("Image (optional)", "image.parcel");
  expect(screen.getByRole("region", { name: "Notification preview" }).querySelector("img")).toHaveAttribute("alt", "Parcel photo");
  const popup = openPreviewPopup("Delivery");
  expect(within(popup).getByRole("img", { name: "Parcel photo" })).toBeVisible();
  closePreviewPopup(popup);
  expect(setNotifications).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0]).toMatchObject({ imageEntity: "home|image.parcel", cameraEntity: "" });
});

it("changes the shared width without rewriting rules and lets an override follow the default again", async () => {
  const rule = { ...cameraRule(), widget: { size: "auto" as const } };
  const settings = { ...emptyPlanner().notifications, rules: [rule] };
  mocks.family.notifications = settings;
  const content = () => <MemoryRouter><NotificationSettings /></MemoryRouter>;
  const view = render(content());
  fireEvent.click(screen.getByRole("link", { name: "Widget layout" }));
  const defaults = within(screen.getByRole("group", { name: "Default widget width" }));
  fireEvent.click(defaults.getByRole("button", { name: "Up to 3 columns" }));
  expect(setNotifications).toHaveBeenCalledWith({ defaultWidgetWidth: "large" });
  mocks.family.notifications = { ...settings, ...setNotifications.mock.lastCall[0] };
  view.rerender(content());
  fireEvent.click(screen.getByRole("link", { name: "Notification rules" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Edit widget");
  const widths = within(screen.getByRole("group", { name: "Widget width" }));
  const tile = within(screen.getByRole("region", { name: "Notification preview" })).getByRole("listitem");
  expect(widths.getByRole("button", { name: "Automatic" })).toHaveAttribute("aria-pressed", "true");
  expect(tile).toHaveAttribute("data-widget-columns", "1");
  fireEvent.click(widths.getByRole("button", { name: "Use default width (Up to 3 columns)" }));
  expect(tile).toHaveAttribute("data-widget-columns", "3");
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0].widget.size).toBeUndefined();
});

it("applies grid zoom to the board and draft preview independently of widget spans", () => {
  const rule = { ...cameraRule(), widget: { size: "large" as const } };
  const settings = { ...emptyPlanner().notifications, rules: [rule] };
  const context = { notifications: [{ id: rule.id, rule, startedAt: 0, popup: false }], errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() };
  mocks.family.notifications = settings;
  const content = () => <MemoryRouter><NotificationContext.Provider value={context}>
    <NotificationSettings /><NotificationList compact /><NotificationPreview editing rule={rule} presentation="section" />
  </NotificationContext.Provider></MemoryRouter>;
  const view = render(content());
  fireEvent.click(screen.getByRole("link", { name: "Widget layout" }));
  const picker = within(screen.getByRole("group", { name: "Widget grid zoom" }));
  expect(picker.getByRole("button", { name: "Medium" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(picker.getByRole("button", { name: "Small" }));
  expect(setNotifications).toHaveBeenCalledWith({ gridZoom: "small" });
  mocks.family.notifications = { ...settings, ...setNotifications.mock.lastCall[0] };
  view.rerender(content());
  for (const name of ["Active notifications", "Notification preview"]) {
    const region = within(screen.getByRole("region", { name }));
    expect(region.getByRole("list")).toHaveAttribute("data-grid-zoom", "small");
    expect(region.getByRole("listitem")).toHaveAttribute("data-widget-columns", "3");
  }
});

it("combines three widget field types independently of the popup and saves the live preview to the board", async () => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "current", cameraEntity: "", message: "Popup message" });
  mocks.app.currentHome = mapHome({
    "sensor.watts": state("sensor.watts", "32", { friendly_name: "Example power", unit_of_measurement: "W" }),
    "sensor.percent": state("sensor.percent", "67", { friendly_name: "Example progress", unit_of_measurement: "%" }),
    "sensor.remaining": state("sensor.remaining", "4500", { unit_of_measurement: "s" }),
    "image.preview": state("image.preview", "ready", { friendly_name: "Example image" }),
  }, emptyRegistries, "home");
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [rule] };
  const view = render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  const edit = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
    await openEditorSection("Edit widget");
  };
  await edit();
  const widthChoice = (name: string) => within(screen.getByRole("group", { name: "Widget width" })).getByRole("button", { name });
  fireEvent.click(widthChoice("Up to 2 columns"));
  fireEvent.change(screen.getByLabelText("Widget title"), { target: { value: "Discarded title" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await edit();
  expect(widthChoice("Use default width (Automatic)")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByLabelText("Widget title")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("Widget title"), { target: { value: "Board title" } });
  fireEvent.change(screen.getByLabelText("Widget short text"), { target: { value: "Board summary" } });
  fireEvent.change(screen.getByLabelText("Widget media"), { target: { value: "image" } });
  chooseEntity("Widget image", "image.preview");
  fireEvent.change(screen.getByLabelText("Widget content"), { target: { value: "columns" } });
  fireEvent.change(screen.getByLabelText("Field 1 · type"), { target: { value: "progress" } });
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(screen.getByRole("button", { name: "Field 1 · Percentage sensor" })).toHaveAttribute("aria-invalid", "true");
  fireEvent.click(screen.getByRole("switch", { name: "Field 1 · Hide name" }));
  chooseEntity("Field 1 · Percentage sensor", "sensor.percent");
  fireEvent.change(screen.getByLabelText("Field 2 · type"), { target: { value: "reading" } });
  chooseEntity("Field 2 · Sensor", "sensor.watts");
  fireEvent.change(screen.getByLabelText("Field 3 · type"), { target: { value: "remaining" } });
  chooseEntity("Field 3 · Time left sensor", "sensor.remaining");
  fireEvent.click(screen.getByRole("switch", { name: "Field 3 · Hide name" }));
  const tile = within(screen.getByRole("region", { name: "Notification preview" })).getByRole("listitem");
  expect(tile.querySelectorAll("dt")[0]).toHaveClass("sr-only");
  expect(tile.querySelectorAll("dt")[1]).not.toHaveClass("sr-only");
  expect(tile.querySelectorAll("dt")[2]).toHaveClass("sr-only");
  expect(tile).toHaveAttribute("data-widget-columns", "2");
  fireEvent.click(widthChoice("1 column"));
  expect(tile).toHaveAttribute("data-widget-columns", "1");
  fireEvent.click(widthChoice("Up to 3 columns"));
  expect(tile).toHaveAttribute("data-widget-columns", "3");
  const detail = screen.getByRole("group", { name: "Popup preview" });
  expect(tile).toHaveTextContent("Board titleBoard summary");
  expect(tile).toHaveTextContent("32 W");
  expect(tile).toHaveTextContent("1 h 15 min");
  expect(within(tile).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "67");
  fireEvent.click(screen.getByRole("switch", { name: "Use sample data" }));
  fireEvent.change(screen.getByRole("slider", { name: "Demo progress" }), { target: { value: "80" } });
  expect(within(tile).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "80");
  fireEvent.click(screen.getByRole("switch", { name: "Use sample data" }));
  expect(tile.querySelector("img")).toHaveAttribute("alt", "Example image");
  expect(detail).toHaveTextContent("Popup message");
  expect(detail).not.toHaveTextContent(/Board title|Board summary|32 W/);
  expect(detail.querySelector("img")).toBeNull();
  expect(setNotifications).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const saved = setNotifications.mock.lastCall[0].rules[0];
  expect(saved.widget.size).toBe("large");
  expect(saved).toMatchObject({ ...rule, widget: { title: "Board title", text: "Board summary", slots: [{ type: "progress", entity: "home|sensor.percent" }, { type: "reading", entity: "home|sensor.watts" }, { type: "remaining", entity: "home|sensor.remaining" }], media: { type: "image", entity: "home|image.preview" } } });
  view.unmount();
  render(<MemoryRouter><NotificationContext.Provider value={{ notifications: [{ id: saved.id, rule: saved, startedAt: 0, popup: false }], dismiss: vi.fn(), camera: vi.fn(), errors: [], retry: vi.fn() }}><NotificationList compact /></NotificationContext.Provider></MemoryRouter>);
  expect(screen.getByRole("listitem")).toHaveTextContent("Board summary");
  expect(screen.getByRole("listitem")).toHaveAttribute("data-widget-columns", "3");
  expect(within(screen.getByRole("listitem")).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "67");
  fireEvent.click(screen.getByRole("button", { name: "Show details for Board title" }));
  expect(screen.getByRole("dialog", { name: rule.title })).toHaveTextContent("Popup message");
});

it("saves three custom lines in order and previews free text, a sensor value and live progress", async () => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "current", cameraEntity: "", widget: { slots: [
    { type: "empty" }, { type: "reading", entity: "home|sensor.watts" }, { type: "progress", entity: "home|sensor.percent" },
  ] } });
  mocks.app.currentHome = mapHome({
    "sensor.watts": state("sensor.watts", "32", { unit_of_measurement: "W" }),
    "sensor.percent": state("sensor.percent", "67", { unit_of_measurement: "%" }),
  }, emptyRegistries, "home");
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [rule] };
  const view = render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Edit widget");
  const mode = screen.getByLabelText("Widget content");
  expect(mode).toHaveValue("columns");
  const hideName = screen.getByRole("switch", { name: "Field 2 · Hide name" });
  expect(hideName).not.toBeChecked();
  fireEvent.click(hideName);
  fireEvent.change(mode, { target: { value: "lines" } });
  expect(screen.getByRole("switch", { name: "Line 2 · Hide name" })).toBeChecked();
  fireEvent.click(within(screen.getByRole("group", { name: "Line 1" })).getByRole("button", { name: "Add field" }));
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(screen.getByLabelText("Line 1 · Free text")).toHaveAttribute("aria-invalid", "true");
  fireEvent.change(screen.getByLabelText("Line 1 · Free text"), { target: { value: "Workshop cycle" } });
  const preview = screen.getByRole("region", { name: "Notification preview" });
  const lines = within(preview).getByRole("listitem");
  expect(lines.querySelectorAll('dl[data-layout="lines"]')).toHaveLength(3);
  expect(lines.querySelectorAll("dt")[1]).toHaveClass("sr-only");
  expect(lines.querySelectorAll("dt")[2]).not.toHaveClass("sr-only");
  expect(Array.from(lines.querySelectorAll("dd"), item => item.textContent)).toEqual(["Workshop cycle", "32 W", "67%"]);
  expect(screen.getByRole("group", { name: "Popup preview" })).not.toHaveTextContent("Workshop cycle");
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const saved = setNotifications.mock.lastCall[0].rules[0];
  expect(saved.widget).toEqual({ slotLayout: "lines", slots: [{ type: "text", text: "Workshop cycle" }, { ...rule.widget.slots[1], hideName: true }, rule.widget.slots[2], { type: "empty" }] });
  view.unmount();
  render(<MemoryRouter><NotificationContext.Provider value={{ notifications: [{ id: saved.id, rule: saved, startedAt: 0, popup: false }], dismiss: vi.fn(), camera: vi.fn(), errors: [], retry: vi.fn() }}><NotificationList compact /></NotificationContext.Provider></MemoryRouter>);
  const tile = screen.getByRole("listitem");
  expect(tile.querySelector(".notification-glance-caption")).toBeNull();
  expect(tile.querySelectorAll("dt")[1]).toHaveClass("sr-only");
  expect(tile).toHaveTextContent("32 W");
  expect(tile).toHaveTextContent("Workshop cycle");
  expect(within(tile).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "67");
});

it("edits and reorders all four lines at any zoom and shows the fourth only at Large", async () => {
  const reading = { type: "reading" as const, entity: "home|binary_sensor.example", hideName: true };
  const rule = notificationRuleSchema.parse({ ...cameraRule(), widget: { slotLayout: "lines", slots: [
    { type: "text", text: "First" }, { type: "empty" }, reading,
  ] } });
  const settings = { ...emptyPlanner().notifications, rules: [rule] };
  mocks.family.notifications = settings;
  const content = () => <MemoryRouter><NotificationSettings /></MemoryRouter>;
  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Edit widget");
  const tile = within(screen.getByRole("region", { name: "Notification preview" })).getByRole("listitem");
  expect(screen.getByRole("group", { name: "Line 4 · Large zoom only" })).toBeVisible();
  fireEvent.click(within(screen.getByRole("group", { name: "Line 4 · Large zoom only" })).getByRole("button", { name: "Add field" }));
  fireEvent.change(screen.getByLabelText("Line 4 · Free text"), { target: { value: "Fourth" } });
  expect(tile).not.toHaveTextContent("Fourth");
  expect(screen.getByRole("button", { name: "Move Line 4 down" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Move Line 1 up" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Move Line 4 up" }));
  expect(tile).toHaveTextContent("Fourth");
  expect(screen.getByRole("switch", { name: "Line 4 · Hide name" })).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Move Line 3 down" }));
  for (const gridZoom of ["small", "large"] as const) {
    mocks.family.notifications = { ...settings, gridZoom };
    view.rerender(content());
    expect(tile.textContent.includes("Fourth")).toBe(gridZoom === "large");
  }
  const mode = screen.getByLabelText("Widget content");
  fireEvent.change(mode, { target: { value: "columns" } });
  expect(tile).not.toHaveTextContent("Fourth");
  expect(screen.queryByLabelText("Field 4 · type")).toBeNull();
  fireEvent.change(mode, { target: { value: "lines" } });
  expect(screen.getByLabelText("Line 4 · Free text")).toHaveValue("Fourth");
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0].widget.slots).toEqual([...rule.widget.slots, { type: "text", text: "Fourth" }]);
});

it("adds mixed fields to one line, validates their sources and moves and saves them together", async () => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), widget: { slotLayout: "lines", slots: [
    { type: "empty" }, { type: "empty" }, { type: "text", text: "Cycle" },
  ] } });
  mocks.app.currentHome = mapHome({ "sensor.percent": state("sensor.percent", "67", { unit_of_measurement: "%" }) }, emptyRegistries, "home");
  const settings = { ...emptyPlanner().notifications, rules: [rule] };
  mocks.family.notifications = settings;
  const view = render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Edit widget");
  const add = () => within(screen.getByRole("group", { name: "Line 3" })).getByRole("button", { name: "Add field" });
  fireEvent.click(add());
  const type = screen.getByLabelText("Line 3 · Field 2 · type");
  await waitFor(() => expect(type).toHaveFocus());
  fireEvent.change(screen.getByLabelText("Line 3 · Field 1 · Field name (optional)"), { target: { value: "Task" } });
  fireEvent.change(screen.getByLabelText("Line 3 · Field 2 · Field name (optional)"), { target: { value: "Completion" } });
  fireEvent.change(type, { target: { value: "progress" } });
  const mode = screen.getByLabelText("Widget content");
  fireEvent.change(mode, { target: { value: "columns" } });
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(mode).toHaveValue("lines");
  expect(screen.getByRole("button", { name: "Line 3 · Field 2 · Percentage sensor" })).toHaveAttribute("aria-invalid", "true");
  chooseEntity("Line 3 · Field 2 · Percentage sensor", "sensor.percent");
  fireEvent.click(screen.getByRole("switch", { name: "Line 3 · Field 2 · Hide name" }));
  fireEvent.click(add());
  expect(add()).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Line 3 · Field 3 · Free text"), { target: { value: "Temporary" } });
  const line = within(screen.getByRole("group", { name: "Line 3" }));
  const arrow = (field: number, direction: "up" | "down") => line.getByRole("button", { name: `Move Field ${field} ${direction}` });
  expect(arrow(1, "up")).toBeDisabled();
  expect(arrow(3, "down")).toBeDisabled();
  fireEvent.click(arrow(1, "down"));
  await waitFor(() => expect(arrow(2, "down")).toHaveFocus());
  fireEvent.click(arrow(2, "down"));
  await waitFor(() => expect(arrow(3, "up")).toHaveFocus());
  fireEvent.click(arrow(3, "up"));
  expect(screen.getByLabelText("Line 3 · Field 2 · Free text")).toHaveValue("Cycle");
  fireEvent.click(screen.getByRole("button", { name: "Remove Field 3 from Line 3" }));
  expect(add()).toBeEnabled();
  const tile = within(screen.getByRole("region", { name: "Notification preview" })).getByRole("listitem");
  expect(Array.from(tile.querySelectorAll("dl dd"), dd => dd.textContent)).toEqual(["67%", "Cycle"]);
  expect(within(tile).getByText("Task")).not.toHaveClass("sr-only");
  expect(within(tile).getByRole("progressbar", { name: "Completion" })).toHaveAttribute("aria-valuenow", "67");
  fireEvent.change(mode, { target: { value: "columns" } });
  expect(tile).not.toHaveTextContent("Cycle");
  fireEvent.change(mode, { target: { value: "lines" } });
  fireEvent.click(screen.getByRole("button", { name: "Move Line 3 down" }));
  expect(tile).not.toHaveTextContent("Cycle");
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const [saved] = setNotifications.mock.lastCall[0].rules;
  expect(saved.widget.slots[3]).toEqual({ type: "fields", fields: [
    { type: "progress", entity: "home|sensor.percent", name: "Completion", hideName: true }, { type: "text", text: "Cycle", name: "Task" },
  ] });
  mocks.family.notifications = { ...settings, rules: [saved], gridZoom: "large" };
  view.rerender(<MemoryRouter><NotificationContext.Provider value={{ notifications: [{ id: saved.id, rule: saved, startedAt: 0, popup: false }],
    dismiss: vi.fn(), camera: vi.fn(), errors: [], retry: vi.fn() }}><NotificationList compact /></NotificationContext.Provider></MemoryRouter>);
  const row = screen.getByRole("listitem").querySelector("dl");
  expect(Array.from(row.querySelectorAll("dd"), dd => dd.textContent)).toEqual(["67%", "Cycle"]);
  expect(within(row).getByText("Completion")).toHaveClass("sr-only");
});

it("keeps an empty field in place and distinguishes unavailable progress from zero", () => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", cameraEntity: "",
    progress: { current: { type: "entity", entity: "home|sensor.current" }, start: { type: "value", value: 80 }, end: { type: "value", value: 0 } },
    widget: { slots: [{ type: "empty" }, { type: "progress" }, { type: "reading", entity: "home|binary_sensor.example" }] } });
  const content = <MemoryRouter><NotificationPreview editing rule={rule} presentation="section" /></MemoryRouter>;
  const view = render(content);
  const tile = within(screen.getByRole("listitem"));
  const bar = tile.getByRole("progressbar");
  expect(bar).not.toHaveAttribute("aria-valuenow");
  expect(bar).toHaveAttribute("aria-valuetext", "Unavailable");
  expect(tile.getByText("Progress").parentElement).toHaveStyle({ gridColumn: "2" });
  expect(tile.getByText("Off")).toBeVisible();
  fireEvent.click(screen.getByRole("switch", { name: "Use sample data" }));
  expect(tile.getByText("On")).toBeVisible();
  mocks.app.currentHome = mapHome({ "sensor.current": state("sensor.current", "80") }, emptyRegistries, "home");
  view.rerender(<MemoryRouter><NotificationPreview editing rule={rule} presentation="section" /></MemoryRouter>);
  fireEvent.click(screen.getByRole("switch", { name: "Use sample data" }));
  expect(bar).toHaveAttribute("aria-valuenow", "0");
  expect(tile.getByText("Entity unavailable")).toBeVisible();
});

it("keeps a disabled live preview quiet until the task is opened", () => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", livePreviewBelowTitle: false });
  render(<MemoryRouter><NotificationContext.Provider value={{ notifications: [{ id: rule.id, rule, startedAt: 0, popup: false }], errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() }}><NotificationList compact /></NotificationContext.Provider></MemoryRouter>);
  expect(watchCameraStream).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Show details for Example doorbell" }));
  expect(watchCameraStream).toHaveBeenCalledOnce();
});

it("returns from an automatic camera popup to the open alert and closes expired details", async () => {
  mocks.shared.state.config.settings.cameras = cameraSettings();
  const task = notificationRuleSchema.parse({ ...cameraRule(), id: "task", kind: "ongoing", title: "Workshop task", cameraEntity: "" });
  const door = notificationRuleSchema.parse({ ...cameraRule(), cameraMedia: "person", imageEntity: "home|image.missing", presentation: "activity-compact", entityDisplay: [{ entity: "home|binary_sensor.example", name: "Door sensor", placement: "right" }] });
  const running = { id: "active-task", rule: task, startedAt: 0, popup: false };
  const ring = { id: "new-ring", rule: door, startedAt: 0, popup: true };
  const renderBoard = (items: typeof running[]) => <MemoryRouter><NotificationContext.Provider value={{ notifications: items, errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() }}>
    <NotificationBell /><NotificationList compact /><NotificationCamera />
  </NotificationContext.Provider></MemoryRouter>;
  const view = render(renderBoard([running]));
  fireEvent.click(screen.getByRole("button", { name: "Show details for Workshop task" }));
  const title = within(screen.getByRole("dialog")).getByRole("heading", { name: "Workshop task" });
  expect(title).toHaveFocus();
  view.rerender(renderBoard([running, ring]));
  const popup = screen.getByRole("dialog", { name: door.title });
  expect(within(popup).getByRole("img")).toHaveAttribute("src", expect.stringContaining("/person.jpg"));
  expect(popup.querySelector('[data-placement="right"]')).toHaveTextContent("Door sensor");
  expect(popup).toHaveTextContent("Image unavailable");
  expect(watchCameraStream).not.toHaveBeenCalled();
  view.rerender(renderBoard([running]));
  await waitFor(() => expect(title).toHaveFocus());
  view.rerender(renderBoard([]));
  await waitFor(() => expect(screen.getByRole("link", { name: /Notifications/ })).toHaveFocus());
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("saves a camera activity's below-title placement and explicit time-left source in Varsler", async () => {
  const currentHome = home();
  currentHome.entities.push(...mapHome({ "sensor.finish": state("sensor.finish", "2030-01-01T10:00:00Z", { device_class: "timestamp" }) }, emptyRegistries, "home").entities);
  mocks.app.currentHome = currentHome;
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", livePreviewBelowTitle: false, presentation: "activity-compact" });
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [rule] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Camera and image");
  fireEvent.click(screen.getByRole("switch", { name: "Show live preview below the page title" }));
  await openEditorSection("Progress");
  chooseEntity("Time left sensor", "sensor.finish");
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0]).toMatchObject({ livePreviewBelowTitle: true, timeLeftEntity: "home|sensor.finish", presentation: "activity-compact" });
});

it("adds, saves and reopens camera triggers, preserving filters when the first trigger is removed", async () => {
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [cameraRule()] };
  const view = render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("When to show it");
  fireEvent.click(screen.getByRole("button", { name: "Add trigger" }));
  const second = within(screen.getByRole("group", { name: "Trigger 2" }));
  await waitFor(() => expect(second.getByLabelText("Trigger")).toHaveFocus());
  fireEvent.change(second.getByLabelText("Trigger"), { target: { value: "ha-event" } });
  fireEvent.change(second.getByLabelText("Event type"), { target: { value: "example_event" } });
  fireEvent.change(second.getByLabelText(/^Event data filters/), { target: { value: '{"action":"pressed"}' } });
  fireEvent.click(screen.getByRole("button", { name: "Add trigger" }));
  const third = within(screen.getByRole("group", { name: "Trigger 3" }));
  fireEvent.change(third.getByLabelText("Trigger"), { target: { value: "ha-event" } });
  fireEvent.change(third.getByLabelText("Event type"), { target: { value: "other_event" } });
  fireEvent.change(third.getByLabelText(/^Event data filters/), { target: { value: '{"action":"motion"}' } });
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const saved = setNotifications.mock.lastCall[0].rules[0];
  expect(saved.trigger).toEqual(cameraRule().trigger);
  expect(saved.additionalTriggers).toEqual([
    { type: "ha-event", eventType: "example_event", filters: { action: "pressed" } },
    { type: "ha-event", eventType: "other_event", filters: { action: "motion" } },
  ]);
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [saved] };
  view.rerender(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  expect(screen.getByText(/3 triggers/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("When to show it");
  fireEvent.click(screen.getByRole("button", { name: "Remove trigger 1" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Add trigger" })).toHaveFocus());
  expect(JSON.parse(within(screen.getByRole("group", { name: "Trigger 1" })).getByLabelText<HTMLTextAreaElement>(/^Event data filters/).value)).toEqual({ action: "pressed" });
  expect(JSON.parse(within(screen.getByRole("group", { name: "Trigger 2" })).getByLabelText<HTMLTextAreaElement>(/^Event data filters/).value)).toEqual({ action: "motion" });
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0]).toMatchObject({ trigger: saved.additionalTriggers[0], additionalTriggers: [saved.additionalTriggers[1]] });
});

it("groups saved equality values, preserves other conditions and keeps the printer hide deadline separate", async () => {
  const state = { type: "state" as const, entity: "home|sensor.example", attribute: "", operator: "eq" as const, value: "running" };
  const other = { type: "ha-event" as const, eventType: "example_event", filters: { action: "pressed" } };
  const attribute = { ...state, attribute: "temperature", operator: "gt" as const, value: "50" };
  const hideTrigger = { ...state, value: "finish", delayMinutes: 5 };
  const rule = notificationRuleSchema.parse({ id: "example", title: "Example print", kind: "current", trigger: state,
    additionalTriggers: [other, { ...state, value: "prepare" }, attribute, { ...state, value: "pause" }], hideTrigger });
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [rule] };
  const content = () => <MemoryRouter><NotificationSettings /></MemoryRouter>;
  const view = render(content());
  const edit = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Edit Example print" }));
    await openEditorSection("When to show it");
    return within(screen.getByRole("group", { name: "Trigger 1" }));
  };
  const first = await edit();
  expect(first.getAllByRole("button", { name: "Source entity" })).toHaveLength(1);
  expect(first.getByLabelText("Value 1")).toHaveValue("running");
  expect(first.getByLabelText("Value 2")).toHaveValue("prepare");
  expect(first.getByLabelText("Value 3")).toHaveValue("pause");
  expect(within(screen.getByRole("group", { name: "Trigger 3" })).queryByRole("button", { name: "Add value" })).toBeNull();
  fireEvent.click(first.getByRole("button", { name: "Add value" }));
  const added = first.getByLabelText("Value 4");
  await waitFor(() => expect(added).toHaveFocus());
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications).not.toHaveBeenCalled();
  expect(added).toHaveAttribute("aria-invalid", "true");
  fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: /Trigger 1.*Value 4/ }));
  await waitFor(() => expect(added).toHaveFocus());
  fireEvent.change(added, { target: { value: "warming" } });
  fireEvent.click(first.getByRole("button", { name: "Remove value 1" }));
  fireEvent.change(first.getByLabelText("Attribute (optional)"), { target: { value: "phase" } });
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const saved = setNotifications.mock.lastCall[0].rules[0];
  expect(saved.trigger).toEqual({ ...state, attribute: "phase", value: "prepare" });
  expect(saved.additionalTriggers).toEqual([other, { ...state, attribute: "phase", value: "pause" }, attribute, { ...state, attribute: "phase", value: "warming" }]);
  expect(saved.hideTrigger).toEqual(hideTrigger);
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [saved] };
  view.rerender(content());
  const reopened = await edit();
  expect(reopened.getByLabelText("Value 3")).toHaveValue("warming");
  fireEvent.click(reopened.getByRole("button", { name: "Remove trigger 1" }));
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0]).toMatchObject({ trigger: other, additionalTriggers: [attribute], hideTrigger });
});

it("retains invalid additional trigger drafts and opens their section on save", async () => {
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [cameraRule()] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("When to show it");
  fireEvent.click(screen.getByRole("button", { name: "Add trigger" }));
  fireEvent.click(screen.getByRole("button", { name: "When to show it" }));
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "When to show it" })).toHaveAttribute("aria-expanded", "true");
  const second = within(screen.getByRole("group", { name: "Trigger 2" }));
  fireEvent.change(second.getByLabelText("Trigger"), { target: { value: "ha-event" } });
  fireEvent.change(second.getByLabelText("Event type"), { target: { value: "example_event" } });
  fireEvent.change(second.getByLabelText(/^Event data filters/), { target: { value: "{" } });
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("Event filters must be a JSON object");
  expect(second.getByLabelText(/^Event data filters/)).toHaveAttribute("aria-invalid", "true");
  fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: /Trigger 2.*Event data filters/ }));
  await waitFor(() => expect(second.getByLabelText(/^Event data filters/)).toHaveFocus());
  expect(second.getByLabelText(/^Event data filters/)).toHaveValue("{");
  fireEvent.click(screen.getByRole("button", { name: "Remove trigger 2" }));
  expect(screen.queryByRole("button", { name: /Remove trigger/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0].additionalTriggers).toBeUndefined();
});

it("links each validation error to its marked field and opens collapsed sections", async () => {
  const currentHome = home();
  currentHome.entities.push(...mapHome({ "image.example": state("image.example", "2026-10-24T12:00:00Z") }, emptyRegistries, "home").entities);
  mocks.app.currentHome = currentHome;
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [{ ...cameraRule(), kind: "ongoing", imageEntity: "home|binary_sensor.example", trigger: { type: "state", entity: "home|binary_sensor.example", attribute: "", operator: "gt", value: "not-a-number" } }] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Notification content");
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Notification content" }));
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications).not.toHaveBeenCalled();
  await screen.findByRole("button", { name: "Image (optional)" });
  for (const field of [screen.getByLabelText("Title"), screen.getByRole("button", { name: "Image (optional)" })]) {
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field.getAttribute("aria-describedby").split(" ").some(id => document.getElementById(id)?.closest('[role="alert"]'))).toBe(true);
  }
  expect(screen.getByRole("button", { name: "Notification content" })).toHaveAttribute("aria-expanded", "true");
  const alert = within(screen.getByRole("alert"));
  expect(alert.getByRole("button", { name: /Title: Enter a value/ })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Notification content" }));
  await waitFor(() => expect(screen.getByLabelText("Title")).not.toBeVisible());
  fireEvent.click(alert.getByRole("button", { name: /Title: Enter a value/ }));
  await waitFor(() => expect(screen.getByLabelText("Title")).toHaveFocus());
  fireEvent.click(alert.getByRole("button", { name: /Image \(optional\): Choose an image entity/ }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Image (optional)" })).toHaveFocus());
  chooseEntity("Image (optional)", "image.example");
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Example print" } });
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(screen.getByLabelText("Value")).toHaveAttribute("aria-invalid", "true");
  fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: /Trigger 1.*Value: Enter a numeric threshold/ }));
  await waitFor(() => expect(screen.getByLabelText("Value")).toHaveFocus());
  fireEvent.change(screen.getByLabelText("Value"), { target: { value: "5" } });
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0]).toMatchObject({ title: "Example print", imageEntity: "home|image.example" });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
});

it("limits trigger count and translates the camera trigger controls", async () => {
  mocks.shared.state.config.settings.language = "nb";
  const rule = cameraRule();
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [{ ...rule, additionalTriggers: Array(8).fill(rule.trigger) }] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Rediger Example doorbell" }));
  await openEditorSection("Når varselet skal vises");
  fireEvent.click(screen.getByRole("button", { name: "Legg til utløser" }));
  expect(screen.getByRole("button", { name: "Legg til utløser" })).toBeDisabled();
  expect(screen.getByText("Hver verdi teller som én av de 10 tillatte utløserne.")).toBeVisible();
  const first = within(screen.getByRole("group", { name: "Utløser 1" }));
  expect(first.getByRole("button", { name: "Legg til verdi" })).toBeDisabled();
  fireEvent.click(first.getByRole("button", { name: "Fjern verdi 9" }));
  expect(first.getByRole("button", { name: "Legg til verdi" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Legg til utløser" })).toBeEnabled();
});

it("subscribes to all distinct event and calendar triggers and cleans up on edits", () => {
  const rule = { ...cameraRule(), kind: "current" as const, additionalTriggers: [
    { type: "ha-event" as const, eventType: "example_event", filters: { action: "pressed" } },
    { type: "ha-event" as const, eventType: "other_event", filters: {} },
    { type: "ha-event" as const, eventType: "example_event", filters: { action: "motion" } },
    { type: "calendar" as const, entity: "home|calendar.example", leadMinutes: 0 },
    { type: "calendar" as const, entity: "home|calendar.example", leadMinutes: 5 },
    { type: "calendar" as const, entity: "home|calendar.other", leadMinutes: 0 },
  ] };
  const watchCalendarEvents = vi.fn();
  mocks.app = { ...mocks.app, watchCalendarEvents, currentHome: mapHome({ "calendar.example": state("calendar.example", "on"), "calendar.other": state("calendar.other", "on") }, emptyRegistries, "home") };
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [rule] };
  const content = () => <MemoryRouter><NotificationProvider><NotificationList /></NotificationProvider></MemoryRouter>;
  const view = render(content());
  expect(watchEvents.mock.calls.map(([type]) => type)).toEqual(["example_event", "other_event"]);
  expect(watchCalendarEvents.mock.calls.map(([id]) => id)).toEqual(["calendar.example", "calendar.other"]);
  const [, signal, receive] = watchEvents.mock.calls[0];
  act(() => receive({ event_type: "example_event", data: { action: "motion" } }));
  expect(screen.getByText("Example doorbell")).toBeVisible();
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [cameraRule()] };
  view.rerender(content());
  expect(signal.aborted).toBe(true);
  expect(watchCalendarEvents.mock.calls[0][3].aborted).toBe(true);
  act(() => receive({ event_type: "example_event", data: { action: "motion" } }));
  expect(screen.queryByText("Example doorbell")).not.toBeInTheDocument();
});

it("removes the printer tile and open details when the hide delay elapses without another sensor update", () => {
  vi.useFakeTimers();
  const trigger = { type: "state", entity: "home|sensor.example", operator: "eq", value: "running" };
  const printer = notificationRuleSchema.parse({ id: "print", title: "Example print", kind: "ongoing", trigger, hideTrigger: { ...trigger, value: "finish", delayMinutes: 1 } });
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [printer] };
  const printerHome = (value: string) => mapHome({ "sensor.example": state("sensor.example", value) }, emptyRegistries, "home");
  mocks.app.currentHome = printerHome("running");
  const content = () => <MemoryRouter><NotificationProvider><NotificationList compact /></NotificationProvider></MemoryRouter>;
  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: "Show details for Example print" }));
  mocks.app.currentHome = printerHome("finish");
  view.rerender(content());
  act(() => { vi.advanceTimersByTime(59000); });
  expect(screen.getByRole("dialog", { name: "Example print" })).toBeVisible();
  act(() => { vi.advanceTimersByTime(1000); });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Show details for Example print" })).not.toBeInTheDocument();
});

it("starts a camera rule from its shortcut, names the go2rtc output and tests live video or person images", async () => {
  mocks.shared.state.config.settings.cameras = cameraSettings();
  render(<MemoryRouter initialEntries={["/settings/notifications?camera=example-camera"]}><NotificationSettings /></MemoryRouter>);
  const dialog = within(await screen.findByRole("dialog", { name: "Add notification" }));
  expect(dialog.getByLabelText("Camera")).toHaveTextContent("Example camera");
  expect(dialog.getByLabelText("Show in notification")).toHaveDisplayValue("Live video from go2rtc · example");
  expect(dialog.getByRole("link", { name: "Configure camera (new tab)" })).toHaveAttribute("href", "/settings/cameras?camera=example-camera");
  expect(dialog.getByRole("link", { name: "Configure camera (new tab)" })).toHaveAttribute("target", "_blank");
  fireEvent.click(dialog.getByRole("button", { name: "Test camera output" }));
  expect(playGo2rtcStream).toHaveBeenCalledWith("example-camera", expect.any(HTMLVideoElement), expect.any(AbortSignal), expect.any(Function));
  const signal = vi.mocked(playGo2rtcStream).mock.calls[0][2];
  expect(playGo2rtcStream).toHaveBeenCalledOnce();
  fireEvent.click(dialog.getByRole("button", { name: "Camera and image" }));
  expect(signal.aborted).toBe(false);
  fireEvent.click(dialog.getByRole("switch", { name: "Use sample data" }));
  expect(signal.aborted).toBe(true);
  await openEditorSection("Camera and image");
  fireEvent.change(dialog.getByLabelText("Show in notification"), { target: { value: "person" } });
  fireEvent.click(dialog.getByRole("button", { name: "Test camera output" }));
  expect(dialog.getByRole("img")).toHaveAttribute("src", expect.stringContaining("/api/cameras/example-camera/person.jpg"));
  expect(watchCameraStream).not.toHaveBeenCalled();
  chooseEntity("Source entity", "binary_sensor.example");
  fireEvent.click(dialog.getByRole("button", { name: "Save notification" }));
  expect(setNotifications).toHaveBeenCalledWith({ rules: [expect.objectContaining({ title: "Example camera", kind: "camera", cameraEntity: "example-camera", cameraMedia: "person", trigger: expect.objectContaining({ entity: "home|binary_sensor.example" }) })] });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("disables person output until a snapshot source is configured", async () => {
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [cameraRule()] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Camera and image");
  expect(screen.getByLabelText("Show in notification")).toHaveDisplayValue("Live video from Home Assistant");
  expect(screen.getByRole("option", { name: "Person snapshot · Not configured" })).toBeDisabled();
});

it("opens the configured person snapshot instead of starting video for a person camera rule", () => {
  vi.useFakeTimers();
  mocks.shared.state.config.settings.cameras.items[0].personSnapshot = { type: "home-assistant", entity: "image.example_person" };
  mocks.family.notifications = { enabled: true, rules: [{ ...cameraRule(), cameraMedia: "person" }] };
  const content = () => <MemoryRouter><NotificationProvider><NotificationCamera /></NotificationProvider></MemoryRouter>;
  const view = render(content()); mocks.app.currentHome = home("on"); view.rerender(content());
  expect(within(screen.getByRole("dialog")).getByRole("img")).toHaveAttribute("src", expect.stringContaining("/api/cameras/example-camera/person.jpg"));
  expect(watchCameraStream).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
  act(() => { vi.advanceTimersByTime(0); });
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
});

it("offers a translated, selectable icon for every device family and preserves filtering selections", () => {
  const onChange = vi.fn();
  const rule = { ...cameraRule(), kind: "ongoing" as const, icon: "vacuum" as const };
  const view = render(<NotificationIconPicker rule={rule} disabled={false} onChange={onChange} />);
  const choices = within(screen.getByRole("group", { name: "Notification icon" }));
  expect(choices.getAllByRole("button")).toHaveLength(notificationIcons.length);
  for (const design of cardDesigns) expect(notificationIcons).toContain(design.id);
  for (const button of choices.getAllByRole("button")) {
    expect(nb).toHaveProperty(button.textContent);
    const icon = button.querySelector(".notification-icon");
    expect(icon.querySelector("svg")).not.toBeNull();
    fireEvent.click(button);
    expect(onChange).toHaveBeenLastCalledWith(icon.getAttribute("data-icon"));
  }
  expect(choices.getByRole("button", { name: "Robot vacuum" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.change(screen.getByLabelText("Search icons"), { target: { value: "lawn" } });
  expect(choices.getAllByRole("button")).toHaveLength(1);
  expect(choices.getByRole("button", { name: "Robot lawn mower" })).toBeVisible();
  expect(screen.getByText("Selected icon: Robot vacuum")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Icon category"), { target: { value: "Security" } });
  expect(screen.getByRole("status")).toHaveTextContent("No matching icons");
  fireEvent.change(screen.getByLabelText("Search icons"), { target: { value: "" } });
  expect(choices.getByRole("button", { name: "Smoke detector" })).toBeVisible();
  expect(choices.queryByRole("button", { name: "Robot vacuum" })).not.toBeInTheDocument();
  view.rerender(<NotificationIconPicker rule={rule} disabled onChange={onChange} />);
  expect(screen.getByLabelText("Search icons")).toBeDisabled();
  expect(screen.getByLabelText("Icon category")).toBeDisabled();
  for (const button of choices.getAllByRole("button")) expect(button).toBeDisabled();
});

it.each([["vacuum", "Robot vacuum"], ["lawn_mower", "Robot lawn mower"], ["printer_3d", "3D printer"]] as const)("previews, saves and reopens the %s icon", async (icon, label) => {
  const rule = { ...cameraRule(), kind: "ongoing" as const, presentation: "activity" as const };
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [rule] };
  const view = render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Icon and animation");
  fireEvent.click(screen.getByRole("button", { name: label }));
  let popup = openPreviewPopup();
  const previewIcon = popup.querySelector(".notification-icon");
  expect(previewIcon).toHaveAttribute("data-icon", icon);
  expect(previewIcon).toHaveAttribute("data-animate", "true");
  closePreviewPopup(popup);
  fireEvent.click(screen.getByRole("switch", { name: "Animate activity icon" }));
  popup = openPreviewPopup();
  expect(popup.querySelector(".notification-icon")).toHaveAttribute("data-animate", "false");
  closePreviewPopup(popup);
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications).toHaveBeenLastCalledWith({ rules: [{ ...rule, icon, animateIcon: false }] });
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [{ ...rule, icon, animateIcon: false }] };
  view.rerender(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Icon and animation");
  expect(screen.getByRole("button", { name: label })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("switch", { name: "Animate activity icon" })).not.toBeChecked();
});

it("pauses icon loops offscreen and in hidden tabs and cleans up when animation is disabled", () => {
  let observer: IntersectionObserverCallback;
  const disconnect = vi.fn();
  vi.stubGlobal("IntersectionObserver", class { constructor(callback: IntersectionObserverCallback) { observer = callback; } observe() {} disconnect = disconnect; });
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const rule = { ...cameraRule(), icon: "lawn_mower" as const };
  const view = render(<NotificationIcon rule={rule} animate />);
  const icon = view.container.querySelector(".notification-icon");
  expect(icon).toHaveAttribute("data-paused", "true");
  observer([{ isIntersecting: true }] as IntersectionObserverEntry[], null);
  expect(icon).toHaveAttribute("data-paused", "false");
  hidden.mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  expect(icon).toHaveAttribute("data-paused", "true");
  hidden.mockReturnValue(false);
  fireEvent(document, new Event("visibilitychange"));
  expect(icon).toHaveAttribute("data-paused", "false");
  observer([{ isIntersecting: false }] as IntersectionObserverEntry[], null);
  expect(icon).toHaveAttribute("data-paused", "true");
  view.rerender(<NotificationIcon rule={{ ...rule, animateIcon: false }} animate />);
  expect(icon).toHaveAttribute("data-animate", "false");
  expect(disconnect).toHaveBeenCalledOnce();
  hidden.mockRestore();
});

it.each(["Ongoing tasks", "Current alerts", "Camera popup"])("opens the source first for a new %s", async kind => {
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: `Add ${kind}` }));
  const dialog = within(screen.getByRole("dialog", { name: "Add notification" }));
  await waitFor(() => expect(dialog.getByRole("button", { name: "When to show it" })).toHaveFocus());
  expect(dialog.getAllByRole("button", { expanded: true })).toEqual([dialog.getByRole("button", { name: "When to show it" }), dialog.getByRole("button", { name: "Notification content" }), ...(kind === "Camera popup" ? [dialog.getByRole("button", { name: "Camera and image" })] : [])]);
  expect(dialog.getByRole("button", { name: "When to show it" })).toHaveAttribute("aria-expanded", "true");
  fireEvent.change(dialog.getByLabelText("Title"), { target: { value: "Example task" } });
  expect(dialog.getByRole("button", { name: "When to show it" })).toHaveFocus();
  expect(dialog.getByRole("button", { name: "Notification content" })).toHaveAttribute("aria-expanded", "true");
});

it("treats a whitespace-only title as unset when opening an existing draft", async () => {
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [{ ...cameraRule(), title: "   " }] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: /^Edit\s*$/ }));
  await waitFor(() => expect(screen.getByRole("button", { name: "When to show it" })).toHaveFocus());
  expect(within(screen.getByRole("dialog")).getAllByRole("button", { expanded: true })).toEqual([screen.getByRole("button", { name: "Notification content" })]);
});

it("announces incoming titles and same-count replacements without repeating sensor readings", () => {
  const notification = { id: "example", rule: { ...cameraRule(), kind: "current" as const }, startedAt: 0, popup: false };
  const value = { notifications: [notification], errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() };
  const content = () => <MemoryRouter><NotificationContext.Provider value={value}><NotificationBell /></NotificationContext.Provider></MemoryRouter>;
  const view = render(content());
  expect(screen.getByRole("status")).toHaveTextContent("Active notifications: Example doorbell");
  expect(screen.getByRole("link", { name: "Notifications: 1 active" }).textContent).toBe("1");
  // The filled count uses the header's count badge, which grows away from the bell (DESIGN.md, The Count Grows Outward Rule).
  const badge = screen.getByRole("link", { name: "Notifications: 1 active" }).querySelector(".header-badge");
  expect(badge).toHaveClass("header-badge-count");
  expect(badge).toHaveAttribute("data-tone", "active");
  expect(badge).toHaveAttribute("aria-hidden", "true");
  value.notifications = [{ ...notification, rule: { ...notification.rule, title: "Example window" } }];
  view.rerender(content());
  expect(screen.getByRole("status")).toHaveTextContent("Active notifications: Example window");
  value.notifications = [];
  view.rerender(content());
  expect(screen.getByRole("status")).toHaveTextContent("No active notifications");
  expect(screen.getByRole("link", { name: "Notifications" }).textContent).toBe("");
  const cameraValue = { ...value, notifications: [{ ...notification, rule: cameraRule(), popup: true }] };
  view.rerender(<MemoryRouter><NotificationContext.Provider value={cameraValue}><NotificationBell /></NotificationContext.Provider></MemoryRouter>);
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

it("announces an all-clear only after the connection and calendar source are ready", () => {
  const watchCalendarEvents = vi.fn();
  mocks.app.watchCalendarEvents = watchCalendarEvents;
  mocks.family.notifications = { ...emptyPlanner().notifications, enabled: true, rules: [notificationRuleSchema.parse({
    ...cameraRule(), kind: "current", trigger: { type: "calendar", entity: "home|calendar.example", leadMinutes: 0 },
  })] };
  mocks.app.currentHome = mapHome({ "calendar.example": state("calendar.example", "off") }, emptyRegistries, "home");
  mocks.app.homeOnline = false;
  mocks.app.connectionStatus = "syncing";
  const content = () => <MemoryRouter><NotificationProvider><NotificationBell /></NotificationProvider></MemoryRouter>;
  const view = render(content());
  expect(screen.getByRole("link", { name: "Notifications" }).textContent).toBe("");
  mocks.app.connectionStatus = "disconnected";
  view.rerender(content());
  expect(screen.getByRole("status")).toHaveTextContent("Notifications unavailable");
  mocks.app.connectionStatus = "connected";
  mocks.app.homeOnline = true;
  view.rerender(content());
  expect(screen.getByRole("status")).toHaveTextContent("Checking notifications…");
  const receive = watchCalendarEvents.mock.lastCall[4];
  act(() => receive(null));
  expect(screen.getByRole("status")).toHaveTextContent("Some notification sources are unavailable");
  expect(screen.getByRole("link", { name: "Notifications" }).textContent).toBe("");
  act(() => receive([]));
  expect(screen.getByRole("status")).toHaveTextContent("No active notifications");
});

it("keeps an unknown state reading off Today and names the waiting rule in Notifications", () => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), title: "Example cycle", kind: "current",
    trigger: { type: "state", entity: "home|sensor.example", operator: "eq", value: "running" } });
  mocks.family.notifications = { ...emptyPlanner().notifications, enabled: true, rules: [rule] };
  const reading = (value: string) => { mocks.app.currentHome = mapHome({ "sensor.example": state("sensor.example", value) }, emptyRegistries, "home"); };
  const content = (compact: boolean) => <MemoryRouter><NotificationProvider><NotificationBell /><NotificationList compact={compact} /></NotificationProvider></MemoryRouter>;
  reading("unknown");
  const view = render(content(true));
  const bell = screen.getByRole("link", { name: "Notifications" });
  expect(bell.textContent).toBe("");
  expect(screen.getByRole("status")).toHaveTextContent("Waiting for notification readings");
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  view.rerender(content(false));
  expect(screen.getByText("Waiting for a reading for Example cycle.")).toBeVisible();
  // The rule name can be one long word; the class lets the note wrap on a phone.
  expect(screen.getByText("Waiting for a reading for Example cycle.")).toHaveClass("notification-waiting");
  reading("unavailable");
  view.rerender(content(false));
  expect(screen.getByText("Unavailable in Home Assistant: Example. Affects Example cycle.")).toBeVisible();
  reading("idle");
  view.rerender(content(true));
  expect(screen.getByRole("link", { name: "Notifications" })).toBeVisible();
});

it("names an expired integration sign-in instead of a generic source error, and offers Reload for an unavailable integration", async () => {
  const rule = (title: string, entity: string) => notificationRuleSchema.parse({ ...cameraRule(), id: title, title, kind: "current",
    trigger: { type: "state", entity: `home|${entity}`, operator: "eq", value: "on" } });
  mocks.family.notifications = { ...emptyPlanner().notifications, enabled: true, rules: [rule("Example cycle", "example-remaining"), rule("Example refill", "example-refill")] };
  mocks.app.currentHome = mapHome({
    "sensor.example_remaining": state("sensor.example_remaining", "unavailable"), "binary_sensor.example_refill": state("binary_sensor.example_refill", "unavailable"),
  }, { ...emptyRegistries, devices: [{ id: "example-device", name: "Example appliance" }], entities: [
    { id: "example-remaining", entity_id: "sensor.example_remaining", platform: "example_cloud", config_entry_id: "example-entry", device_id: "example-device" },
    { id: "example-refill", entity_id: "binary_sensor.example_refill", platform: "example_cloud", config_entry_id: "example-entry", device_id: "example-device" },
  ] }, "home");
  const reloadIntegration = vi.fn().mockResolvedValue(undefined);
  Object.assign(mocks.app, { haUrl: "http://ha.example", reloadIntegration });
  const health = (repairs: RepairIssue[]) => ({ ...noHealth, repairs: { status: "ready" as const, value: repairs } });
  const reauth: RepairIssue = { domain: "homeassistant", integration: "example_cloud", issueId: "config_entry_reauth_example_cloud_example-entry", severity: "error", ignored: false,
    translationKey: "config_entry_reauth", placeholders: { name: "Example Cloud" }, title: "Authentication expired for Example Cloud" };
  const content = (repairs: RepairIssue[]) => <MemoryRouter><HaHealthContext.Provider value={health(repairs)}><NotificationProvider><NotificationList compact /></NotificationProvider></HaHealthContext.Provider></MemoryRouter>;
  const view = render(content([reauth]));
  expect(screen.getByText("Authentication expired for Example Cloud. Affects Example cycle, Example refill.")).toBeVisible();
  expect(screen.getByRole("link", { name: /Open in Home Assistant/ })).toHaveAttribute("href", "http://ha.example/config/integrations/integration/example_cloud");
  // A reload cannot renew an expired sign-in.
  expect(screen.queryByRole("button", { name: "Reload integration" })).toBeNull();
  expect(screen.queryByText(/Could not read sources/)).toBeNull();
  view.rerender(content([]));
  expect(screen.getByText("Unavailable in Home Assistant: Example appliance. Affects Example cycle, Example refill.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Reload integration" }));
  expect(reloadIntegration).toHaveBeenCalledWith("example-entry");
  expect(await screen.findByText("Home Assistant reloaded the integration.")).toBeVisible();
  mocks.app.userIsAdmin = false;
  view.rerender(content([]));
  expect(screen.queryByRole("button", { name: "Reload integration" })).toBeNull();
});

it("configures ongoing tasks with a stable entity reference", async () => {
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add Ongoing tasks" }));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Example wash" } });
  await openEditorSection("When to show it");
  chooseEntity("Source entity", "binary_sensor.example");
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications).toHaveBeenCalledWith({ rules: [expect.objectContaining({ title: "Example wash", kind: "ongoing", trigger: expect.objectContaining({ entity: "home|binary_sensor.example", value: "on" }) })] });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("edits, validates and removes the hide condition without changing the show trigger", async () => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", title: "Example print", cameraEntity: "" });
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [rule] };
  const content = () => <MemoryRouter><NotificationSettings /></MemoryRouter>;
  const view = render(content());
  const edit = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Edit Example print" }));
    await openEditorSection("When to hide it");
    return within(screen.getByRole("region", { name: "When to hide it" }));
  };
  const section = await edit();
  fireEvent.click(section.getByRole("switch", { name: "Use a separate hide condition" }));
  fireEvent.click(screen.getByRole("button", { name: "When to hide it" }));
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications).not.toHaveBeenCalled();
  await waitFor(() => expect(section.getByLabelText("Value")).toHaveAttribute("aria-invalid", "true"));
  fireEvent.change(section.getByLabelText("Value"), { target: { value: "finish" } });
  fireEvent.change(section.getByLabelText("Hide after (minutes)"), { target: { value: "12" } });
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const saved = setNotifications.mock.lastCall[0].rules[0];
  expect(saved.trigger).toEqual(rule.trigger);
  expect(saved.hideTrigger).toEqual({ ...rule.trigger, value: "finish", delayMinutes: 12 });

  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [saved] };
  view.rerender(content());
  const reopened = await edit();
  expect(reopened.getByLabelText("Value")).toHaveValue("finish");
  expect(reopened.getByLabelText("Hide after (minutes)")).toHaveValue(12);
  fireEvent.click(reopened.getByRole("switch", { name: "Use a separate hide condition" }));
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0].hideTrigger).toBeUndefined();
});

it("saves, reopens and removes an optional task camera with the live source in the preview", async () => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", cameraEntity: "", icon: "printer_3d" });
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [rule] };
  const content = () => <MemoryRouter><NotificationSettings /></MemoryRouter>;
  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Camera and image");
  expect(screen.getByLabelText("Camera (optional)")).toHaveDisplayValue("No camera");
  fireEvent.change(screen.getByLabelText("Camera (optional)"), { target: { value: "example-camera" } });
  const preview = screen.getByRole("region", { name: "Notification preview" });
  expect(preview.querySelector("video")).not.toBeNull();
  expect(watchCameraStream).toHaveBeenCalledOnce();
  const popup = openPreviewPopup();
  expect(within(popup).getByRole("button", { name: "Show camera" })).toBeDisabled();
  closePreviewPopup(popup);
  expect(playGo2rtcStream).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const saved = setNotifications.mock.lastCall[0].rules[0];
  expect(saved).toMatchObject({ kind: "ongoing", icon: "printer_3d", cameraEntity: "example-camera", cameraMedia: "live" });
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [saved] };
  view.rerender(content());
  fireEvent.click(screen.getByRole("link", { name: "Notification rules" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Camera and image");
  expect(screen.getByLabelText("Camera (optional)")).toHaveValue("example-camera");
  fireEvent.change(screen.getByLabelText("Camera (optional)"), { target: { value: "" } });
  expect(screen.getByRole("region", { name: "Notification preview" }).querySelector(".notification-camera-feed")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0].cameraEntity).toBe("");
});

it("retains an unavailable task camera until it is replaced or removed", async () => {
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [{ ...cameraRule(), kind: "ongoing", cameraEntity: "missing-camera" }] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  expect(screen.getByText("A selected entity is unavailable. Edit this rule to choose a replacement.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  const preview = within(screen.getByRole("region", { name: "Notification preview" }));
  expect(within(preview.getByRole("listitem")).getByRole("status")).toHaveTextContent("Camera unavailable");
  expect(within(preview.getByRole("group", { name: "Popup preview" })).getByRole("status")).toHaveTextContent("Camera unavailable");
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("Choose a camera you have added in Camera settings.");
  await openEditorSection("Camera and image");
  expect(screen.getByLabelText("Camera (optional)")).toHaveDisplayValue("Unavailable camera");
  fireEvent.change(screen.getByLabelText("Camera (optional)"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0].cameraEntity).toBe("");
});

it("previews, saves and reopens compact camera placement using the same video as the card", async () => {
  const rule = { ...cameraRule(), kind: "ongoing" as const, presentation: "activity-compact" as const };
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [rule] };
  const content = () => <MemoryRouter><NotificationSettings /></MemoryRouter>;
  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Camera and image");
  expect(screen.getByLabelText("Camera placement")).toHaveValue("footer");
  fireEvent.change(screen.getByLabelText("Camera placement"), { target: { value: "right" } });
  const preview = openPreviewPopup();
  expect(within(preview).getByRole("button", { name: "Show camera" }).closest('[data-placement="right"]')).not.toBeNull();
  expect(within(preview).getByRole("button", { name: "Show camera" })).toBeDisabled();
  closePreviewPopup(preview);
  expect(watchCameraStream).toHaveBeenCalled();
  expect(playGo2rtcStream).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const saved = setNotifications.mock.lastCall[0].rules[0];
  expect(saved.cameraPlacement).toBe("right");
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [saved] };
  view.rerender(content());
  fireEvent.click(screen.getByRole("link", { name: "Notification rules" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Camera and image");
  expect(screen.getByLabelText("Camera placement")).toHaveValue("right");
  fireEvent.change(screen.getByLabelText("Camera placement"), { target: { value: "footer" } });
  expect(within(openPreviewPopup()).getByRole("button", { name: "Show camera" }).closest('[data-placement="right"]')).toBeNull();
});

it.each(["section", "banner", "activity", "activity-compact"])("places one camera beside preserved readings only in activity cards (%s)", presentation => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", cameraPlacement: "right",
    detailEntities: ["home|camera.example"],
    entityDisplay: [{ entity: "home|binary_sensor.example", placement: "left", name: "Task state" }, { entity: "home|camera.example", placement: "right", name: "Camera state" }],
  });
  const view = render(<MemoryRouter><NotificationRow item={{ id: rule.id, rule, popup: false, startedAt: 0 }} preview="sample" activity={presentation.startsWith("activity")} compactActivity={presentation === "activity-compact"} condensed={presentation === "banner"} /></MemoryRouter>);
  expect(view.container.querySelectorAll(".notification-camera-feed")).toHaveLength(1);
  expect(!!screen.getByText("Camera preview").closest('[data-placement="right"]')).toBe(presentation.startsWith("activity"));
  expect(view.container.querySelector('[data-placement="left"]')).toHaveTextContent("Task state");
  expect(view.container.querySelector('[data-placement="right"]')).toHaveTextContent("Camera state");
});

it("shows a person snapshot in the right camera slot without starting video", () => {
  mocks.shared.state.config.settings.cameras = cameraSettings();
  const rule = { ...cameraRule(), cameraPlacement: "right" as const, cameraMedia: "person" as const };
  render(<MemoryRouter><NotificationRow item={{ id: rule.id, rule, popup: false, startedAt: 0 }} activity /></MemoryRouter>);
  expect(screen.getByRole("img").closest('[data-placement="right"]')).not.toBeNull();
  expect(watchCameraStream).not.toHaveBeenCalled();
  expect(playGo2rtcStream).not.toHaveBeenCalled();
});

it("selects, previews, saves, reopens and removes an image independently of the camera", async () => {
  mocks.app.currentHome = mapHome({ "camera.example": state("camera.example", "idle"), "image.example": state("image.example", "2026-10-24T12:00:00Z", { friendly_name: "Example model" }) }, { ...emptyRegistries, entities: [{ id: "stable-image-registry-id", entity_id: "image.example" }] }, "home");
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [{ ...cameraRule(), kind: "ongoing", presentation: "activity-compact", cameraPlacement: "right" }] };
  const content = () => <MemoryRouter><NotificationSettings /></MemoryRouter>;
  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Camera and image");
  chooseEntity("Image (optional)", "image.example");
  const widget = within(screen.getByRole("region", { name: "Notification preview" })).getByRole("listitem");
  expect(widget.querySelector("video, canvas")).not.toBeNull();
  expect(within(widget).queryByRole("img", { name: "Example model" })).toBeNull();
  let preview = openPreviewPopup();
  expect(within(preview).getByRole("img", { name: "Example model" }).closest('[data-placement="left"]')).not.toBeNull();
  const expand = within(preview).getByRole("button", { name: "Expand Example model" });
  fireEvent.click(expand);
  const imageViewer = screen.getByRole("dialog", { name: "Example model" });
  fireEvent.click(within(imageViewer).getByRole("button", { name: "Close" }));
  expect(within(preview).getByRole("button", { name: "Show camera" }).closest('[data-placement="right"]')).not.toBeNull();
  expect(within(preview).getByRole("img", { name: "Example model" })).toHaveAttribute("src", expect.stringContaining("/api/image_proxy/image.example?"));
  expect(watchCameraStream).toHaveBeenCalled();
  closePreviewPopup(preview);
  fireEvent.click(screen.getByRole("button", { name: "Test image output" }));
  expect(within(screen.getByRole("region", { name: "Camera and image" })).getByRole("img", { name: "Example model" })).toHaveAttribute("src", expect.stringContaining("/api/image_proxy/image.example?"));
  fireEvent.click(screen.getByRole("button", { name: "Close image preview" }));
  fireEvent.change(screen.getByLabelText("Image placement"), { target: { value: "right" } });
  fireEvent.change(screen.getByLabelText("Camera placement"), { target: { value: "left" } });
  preview = openPreviewPopup();
  expect(within(preview).getByRole("img", { name: "Example model" }).closest('[data-placement="right"]')).not.toBeNull();
  expect(within(preview).getByRole("button", { name: "Show camera" }).closest('[data-placement="left"]')).not.toBeNull();
  closePreviewPopup(preview);
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const saved = setNotifications.mock.lastCall[0].rules[0];
  expect(saved).toMatchObject({ imageEntity: "home|stable-image-registry-id", imagePlacement: "right", cameraEntity: "example-camera", cameraPlacement: "left" });
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [saved] };
  view.rerender(content());
  fireEvent.click(screen.getByRole("link", { name: "Notification rules" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Camera and image");
  expect(screen.getByLabelText("Image placement")).toHaveValue("right");
  expect(screen.getByRole("button", { name: "Image (optional)" })).toHaveTextContent("Example model");
  fireEvent.click(screen.getByRole("button", { name: "Image (optional)" }));
  fireEvent.click(screen.getByRole("button", { name: "No image" }));
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0]).toMatchObject({ imageEntity: "", cameraEntity: "example-camera" });
});

it.each(["section", "banner", "activity", "activity-compact"])("shows one image and one live camera with readings preserved (%s)", presentation => {
  const currentHome = home();
  currentHome.entities.push(...mapHome({ "image.example": state("image.example", "2026-10-24T12:00:00Z", { friendly_name: "Example model" }) }, emptyRegistries, "home").entities);
  mocks.app.currentHome = currentHome;
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", imageEntity: "home|image.example", cameraPlacement: "right",
    entityDisplay: [{ entity: "home|binary_sensor.example", placement: "left", name: "Task state" }],
  });
  const view = render(<MemoryRouter><NotificationRow item={{ id: rule.id, rule, popup: false, startedAt: 0 }} activity={presentation.startsWith("activity")} compactActivity={presentation === "activity-compact"} condensed={presentation === "banner"} /></MemoryRouter>);
  expect(view.container.querySelectorAll(".notification-camera-feed")).toHaveLength(1);
  expect(view.container.querySelectorAll(".notification-image-feed")).toHaveLength(1);
  for (const name of ["Expand Example model", "Show camera"]) {
    const opener = screen.getByRole("button", { name });
    expect(opener).toBeEnabled();
    expect(opener).toHaveClass("smart-media-open");
    expect(opener).toBeEmptyDOMElement();
  }
  expect(!!screen.getByRole("img", { name: "Example model" }).closest('[data-placement="left"]')).toBe(presentation.startsWith("activity"));
  expect(!!view.container.querySelector(".notification-camera-feed").closest('[data-placement="right"]')).toBe(presentation.startsWith("activity"));
  expect(view.container.querySelector('[data-placement="left"]')).toHaveTextContent("Task state");
  expect(watchCameraStream).toHaveBeenCalledTimes(1);
});

it("opens the notification image in the shared viewer, updates it and returns focus on close", async () => {
  const crop = vi.spyOn(imageTrimming, "trimTransparentImage").mockReturnValue("data:image/png;base64,cropped");
  try {
    const currentHome = home();
    currentHome.entities.push(...mapHome({ "image.example": state("image.example", "2026-10-24T12:00:00Z", { friendly_name: "Example model" }) }, emptyRegistries, "home").entities);
    mocks.app.currentHome = currentHome;
    const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", imageEntity: "home|image.example" });
    const content = () => <MemoryRouter><NotificationRow item={{ id: rule.id, rule, popup: false, startedAt: 0 }} activity /></MemoryRouter>;
    const view = render(content());
    const opener = screen.getByRole("button", { name: "Expand Example model" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Example model" });
    const image = within(dialog).getByRole("img", { name: "Example model" });
    expect(image).toHaveAttribute("src", expect.stringContaining("/api/image_proxy/image.example?"));
    expect(image.parentElement).toHaveAttribute("data-trim-transparent");
    fireEvent.load(image);
    expect(image).toHaveAttribute("src", "data:image/png;base64,cropped");
    currentHome.entities.find(entity => entity.domain === "image").lastUpdated = "2026-10-24T13:00:00Z";
    view.rerender(content());
    expect(within(dialog).getByRole("img")).toHaveAttribute("src", expect.stringContaining(encodeURIComponent("2026-10-24T13:00:00Z")));
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(opener).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(opener);
    view.unmount();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(watchCameraStream).toHaveBeenCalledTimes(1);
  } finally { crop.mockRestore(); }
});

it("updates an image with its entity and keeps missing or failed images recoverable", () => {
  const currentHome = mapHome({ "image.example": state("image.example", "2026-10-24T12:00:00Z", { friendly_name: "Example model" }) }, emptyRegistries, "home");
  mocks.app.currentHome = currentHome;
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", cameraEntity: "", imageEntity: "home|image.example" });
  const content = () => <MemoryRouter><NotificationRow item={{ id: rule.id, rule, popup: false, startedAt: 0 }} activity /></MemoryRouter>;
  const view = render(content());
  const src = screen.getByRole("img", { name: "Example model" }).getAttribute("src");
  fireEvent.error(screen.getByRole("img", { name: "Example model" }));
  expect(screen.getByText("Image unavailable")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.getByRole("img", { name: "Example model" })).not.toHaveAttribute("src", src);
  currentHome.entities[0].lastUpdated = "2026-10-24T13:00:00Z";
  view.rerender(content());
  expect(screen.getByRole("img", { name: "Example model" })).toHaveAttribute("src", expect.stringContaining(encodeURIComponent("2026-10-24T13:00:00Z")));
  currentHome.entities = [];
  view.rerender(content());
  expect(screen.getByText("Image unavailable. Choose another image in notification settings.")).toBeVisible();
  expect(watchCameraStream).not.toHaveBeenCalled();
});

it("trims a notification image once per source and falls back if its cropped image cannot load", () => {
  const crop = vi.spyOn(imageTrimming, "trimTransparentImage").mockReturnValue("data:image/png;base64,cropped");
  try {
    const currentHome = mapHome({ "image.example": state("image.example", "2026-10-24T12:00:00Z", { friendly_name: "Example model" }) }, emptyRegistries, "home");
    mocks.app.currentHome = currentHome;
    const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", cameraEntity: "", imageEntity: "home|image.example" });
    const content = () => <MemoryRouter><NotificationRow item={{ id: rule.id, rule, popup: false, startedAt: 0 }} activity /></MemoryRouter>;
    const view = render(content());
    const image = screen.getByRole("img", { name: "Example model" });
    const original = image.getAttribute("src");
    fireEvent.load(image);
    expect(image).toHaveAttribute("src", "data:image/png;base64,cropped");
    fireEvent.load(image);
    expect(crop).toHaveBeenCalledTimes(1);
    fireEvent.error(image);
    expect(image).toHaveAttribute("src", original);
    fireEvent.load(image);
    expect(crop).toHaveBeenCalledTimes(1);
    currentHome.entities[0].lastUpdated = "2026-10-24T13:00:00Z";
    view.rerender(content());
    fireEvent.load(screen.getByRole("img", { name: "Example model" }));
    expect(crop).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("img", { name: "Example model" })).toHaveAttribute("src", "data:image/png;base64,cropped");
  } finally { crop.mockRestore(); }
});

it("offers configured cameras and allows clearing the optional reading", async () => {
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add Camera popup" }));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Example camera alert" } });
  await openEditorSection("When to show it");
  chooseEntity("Source entity", "binary_sensor.example");
  await openEditorSection("Camera and image");
  expect(screen.getByRole("option", { name: "Example camera" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "Example detector" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Camera"), { target: { value: "example-camera" } });
  await openEditorSection("Entities and readings");
  chooseEntity("Add entity", "binary_sensor.example");
  fireEvent.click(screen.getByRole("button", { name: "Remove additional reading Example detector" }));
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications).toHaveBeenCalledWith({ rules: [expect.objectContaining({ kind: "camera", cameraEntity: "example-camera", detailEntities: [] })] });
});

it("adds multiple readings, reopens their selections and removes one without losing the others", async () => {
  mocks.app.currentHome = mapHome({
    "sensor.remaining": state("sensor.remaining", "15", { friendly_name: "Example remaining" }),
    "sensor.progress": state("sensor.progress", "40", { friendly_name: "Example progress" }),
    "input_text.private": state("input_text.private", "fictional", { friendly_name: "Example password", mode: "password" }),
  }, emptyRegistries, "home");
  const rule = cameraRule();
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [rule] };
  const view = render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Entities and readings");
  fireEvent.click(screen.getByRole("button", { name: "Add entity" }));
  expect(screen.queryByRole("button", { name: "Example password · input_text.private" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Example remaining · sensor.remaining" }));
  chooseEntity("Add entity", "sensor.progress");
  fireEvent.click(screen.getByRole("button", { name: "Add entity" }));
  expect(screen.getByRole("button", { name: "Example remaining · sensor.remaining" })).toBeDisabled();
  fireEvent.click(within(screen.getByRole("dialog", { name: "Add entity" })).getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications).toHaveBeenLastCalledWith({ rules: [{ ...rule, detailEntities: ["home|sensor.remaining", "home|sensor.progress"] }] });
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [{ ...rule, detailEntities: ["home|sensor.remaining", "home|sensor.progress"] }] };
  view.rerender(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Entities and readings");
  await waitFor(() => expect(screen.getByLabelText("Example remaining: display name")).toBeVisible());
  expect(screen.getByLabelText("Example progress: display name")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Remove additional reading Example remaining" }));
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications).toHaveBeenLastCalledWith({ rules: [{ ...rule, detailEntities: ["home|sensor.progress"] }] });
});

it.each([false, true])("renders and refreshes all readings, retaining available ones when another is missing (banner: %s)", compact => {
  const readingHome = (progress: string) => mapHome({
    "sensor.remaining": state("sensor.remaining", "15", { friendly_name: "Example remaining", unit_of_measurement: "min" }),
    "sensor.progress": state("sensor.progress", progress, { friendly_name: "Example progress", unit_of_measurement: "%" }),
  }, emptyRegistries, "home");
  mocks.app.currentHome = readingHome("40");
  const rule = { ...cameraRule(), kind: "current" as const, detailEntities: ["home|sensor.remaining", "home|sensor.progress", "home|sensor.missing"] };
  const value = { notifications: [{ id: "example", rule, startedAt: 0, popup: false }], errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() };
  const content = () => <MemoryRouter><NotificationContext.Provider value={value}><NotificationList compact={compact} presentation="banner" /></NotificationContext.Provider></MemoryRouter>;
  const view = render(content());
  if (compact) fireEvent.click(screen.getByRole("button", { name: "Show details for Example doorbell" }));
  const expectReading = (name: string, value: string) => {
    if (compact) {
      const term = within(screen.getByRole("dialog")).getByText(name, { selector: "dt" });
      expect(within(term.parentElement).getByRole("definition")).toHaveTextContent(value);
    } else expect(screen.getByText(`${name} · ${value}`)).toBeVisible();
  };
  expectReading("Example remaining", "15 min");
  expectReading("Example progress", "40 %");
  expect(screen.getByText("Some additional readings are unavailable")).toBeVisible();
  mocks.app.currentHome = readingHome("50");
  view.rerender(content());
  expectReading("Example progress", "50 %");
});

it("saves page choices per rule and disables editing when storage is unavailable", async () => {
  const other = { ...cameraRule(), id: "other", title: "Example second alert", pages: "main" as const };
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [cameraRule(), other] };
  const content = () => <MemoryRouter><NotificationSettings /></MemoryRouter>;
  const view = render(content());
  expect(screen.queryByLabelText("Show on")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Notification content");
  expect(screen.getByLabelText("Show on")).toHaveValue("main");
  fireEvent.change(screen.getByLabelText("Show on"), { target: { value: "today" } });
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const rules = [{ ...cameraRule(), pages: "today" }, other];
  expect(setNotifications).toHaveBeenLastCalledWith({ rules });
  mocks.family.notifications = { ...emptyPlanner().notifications, rules };
  view.rerender(content());
  fireEvent.click(screen.getByRole("link", { name: "Notification rules" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Notification content");
  expect(screen.getByLabelText("Show on")).toHaveValue("today");
  mocks.shared.state.error = "Storage unavailable";
  view.rerender(content());
  expect(screen.getByLabelText("Show on")).toBeDisabled();
});

it("inherits the saved global page choice for existing and new rules", async () => {
  mocks.family.notifications = { ...emptyPlanner().notifications, pages: "today", rules: [cameraRule()] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Notification content");
  expect(screen.getByLabelText("Show on")).toHaveValue("today");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Add Ongoing tasks" }));
  expect(screen.getByLabelText("Show on")).toHaveValue("today");
});

it.each(["banner", "section", "activity"] as const)("filters %s by each rule's page choice while retaining the full notification list", presentation => {
  mocks.family.notifications = { ...emptyPlanner().notifications, pages: "today" };
  const rules = [cameraRule(), { ...cameraRule(), id: "today", title: "Example today", pages: "today" as const }, { ...cameraRule(), id: "main", title: "Example everywhere", pages: "main" as const }];
  const value = { notifications: rules.map(rule => ({ id: rule.id, rule, startedAt: 0, popup: false })), errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() };
  const content = (path: string, compact = true) => <MemoryRouter key={path} initialEntries={[path]}><NotificationContext.Provider value={value}><NotificationList compact={compact} presentation={presentation} /></NotificationContext.Provider></MemoryRouter>;
  const view = render(content("/calendar"));
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getByText("Example everywhere")).toBeVisible();
  expect(screen.getByRole("link", { name: "View all (3)" })).toBeVisible();
  view.rerender(content("/"));
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  view.rerender(content("/notifications", false));
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  value.notifications = value.notifications.filter(item => item.id !== "main");
  view.rerender(content("/calendar"));
  expect(screen.queryByRole("region", { name: "Active notifications" })).not.toBeInTheDocument();
});

it("retains the exiting notification until collapse finishes and reverses when another alert arrives", async () => {
  const rule = { ...cameraRule(), kind: "current" as const };
  const value = { notifications: [], errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() } as React.ContextType<typeof NotificationContext>;
  const content = () => <MemoryRouter><NotificationContext.Provider value={value}><NotificationList compact /></NotificationContext.Provider></MemoryRouter>;
  const view = render(content());
  expect(view.container.querySelector(".notification-presence")).toBeNull();
  value.notifications = [{ id: rule.id, rule, startedAt: 0, popup: false }]; view.rerender(content());
  const panel = view.container.querySelector(".notification-presence");
  expect(screen.getByRole("region", { name: "Active notifications" })).toBeInTheDocument();
  value.notifications = []; view.rerender(content());
  expect(view.container.querySelector(".notification-presence")).toBe(panel);
  expect(panel).toHaveAttribute("inert");
  expect(screen.queryByRole("region", { name: "Active notifications" })).not.toBeInTheDocument();
  value.notifications = [{ id: rule.id, rule, startedAt: 1, popup: false }]; view.rerender(content());
  expect(panel).not.toHaveAttribute("inert");
  expect(screen.getAllByText(rule.title)).toHaveLength(1);
  value.notifications = []; view.rerender(content());
  await waitFor(() => expect(view.container.querySelector(".notification-presence")).toBeNull());
});

it("keeps every ongoing camera visible even when there are more than three activities", () => {
  const notifications = Array.from({ length: 5 }, (_, index) => ({ id: `example-${index}`, rule: { ...cameraRule(), id: `example-${index}`, kind: "ongoing" as const, title: `Example task ${index}` }, startedAt: 0, popup: false }));
  render(<MemoryRouter><NotificationContext.Provider value={{ notifications, errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() }}><NotificationList compact presentation="activity" /></NotificationContext.Provider></MemoryRouter>);
  expect(screen.getAllByRole("listitem")).toHaveLength(5);
});

it("previews and saves compact activity cards per rule without changing other cards", async () => {
  const rule = { ...cameraRule(), kind: "ongoing" as const };
  const other = { ...cameraRule(), id: "other", title: "Example second alert" };
  mocks.family.notifications = { ...emptyPlanner().notifications, presentation: "activity", rules: [rule, other] };
  const content = () => <MemoryRouter><NotificationSettings /></MemoryRouter>;
  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  let popup = openPreviewPopup();
  expect(popup).toHaveAttribute("data-presentation", "activity");
  closePreviewPopup(popup);
  await openEditorSection("Display as");
  fireEvent.click(screen.getByRole("button", { name: "Compact activity card" }));
  popup = openPreviewPopup();
  expect(popup).toHaveAttribute("data-presentation", "activity-compact");
  closePreviewPopup(popup);
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const rules = [{ ...rule, presentation: "activity-compact" }, other];
  expect(setNotifications).toHaveBeenLastCalledWith({ rules });
  mocks.family.notifications = { ...emptyPlanner().notifications, presentation: "activity", rules };
  view.rerender(content());
  fireEvent.click(screen.getByRole("link", { name: "Notification rules" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Display as");
  expect(screen.getByRole("button", { name: "Compact activity card" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Activity cards" }));
  expect(openPreviewPopup()).toHaveAttribute("data-presentation", "activity");
});

it.each(["banner", "section", "activity", "activity-compact"] as const)("keeps readings and actions in each rule's chosen style (%s)", presentation => {
  const rule = { ...cameraRule(), presentation, message: "Example message", detailEntities: ["home|binary_sensor.example"] };
  const camera = vi.fn(), dismiss = vi.fn();
  render(<MemoryRouter><NotificationContext.Provider value={{ notifications: [{ id: rule.id, rule, popup: false, startedAt: 0 }], errors: [], camera, dismiss, retry: vi.fn() }}><NotificationList /></NotificationContext.Provider></MemoryRouter>);
  expect(screen.getByRole("listitem").classList.contains("notification-activity-compact")).toBe(presentation === "activity-compact");
  expect(screen.getByRole("listitem")).toHaveTextContent("Off");
  expect(screen.getByRole("listitem").querySelector("video")).not.toBeNull();
  expect(watchCameraStream).toHaveBeenCalledOnce();
  expect(screen.getByText("Example message")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Show camera" }));
  expect(camera).toHaveBeenCalledWith(rule.id, true);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss Example doorbell" }));
  expect(dismiss).toHaveBeenCalledWith(rule.id);
});

it("shows the configured camera feed and fast snapshot on the card without opening a popup", () => {
  mocks.shared.state.config.settings.cameras = cameraSettings();
  const fetchFrame = vi.fn().mockReturnValue(new Promise(() => {})); vi.stubGlobal("fetch", fetchFrame);
  const item = { id: "example", rule: cameraRule(), startedAt: 0, popup: false };
  const view = render(<MemoryRouter><NotificationRow item={item} activity /></MemoryRouter>);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("listitem").querySelector("video")).not.toBeNull();
  expect(playGo2rtcStream).toHaveBeenCalledWith("example-camera", expect.any(HTMLVideoElement), expect.any(AbortSignal), expect.any(Function));
  expect(fetchFrame).toHaveBeenCalledWith("/api/cameras/example-camera/snapshot.jpg", expect.anything());
  const signal = vi.mocked(playGo2rtcStream).mock.calls[0][2];
  view.rerender(<MemoryRouter><NotificationRow item={{ ...item, popup: true }} activity /></MemoryRouter>);
  expect(signal.aborted).toBe(false); expect(fetchFrame.mock.calls[0][1].signal.aborted).toBe(false);
  expect(screen.getByRole("listitem").querySelector("video")).not.toBeNull();
  view.rerender(<MemoryRouter><NotificationRow item={item} activity /></MemoryRouter>);
  expect(playGo2rtcStream).toHaveBeenCalledOnce();
  view.unmount();
  expect(signal.aborted).toBe(true);
});

it("saves and reopens the per-rule person inset toggle and disables it without a person source", async () => {
  mocks.shared.state.config.settings.cameras = cameraSettings();
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [cameraRule()] };
  const view = render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Camera and image");
  const toggle = screen.getByRole("switch", { name: "Show last person on card" });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const saved = setNotifications.mock.lastCall[0].rules[0];
  expect(saved.showPersonSnapshot).toBe(true);
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [saved] };
  view.rerender(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Camera and image");
  expect(screen.getByRole("switch", { name: "Show last person on card" })).toBeChecked();
  fireEvent.change(screen.getByLabelText("Show in notification"), { target: { value: "person" } });
  expect(screen.queryByRole("switch", { name: "Show last person on card" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Show in notification"), { target: { value: "live" } });
  mocks.shared.state.config.settings.cameras.items[0].personSnapshot = { type: "none" };
  view.rerender(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  expect(screen.getByRole("switch", { name: "Show last person on card" })).toBeDisabled();
});

it.each(["section", "banner", "activity", "activity-compact"])("shows optional person insets on %s cards and always in live popups", presentation => {
  mocks.shared.state.config.settings.cameras = cameraSettings();
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise(() => {})));
  const item = { id: "example", rule: cameraRule(), startedAt: 0, popup: false };
  const props = { condensed: presentation === "banner", activity: presentation.startsWith("activity"), compactActivity: presentation === "activity-compact" };
  const view = render(<MemoryRouter><NotificationRow item={item} {...props} /></MemoryRouter>);
  expect(screen.queryByRole("button", { name: "Latest person snapshot" })).not.toBeInTheDocument();
  view.rerender(<MemoryRouter><NotificationRow item={{ ...item, rule: { ...item.rule, showPersonSnapshot: true } }} {...props} /></MemoryRouter>);
  expect(screen.getByRole("button", { name: "Latest person snapshot" })).toBeVisible();
  expect(playGo2rtcStream).toHaveBeenCalledOnce();
  view.rerender(<MemoryRouter><NotificationRow item={{ ...item, rule: { ...item.rule, showPersonSnapshot: true } }} {...props} preview="sample" /></MemoryRouter>);
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  const value = { notifications: [{ ...item, popup: true }], errors: [], camera: vi.fn(), dismiss: vi.fn(), retry: vi.fn() };
  view.rerender(<MemoryRouter><NotificationContext.Provider value={value}><NotificationCamera /></NotificationContext.Provider></MemoryRouter>);
  expect(screen.getByRole("button", { name: "Latest person snapshot" })).toBeVisible();
});

it("shows person images on visible cards and stops them offscreen and in background tabs", () => {
  mocks.shared.state.config.settings.cameras.items[0].personSnapshot = { type: "home-assistant", entity: "image.example_person" };
  let intersect: (entries: { isIntersecting: boolean }[]) => void;
  const disconnect = vi.fn();
  vi.stubGlobal("IntersectionObserver", class { constructor(callback) { intersect = callback; } observe() {} disconnect = disconnect; });
  const item = { id: "example", rule: { ...cameraRule(), cameraMedia: "person" as const }, startedAt: 0, popup: false };
  const view = render(<MemoryRouter><NotificationRow item={item} activity /></MemoryRouter>);
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  act(() => intersect([{ isIntersecting: true }]));
  expect(screen.getByRole("img")).toHaveAttribute("src", expect.stringContaining("/api/cameras/example-camera/person.jpg"));
  expect(watchCameraStream).not.toHaveBeenCalled();
  act(() => intersect([{ isIntersecting: false }]));
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  act(() => intersect([{ isIntersecting: true }]));
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  hidden.mockRestore(); view.unmount(); expect(disconnect).toHaveBeenCalledOnce();
});

it.each(["section", "banner", "activity", "activity-compact"] as const)("previews only the draft's matching calendar occurrence and its %s popup", presentation => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "current", presentation, trigger: { type: "calendar", entity: "home|calendar.example", leadMinutes: 5 } });
  const event = { id: "occurrence", rule, startedAt: 0, eventStart: Date.now(), eventTitle: "Example appointment", calendarEntity: "home|calendar.example", popup: false };
  const neighbor = { id: "another", rule: { ...rule, id: "another", title: "Another alert" }, startedAt: 0, popup: false };
  const duplicate = { ...event, id: "next-occurrence", eventTitle: "Another appointment" };
  const value = { notifications: [neighbor, event, duplicate], errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() };
  const content = (draft = rule) => <MemoryRouter><NotificationContext.Provider value={value}>
    <NotificationList compact presentation="section" />
    <NotificationPreview editing rule={draft} presentation="section" />
  </NotificationContext.Provider></MemoryRouter>;
  const view = render(content());
  const preview = within(screen.getByRole("region", { name: "Notification preview" }));
  const live = within(screen.getAllByRole("region", { name: "Active notifications" })[0]);
  const opener = live.getByRole("button", { name: /(?:Open activity card|Show details) for Example appointment/ });
  expect(within(opener.closest("li")).getByText(/Started at/)).toBeVisible();
  fireEvent.click(opener);
  const dialog = screen.getByRole("dialog", { name: "Example appointment" });
  expect(dialog).toHaveAttribute("data-presentation", presentation);
  expect(within(dialog).getByText(/Started at/)).toBeVisible();
  expect(within(dialog).getByRole("button", { name: "Dismiss notification" })).toBeEnabled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  expect(preview.getByText("Example appointment", { selector: "li strong" })).toBeVisible();
  expect(preview.getAllByRole("listitem")).toHaveLength(1);
  expect(preview.queryByText("Another alert")).toBeNull();
  expect(preview.queryByText("Another appointment")).toBeNull();
  fireEvent.click(preview.getByRole("button", { name: /for Example appointment/ }));
  const previewDialog = screen.getByRole("dialog", { name: "Example appointment" });
  expect(previewDialog).toHaveAttribute("data-presentation", presentation);
  expect(within(previewDialog).getByRole("button", { name: "Dismiss notification" })).toBeDisabled();
  closePreviewPopup(previewDialog);
  expect(value.dismiss).not.toHaveBeenCalled();
  fireEvent.click(preview.getByRole("switch", { name: "Use sample data" }));
  expect(preview.queryByText("Example appointment")).not.toBeInTheDocument();
  expect(preview.getByRole("heading", { name: "Example calendar event" })).toBeVisible();
  fireEvent.click(preview.getByRole("switch", { name: "Use sample data" }));
  view.rerender(content({ ...rule, title: "Draft title", trigger: { type: "calendar", entity: "home|calendar.other", leadMinutes: 5 } }));
  expect(preview.getByText("Draft title", { selector: "li strong" })).toBeVisible();
  expect(preview.queryByText("Example appointment")).not.toBeInTheDocument();
});

it("includes the edited rule when the board already has three banners", () => {
  const rule = { ...cameraRule(), presentation: "banner" as const };
  const notifications = ["first", "second", "third"].map(id => ({ id, rule: { ...rule, id, title: id }, startedAt: 0, popup: false }));
  const value = { notifications, errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() };
  render(<MemoryRouter><NotificationContext.Provider value={value}><NotificationPreview editing rule={rule} presentation="section" /></NotificationContext.Provider></MemoryRouter>);
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getByText(rule.title, { selector: "li strong" })).toBeVisible();
});

it("opens the draft doorbell viewer from either preview control without activating or dismissing the real doorbell", async () => {
  mocks.shared.state.config.settings.cameras = cameraSettings();
  const rule = { ...cameraRule(), cameraMedia: "person" as const };
  const context = { notifications: [], errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() };
  render(<MemoryRouter><NotificationContext.Provider value={context}><NotificationPreview editing rule={rule} presentation="activity" /></NotificationContext.Provider></MemoryRouter>);
  const tile = screen.getByRole("button", { name: "Open camera for Example doorbell" });
  fireEvent.click(tile);
  const viewer = screen.getByRole("dialog", { name: rule.title });
  expect(within(viewer).getByRole("img")).toHaveAttribute("src", expect.stringContaining("/person.jpg"));
  expect(within(viewer).getByRole("timer")).toHaveTextContent("0:10");
  fireEvent.click(within(viewer).getByRole("button", { name: "Close camera" }));
  await waitFor(() => expect(tile).toHaveFocus());
  fireEvent.click(screen.getByRole("switch", { name: "Use sample data" }));
  const popup = openPreviewPopup();
  expect(popup.querySelector(".notification-camera-placeholder")).toHaveTextContent("Person snapshot");
  expect(within(popup).queryByRole("img")).toBeNull();
  fireEvent.keyDown(popup, { key: "Escape" });
  await waitFor(() => expect(screen.getByRole("button", { name: "Open full size" })).toHaveFocus());
  expect(screen.getByRole("button", { name: "Dismiss Example doorbell" })).toBeDisabled();
  expect(context.camera).not.toHaveBeenCalled();
  expect(context.dismiss).not.toHaveBeenCalled();
});

it("uses the chosen time-left sensor in the widget and popup and simulates it without changing live readings", () => {
  const currentHome = home();
  currentHome.entities.push(...mapHome({ "sensor.eta": state("sensor.eta", "1200", { unit_of_measurement: "s" }) }, emptyRegistries, "home").entities);
  mocks.app.currentHome = currentHome;
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", timeLeftEntity: "home|sensor.eta" });
  render(<MemoryRouter><NotificationPreview editing rule={rule} presentation="activity" /></MemoryRouter>);
  expect(within(screen.getByRole("listitem")).getByText("20 min left")).toBeVisible();
  const toggle = screen.getByRole("switch", { name: "Use sample data" });
  fireEvent.click(toggle);
  expect(within(screen.getByRole("listitem")).getByText("54 min left")).toBeVisible();
  const popup = openPreviewPopup();
  expect(within(popup).getByText("54 min left")).toBeVisible();
  closePreviewPopup(popup);
  fireEvent.click(toggle);
  expect(within(screen.getByRole("listitem")).getByText("20 min left")).toBeVisible();
});

it("shows a camera placeholder in style previews without requesting real media", () => {
  const fetchFrame = vi.fn(); vi.stubGlobal("fetch", fetchFrame);
  render(<MemoryRouter><NotificationPreview rule={cameraRule()} presentation="activity" /></MemoryRouter>);
  expect(screen.getByText("Camera preview")).toBeVisible();
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(watchCameraStream).not.toHaveBeenCalled(); expect(playGo2rtcStream).not.toHaveBeenCalled(); expect(fetchFrame).not.toHaveBeenCalled();
});

it("opens each preview using its saved banner, section or activity presentation", () => {
  const notifications = (["banner", "section", "activity", "activity-compact"] as const).map(presentation => ({ id: presentation, rule: { ...cameraRule(), id: presentation, title: `Example ${presentation}`, kind: "ongoing" as const, presentation, message: "Example details" }, popup: false, startedAt: 0 }));
  const content = (compact: boolean) => <MemoryRouter><NotificationContext.Provider value={{ notifications, errors: [], camera: vi.fn(), dismiss: vi.fn(), retry: vi.fn() }}><NotificationList compact={compact} presentation="section" /></NotificationContext.Provider></MemoryRouter>;
  const view = render(content(true));
  const item = (style: string) => screen.getByText(`Example ${style}`).closest("li");
  expect(screen.getAllByRole("listitem")).toHaveLength(4);
  expect(view.container.querySelectorAll(".notification-live-thumbnail")).toHaveLength(4);
  expect(screen.queryByText("Example details")).toBeNull();
  for (const { rule } of notifications) {
    const row = item(rule.presentation);
    fireEvent.click(within(row).getByRole("button", { name: /^(Show details|Open activity card)/ }));
    const dialog = screen.getByRole("dialog", { name: rule.title });
    expect(dialog).toHaveAttribute("data-presentation", rule.presentation);
    expect(within(dialog).getByText("Example details")).toBeVisible();
    expect(row).toHaveClass("notification-glance");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  }
  view.rerender(content(false));
  expect(screen.getAllByRole("listitem")).toHaveLength(4);
  expect(within(item("banner")).getByText("Example details")).toBeVisible();
});

it("summarizes banners while keeping camera, dismiss, retry and the full list available", () => {
  const rule = { ...cameraRule(), message: "Example message" };
  const value = { notifications: Array.from({ length: 4 }, (_, i) => ({ id: `example-${i}`, rule: { ...rule, title: `Example alert ${i}` }, startedAt: 0, popup: false })), errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() };
  const content = (compact = true) => <MemoryRouter><NotificationContext.Provider value={value}><NotificationList compact={compact} presentation="banner" /></NotificationContext.Provider></MemoryRouter>;
  const view = render(content());
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(screen.queryByText("Example message")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "View all (4)" })).toHaveAttribute("href", "/notifications");
  fireEvent.click(screen.getByRole("button", { name: "Open camera for Example alert 0" }));
  expect(value.camera).toHaveBeenCalledWith("example-0", true);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss Example alert 0" }));
  expect(value.dismiss).toHaveBeenCalledWith("example-0");
  view.rerender(content(false));
  expect(screen.getAllByRole("listitem")).toHaveLength(4);
  expect(screen.getAllByText("Example message")).toHaveLength(4);
  value.notifications = [];
  view.rerender(content());
  expect(screen.queryByRole("region", { name: "Active notifications" })).not.toBeInTheDocument();
  value.errors = ["Example source unavailable"];
  view.rerender(content());
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(value.retry).toHaveBeenCalledOnce();
});

it("preserves drafts on invalid filters or failed saves and blocks settings edits before storage loads", async () => {
  const view = render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add Current alerts" }));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Example event" } });
  await openEditorSection("When to show it");
  fireEvent.change(screen.getByLabelText("Trigger"), { target: { value: "ha-event" } });
  fireEvent.change(screen.getByLabelText("Event type"), { target: { value: "example_event" } });
  fireEvent.change(screen.getByLabelText("Event data filters (JSON)", { exact: false }), { target: { value: "[1]" } });
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(screen.getByRole("alert")).toBeVisible();
  expect(setNotifications).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Event data filters (JSON)", { exact: false }), { target: { value: "{}" } });
  setNotifications.mockReturnValue(false);
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(screen.getByLabelText("Title")).toHaveValue("Example event");
  expect(screen.getByRole("alert")).toHaveTextContent("draft is still here");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  mocks.shared.state.loaded = false;
  view.rerender(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  expect(screen.getByRole("button", { name: "Add Current alerts" })).toBeDisabled();
});

it("shares one camera through popup close/reopen and stops it when the alert expires", () => {
  vi.useFakeTimers();
  mocks.family.notifications = { enabled: true, rules: [cameraRule()] };
  const content = () => <MemoryRouter><NotificationProvider><main id="main-content" tabIndex={-1}><input aria-label="Interrupted field" /></main><NotificationList /><NotificationCamera /></NotificationProvider></MemoryRouter>;
  const view = render(content());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  screen.getByLabelText("Interrupted field").focus();
  mocks.app.currentHome = home("on");
  view.rerender(content());
  expect(screen.getByRole("dialog")).toHaveTextContent("Example doorbell");
  expect(watchCameraStream).toHaveBeenCalledOnce();
  const signal = watchCameraStream.mock.calls[0][2] as AbortSignal;
  const video = screen.getByRole("dialog").querySelector("video");
  expect(document.querySelector(".notification-camera-feed canvas")).not.toBeNull();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close camera" }));
  expect(signal.aborted).toBe(false);
  act(() => { vi.advanceTimersByTime(0); });
  expect(screen.getByLabelText("Interrupted field")).toHaveFocus();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("listitem").querySelector("video")).toBe(video);
  expect(watchCameraStream).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Show camera" }));
  expect(signal.aborted).toBe(false);
  expect(screen.getByRole("dialog").querySelector("video")).toBe(video);
  expect(watchCameraStream).toHaveBeenCalledOnce();
  expect(screen.getByRole("dialog")).toBeVisible();
  act(() => { vi.advanceTimersByTime(11000); });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByText("Example doorbell")).not.toBeInTheDocument();
  expect(signal.aborted).toBe(true);
});

it.each(["section", "banner", "activity", "activity-compact"] as const)("shows a task camera in %s until the task ends, with a manually opened shared viewer", async presentation => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise(() => {})));
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [{ ...cameraRule(), kind: "ongoing", icon: "printer_3d", cameraPlacement: "right", presentation }] };
  mocks.app.currentHome = home("on");
  const content = () => <MemoryRouter><NotificationProvider><NotificationList presentation={presentation} /><NotificationCamera /></NotificationProvider></MemoryRouter>;
  const view = render(content());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(watchCameraStream).toHaveBeenCalledOnce();
  const signal = watchCameraStream.mock.calls[0][2] as AbortSignal;
  const video = screen.getByRole("listitem").querySelector("video");
  expect(video).not.toBeNull();
  act(() => { vi.advanceTimersByTime(11000); });
  expect(signal.aborted).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Show camera" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("Closes when this task ends.");
  expect(screen.getByRole("dialog").querySelector("video")).toBe(video);
  fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
  act(() => { vi.advanceTimersByTime(0); });
  expect(signal.aborted).toBe(false);
  expect(screen.getByRole("listitem").querySelector("video")).toBe(video);
  fireEvent.click(screen.getByRole("button", { name: "Show camera" }));
  expect(watchCameraStream).toHaveBeenCalledOnce();
  mocks.app.currentHome = home("off");
  view.rerender(content());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(signal.aborted).toBe(true);
});

it("cleans up event subscriptions and alerts when notifications are switched off", () => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), trigger: { type: "ha-event", eventType: "example_event", filters: { action: "pressed" } } });
  mocks.family.notifications = { enabled: true, rules: [rule] };
  const content = () => <MemoryRouter><NotificationProvider><NotificationList /></NotificationProvider></MemoryRouter>;
  const view = render(content());
  const [type, signal, receive] = watchEvents.mock.calls[0];
  expect(type).toBe("example_event");
  act(() => receive({ event_type: type, data: { action: "pressed" } }));
  expect(screen.getByText("Example doorbell")).toBeVisible();
  mocks.family.notifications = { enabled: false, rules: [rule] };
  view.rerender(content());
  expect(signal.aborted).toBe(true);
  act(() => receive({ event_type: type, data: { action: "pressed" } }));
  expect(screen.queryByText("Example doorbell")).not.toBeInTheDocument();
});

it("shows the active-state message in the camera header, then counts down to the original expiry", () => {
  vi.useFakeTimers();
  mocks.shared.state.config.settings.language = "nb";
  mocks.family.notifications = { enabled: true, rules: [cameraRule()] };
  const content = () => <NotificationProvider><NotificationCamera /></NotificationProvider>;
  const view = render(content());
  mocks.app.currentHome = home("on");
  view.rerender(content());
  const heading = screen.getByRole("heading", { name: "Example doorbell" });
  expect(heading.parentElement).toHaveTextContent("Lukkes automatisk når varselet utløper.");
  expect(screen.queryByRole("timer")).not.toBeInTheDocument();
  act(() => { vi.advanceTimersByTime(3000); });
  expect(screen.queryByRole("timer")).not.toBeInTheDocument();
  mocks.app.currentHome = home("off");
  view.rerender(content());
  expect(within(heading.parentElement).getByRole("timer")).toHaveTextContent("Lukkes om 0:07");
  act(() => { vi.advanceTimersByTime(2000); });
  expect(screen.getByRole("timer")).toHaveTextContent("Lukkes om 0:05");
  mocks.app.currentHome = home("on");
  view.rerender(content());
  expect(screen.queryByRole("timer")).not.toBeInTheDocument();
  expect(heading.parentElement).toHaveTextContent("Lukkes automatisk når varselet utløper.");
  expect(watchCameraStream).toHaveBeenCalledOnce();
  const signal = watchCameraStream.mock.calls[0][2] as AbortSignal;
  act(() => { vi.advanceTimersByTime(5000); });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(signal.aborted).toBe(true);
});

it("counts down event camera alerts every second and keeps the original deadline after reopening", () => {
  vi.useFakeTimers();
  const rule = notificationRuleSchema.parse({ ...cameraRule(), durationSeconds: 65, trigger: { type: "ha-event", eventType: "example_event", filters: {} } });
  mocks.family.notifications = { enabled: true, rules: [rule] };
  render(<MemoryRouter><NotificationProvider><NotificationList /><NotificationCamera /></NotificationProvider></MemoryRouter>);
  const [type, , receive] = watchEvents.mock.calls[0];
  act(() => receive({ event_type: type, data: {} }));
  expect(screen.getByRole("timer")).toHaveTextContent("Closes in 1:05");
  expect(screen.getByRole("timer")).toHaveAttribute("aria-live", "off");
  act(() => { vi.advanceTimersByTime(6000); });
  expect(screen.getByRole("timer")).toHaveTextContent("Closes in 0:59");
  expect(watchCameraStream).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
  act(() => { vi.advanceTimersByTime(3000); });
  fireEvent.click(screen.getByRole("button", { name: "Show camera" }));
  expect(screen.getByRole("timer")).toHaveTextContent("Closes in 0:56");
  act(() => { vi.advanceTimersByTime(56000); });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("configures progress from a numeric reading, a total entity and a chosen activity icon", async () => {
  mocks.app.currentHome = mapHome({
    "binary_sensor.example": state("binary_sensor.example", "on"),
    "sensor.remaining": state("sensor.remaining", "30"),
    "sensor.total": state("sensor.total", "90"),
  }, emptyRegistries, "home");
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", detailEntities: ["home|sensor.remaining"] });
  mocks.family.notifications = { ...emptyPlanner().notifications, presentation: "activity", rules: [rule] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Progress");
  fireEvent.click(screen.getByRole("switch", { name: "Show progress bar" }));
  expect(screen.getByRole("button", { name: "Current value: entity" })).toHaveTextContent("Remaining");
  fireEvent.change(screen.getByLabelText("End / total value"), { target: { value: "0" } });
  fireEvent.change(screen.getByLabelText("Start value: value source"), { target: { value: "entity" } });
  chooseEntity("Start value: entity", "sensor.total");
  await openEditorSection("Icon and animation");
  fireEvent.click(screen.getByRole("button", { name: "Laundry" }));
  fireEvent.click(screen.getByRole("switch", { name: "Animate activity icon" }));
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const saved = setNotifications.mock.lastCall[0].rules[0];
  expect(saved).toMatchObject({ icon: "washing", animateIcon: false, progress: {
    current: { type: "entity", entity: "home|sensor.remaining", attribute: "" },
    start: { type: "entity", entity: "home|sensor.total", attribute: "" }, end: { type: "value", value: 0 },
  } });
});

it("suggests the numeric trigger and threshold, rejects an empty range, and lets progress be removed", async () => {
  mocks.app.currentHome = mapHome({ "sensor.example": state("sensor.example", "30") }, emptyRegistries, "home");
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", trigger: { type: "state", entity: "home|sensor.example", operator: "lt", value: "80" } });
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [rule] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Progress");
  fireEvent.click(screen.getByRole("switch", { name: "Show progress bar" }));
  expect(screen.getByLabelText("End / total value")).toHaveValue(80);
  fireEvent.change(screen.getByLabelText("Start value"), { target: { value: "80" } });
  fireEvent.click(screen.getByRole("button", { name: "Progress" }));
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(screen.getByRole("alert")).toHaveTextContent("End / total value: Progress start and end must be different.");
  expect(screen.getByLabelText("End / total value")).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByRole("button", { name: "Progress" })).toHaveAttribute("aria-expanded", "true");
  expect(setNotifications).not.toHaveBeenCalled();
  await openEditorSection("Progress");
  fireEvent.click(screen.getByRole("switch", { name: "Show progress bar" }));
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0].progress).toBeUndefined();
});

it.each(["section", "banner", "activity"] as const)("updates accessible progress from live readings in %s", presentation => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", progress: { current: { type: "entity", entity: "home|sensor.example" }, start: { type: "value", value: 0 }, end: { type: "value", value: 100 } } });
  const value = { notifications: [{ id: "example", rule, startedAt: 0, popup: false }], errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() };
  const content = () => <MemoryRouter><NotificationContext.Provider value={value}><NotificationList compact presentation={presentation} /></NotificationContext.Provider></MemoryRouter>;
  mocks.app.currentHome = mapHome({ "sensor.example": state("sensor.example", "40") }, emptyRegistries, "home");
  const view = render(content());
  expect(screen.getByRole("progressbar", { name: "Progress for Example doorbell" })).toHaveAttribute("aria-valuenow", "40");
  expect(screen.getByText("40%")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /^(Show details|Open activity card) for Example doorbell/ }));
  expect(within(screen.getByRole("dialog")).getByText("Progress")).toBeVisible();
  expect(screen.getByRole("dialog").querySelector(".notification-progress-amount strong")).toHaveTextContent(/^40%$/);
  mocks.app.currentHome = mapHome({ "sensor.example": state("sensor.example", "75") }, emptyRegistries, "home");
  view.rerender(content());
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "75");
  value.notifications[0].rule.progress.text = "none";
  view.rerender(content());
  expect(screen.getByRole("dialog").querySelector(".notification-progress")).toHaveTextContent(/^$/);
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "75");
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "75% complete, current value 75");
  mocks.app.currentHome = mapHome({ "sensor.example": state("sensor.example", "unavailable") }, emptyRegistries, "home");
  view.rerender(content());
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  expect(screen.getByText("Progress unavailable. Check the numeric readings and range.")).toBeVisible();
});

it("previews and saves progress without text, preserving the choice when sources change and the editor reopens", async () => {
  mocks.app.currentHome = mapHome({ "sensor.example": state("sensor.example", "30") }, emptyRegistries, "home");
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", progress: { current: { type: "entity", entity: "home|sensor.example" }, start: { type: "value", value: 100 }, end: { type: "value", value: 0 } } });
  mocks.family.notifications = { ...emptyPlanner().notifications, presentation: "activity", rules: [rule] };
  const view = render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Progress");
  expect(screen.getByLabelText("Progress text")).toHaveValue("percentage");
  expect(within(screen.getByRole("listitem")).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "70");
  fireEvent.change(screen.getByLabelText("Progress text"), { target: { value: "none" } });
  fireEvent.change(screen.getByLabelText("Start value"), { target: { value: "120" } });
  expect(within(screen.getByRole("listitem")).getByRole("progressbar").parentElement).toHaveTextContent(/^$/);
  expect(within(screen.getByRole("listitem")).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "75");
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const saved = setNotifications.mock.lastCall[0].rules[0];
  expect(saved.progress).toMatchObject({ text: "none", start: { type: "value", value: 120 } });
  mocks.family.notifications = { ...emptyPlanner().notifications, presentation: "activity", rules: [saved] };
  view.rerender(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Progress");
  expect(screen.getByLabelText("Progress text")).toHaveValue("none");
  fireEvent.change(screen.getByLabelText("Progress text"), { target: { value: "percentage" } });
  expect(within(screen.getByRole("listitem")).getByRole("progressbar").parentElement).toHaveTextContent(/^75%$/);
});

it("previews simulated progress without saving settings or mutating Home Assistant readings", () => {
  vi.useFakeTimers();
  const currentHome = home();
  const original = JSON.stringify(currentHome);
  mocks.app.currentHome = currentHome;
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  expect(screen.queryByRole("region", { name: "Notification preview" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Preview notification" }));
  const preview = within(screen.getByRole("dialog", { name: "Preview notification" }));
  expect(preview.getByText("Sample data only. Nothing is sent to Home Assistant.")).toBeVisible();
  fireEvent.change(preview.getByRole("slider", { name: "Demo progress" }), { target: { value: "70" } });
  expect(preview.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "70");
  fireEvent.click(preview.getByRole("button", { name: "Play demo" }));
  act(() => vi.advanceTimersByTime(1000));
  expect(preview.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "75");
  fireEvent.click(preview.getByRole("button", { name: "Pause demo" }));
  expect(JSON.stringify(currentHome)).toBe(original);
  expect(setNotifications).not.toHaveBeenCalled();
  fireEvent.click(preview.getByRole("button", { name: "Close" }));
  act(() => vi.advanceTimersByTime(1));
  expect(screen.getByRole("button", { name: "Preview notification" })).toHaveFocus();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Notification preview" })).not.toBeInTheDocument();
});

it("previews every saved rule and saves display choices independently without resetting demo progress", async () => {
  const progress = { current: { type: "entity" as const, entity: "home|sensor.remaining" }, start: { type: "value" as const, value: 100 }, end: { type: "value" as const, value: 0 } };
  const rules = [
    cameraRule(),
    { ...cameraRule(), id: "current", kind: "current" as const, title: "Example current", enabled: false },
    ...["first", "second"].map(id => notificationRuleSchema.parse({ ...cameraRule(), id, title: `Example ${id}`, kind: "ongoing", progress })),
  ];
  mocks.family.notifications = { ...emptyPlanner().notifications, presentation: "activity", rules };
  const content = () => <MemoryRouter><NotificationSettings /></MemoryRouter>;
  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: "Preview notification" }));
  const dialog = within(screen.getByRole("dialog", { name: "Preview notification" }));
  expect(dialog.queryByRole("combobox")).not.toBeInTheDocument();
  expect(dialog.getAllByRole("heading", { name: /^(Ongoing tasks|Current alerts|Camera popup)$/ }).map(heading => heading.textContent)).toEqual(["Ongoing tasks", "Current alerts", "Camera popup"]);
  for (const rule of rules) expect(dialog.getByRole("region", { name: `Preview ${rule.title}` })).toBeVisible();
  const first = within(dialog.getByRole("region", { name: "Preview Example first" }));
  const second = within(dialog.getByRole("region", { name: "Preview Example second" }));
  fireEvent.change(first.getByRole("slider"), { target: { value: "70" } });
  expect(second.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "40");
  fireEvent.click(first.getByRole("button", { name: "Display as" }));
  await waitFor(() => expect(first.getByRole("button", { name: "Compact activity card" })).toBeVisible());
  fireEvent.click(first.getByRole("button", { name: "Compact activity card" }));
  const updated = rules.map(rule => rule.id === "first" ? { ...rule, presentation: "activity-compact" } : rule);
  expect(setNotifications).toHaveBeenLastCalledWith({ rules: updated });
  mocks.family.notifications = { ...emptyPlanner().notifications, presentation: "activity", rules: updated };
  view.rerender(content());
  expect(first.getByRole("button", { name: "Compact activity card" })).toHaveAttribute("aria-pressed", "true");
  expect(first.getByRole("listitem")).toHaveClass("notification-activity-compact");
  expect(first.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "70");
  expect(second.getByRole("listitem")).not.toHaveClass("notification-activity-compact");
  fireEvent.click(second.getByRole("button", { name: "Display as" }));
  await waitFor(() => expect(second.getByRole("button", { name: "Banner" })).toBeVisible());
  fireEvent.click(second.getByRole("button", { name: "Banner" }));
  expect(setNotifications).toHaveBeenLastCalledWith({ rules: updated.map(rule => rule.id === "second" ? { ...rule, presentation: "banner" } : rule) });
  for (const button of dialog.getAllByRole("button", { name: "Show camera" })) expect(button).toBeDisabled();
  expect(dialog.getByRole("button", { name: "Dismiss Example current" })).toBeDisabled();
});

it("keeps the saved preview style on failure and disables style changes when storage is unavailable", async () => {
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [cameraRule()] };
  const content = () => <MemoryRouter><NotificationSettings /></MemoryRouter>;
  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: "Preview notification" }));
  fireEvent.click(screen.getByRole("button", { name: "Display as" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Activity cards" })).toBeVisible());
  setNotifications.mockReturnValue(false);
  fireEvent.click(screen.getByRole("button", { name: "Activity cards" }));
  expect(screen.getByRole("alert")).toHaveTextContent("The display choice could not be saved.");
  expect(screen.getByRole("button", { name: "Section" })).toHaveAttribute("aria-pressed", "true");
  setNotifications.mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Activity cards" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  mocks.shared.state.error = "Storage unavailable";
  view.rerender(content());
  for (const button of within(screen.getByRole("group", { name: "Display as" })).getAllByRole("button")) expect(button).toBeDisabled();
});

it.each(["section", "activity"] as const)("groups ongoing, current and camera notifications separately in %s and settings", presentation => {
  const rules = [cameraRule(), { ...cameraRule(), id: "current", kind: "current" as const, title: "Example current" }, { ...cameraRule(), id: "ongoing", kind: "ongoing" as const, title: "Example ongoing" }];
  mocks.family.notifications = { ...emptyPlanner().notifications, presentation, rules };
  const value = { notifications: rules.map(rule => ({ id: rule.id, rule, startedAt: 0, popup: false })), errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() };
  const view = render(<MemoryRouter><NotificationContext.Provider value={value}><NotificationList presentation={presentation} /></NotificationContext.Provider></MemoryRouter>);
  expect(within(screen.getByRole("region", { name: "Current alerts" })).queryByText("Example doorbell")).not.toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "Camera popup" })).getByText("Example doorbell")).toBeVisible();
  expect(screen.getAllByRole("heading").map(heading => heading.textContent)).toEqual(["Ongoing tasks", "Current alerts", "Camera popup"]);
  view.unmount();
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  expect(within(screen.getByRole("region", { name: "Camera popup" })).getByRole("button", { name: "Edit Example doorbell" })).toBeVisible();
  expect(within(screen.getByRole("region", { name: "Current alerts" })).getByRole("button", { name: "Edit Example current" })).toBeVisible();
});

it("keeps individual phone task previews available and keeps current alerts and source errors visible", async () => {
  vi.stubGlobal("innerWidth", 390);
  const ongoing = { ...cameraRule(), kind: "ongoing" as const, cameraEntity: "", title: "Print job" };
  const current = { ...cameraRule(), id: "door", kind: "current" as const, title: "Open door" };
  const show = (rules: (typeof ongoing | typeof current)[], errors: string[] = []) => <MemoryRouter><NotificationContext.Provider value={{
    notifications: rules.map(rule => ({ id: rule.id, rule, startedAt: 0, popup: false })),
    errors, dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn(),
  }}><NotificationBell /><NotificationList compact presentation="banner" /></NotificationContext.Provider></MemoryRouter>;
  const view = render(show([ongoing]));
  const toggle = screen.getByRole("button", { name: "Show details for Print job" });
  expect(toggle).toHaveAttribute("aria-haspopup", "dialog");
  expect(screen.queryByText("Time left unavailable")).toBeNull();
  fireEvent.click(toggle);
  fireEvent.click(within(screen.getByRole("dialog", { name: "Print job" })).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(toggle).toHaveFocus());
  view.rerender(show([ongoing, { ...ongoing, id: "wash" }, { ...ongoing, id: "dry" }, current]));
  expect(screen.getByText("Open door")).toBeVisible();
  expect(toggle).toHaveFocus();
  expect(screen.getByRole("link", { name: "View all (4)" })).toBeVisible();
  view.rerender(show([ongoing], ["Source unavailable"]));
  expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
});

it("simulates an attribute and a total state on the same entity without corrupting either source", () => {
  mocks.app.currentHome = mapHome({ "sensor.example": state("sensor.example", "90", { remaining: 30 }) }, emptyRegistries, "home");
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", progress: {
    current: { type: "entity", entity: "home|sensor.example", attribute: "remaining" },
    start: { type: "entity", entity: "home|sensor.example" }, end: { type: "value", value: 0 },
  } });
  render(<MemoryRouter><NotificationPreview rule={rule} presentation="activity" /></MemoryRouter>);
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "40");
  fireEvent.click(screen.getByRole("switch", { name: "Use sample data" }));
  expect(Number(screen.getByRole("progressbar").getAttribute("aria-valuenow"))).toBeCloseTo(66.67, 2);
});


it("adds a notification from each empty group and offers four style examples inside each editor", async () => {
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  expect(screen.queryByRole("group", { name: "Display as" })).not.toBeInTheDocument();
  for (const kind of ["Ongoing tasks", "Current alerts", "Camera popup"]) {
    const group = within(screen.getByRole("region", { name: kind }));
    expect(group.getByText("No notifications in this group yet.")).toBeVisible();
    fireEvent.click(group.getByRole("button", { name: `Add ${kind}` }));
    expect(screen.getByRole("dialog", { name: "Add notification" })).toHaveAccessibleDescription(kind);
    expect(screen.getByRole("region", { name: "Notification preview" })).toBeVisible();
    await openEditorSection("Display as");
    const styles = within(screen.getByRole("group", { name: "Display as" }));
    expect(styles.getAllByRole("button")).toHaveLength(4);
    expect(styles.getByRole("button", { name: "Section" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(styles.getByRole("button", { name: "Activity cards" }));
    expect(styles.getByRole("button", { name: "Activity cards" })).toHaveAttribute("aria-pressed", "true");
    expect(setNotifications).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  }
});

it("saves and reopens names and placement for sources, readings and progress attributes", async () => {
  mocks.app.currentHome = mapHome({
    "sensor.example": state("sensor.example", "90", { friendly_name: "Example cycle", remaining: 30 }),
    "sensor.power": state("sensor.power", "500", { friendly_name: "Example power", unit_of_measurement: "W" }),
  }, emptyRegistries, "home");
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing",
    trigger: { type: "state", entity: "home|sensor.example", operator: "gt", value: "0" },
    detailEntities: ["home|sensor.power"],
    progress: { current: { type: "entity", entity: "home|sensor.example", attribute: "remaining" }, start: { type: "entity", entity: "home|sensor.example" }, end: { type: "value", value: 0 } },
    entityDisplay: [{ entity: "home|sensor.old", name: "Old selection" }],
  });
  mocks.family.notifications = { ...emptyPlanner().notifications, presentation: "activity", rules: [rule] };
  const view = render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Entities and readings");
  const entries = [
    ["Example cycle", "Total duration", "footer"],
    ["Example power", "Power now", "right"],
    ["Example cycle · remaining", "Time left", "left"],
  ];
  for (const [name, alias, placement] of entries) {
    fireEvent.change(screen.getByLabelText(`${name}: display name`), { target: { value: alias } });
    fireEvent.change(screen.getByLabelText(`${name}: placement`), { target: { value: placement } });
  }
  const popup = openPreviewPopup();
  const preview = within(popup);
  expect(preview.getByText("Time left").closest("[data-placement]")).toHaveAttribute("data-placement", "left");
  expect(preview.getByText("Power now").closest("[data-placement]")).toHaveAttribute("data-placement", "right");
  const total = preview.getByText("Total duration", { selector: "dt" });
  expect(total.closest("[data-placement]")).toHaveAttribute("data-placement", "footer");
  expect(total.nextElementSibling).toHaveTextContent("90");
  closePreviewPopup(popup);
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const saved = setNotifications.mock.lastCall[0].rules[0];
  expect(saved.entityDisplay).toHaveLength(3);
  expect(saved.trigger).toEqual(rule.trigger);
  expect(saved.progress).toEqual(rule.progress);
  mocks.family.notifications = { ...mocks.family.notifications as object, rules: [saved] };
  view.rerender(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Entities and readings");
  for (const [name, alias, placement] of entries) {
    expect(screen.getByLabelText(`${name}: display name`)).toHaveValue(alias);
    expect(screen.getByLabelText(`${name}: placement`)).toHaveValue(placement);
  }
});

it("lets explicitly added HA camera readings and event entities have local names and placements", async () => {
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [cameraRule()] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Entities and readings");
  chooseEntity("Add entity", "camera.example");
  fireEvent.change(screen.getByLabelText("Example detector: display name"), { target: { value: "Detection" } });
  fireEvent.change(screen.getByLabelText("Example camera: display name"), { target: { value: "Camera status" } });
  fireEvent.change(screen.getByLabelText("Example camera: placement"), { target: { value: "footer" } });
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0].entityDisplay).toEqual([
    { entity: "home|binary_sensor.example", attribute: "", name: "Detection", placement: "auto" },
    { entity: "home|camera.example", attribute: "", name: "Camera status", placement: "footer" },
  ]);
});

it.each(["banner", "section", "activity"] as const)("respects names and placements while hidden readings still drive progress in %s", presentation => {
  const entities = mapHome({ "sensor.example": state("sensor.example", "40", { remaining: 60, friendly_name: "Original name" }) }, emptyRegistries, "home").entities;
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", trigger: { type: "state", entity: "home|sensor.example", operator: "gt", value: "0" },
    progress: { current: { type: "entity", entity: "home|sensor.example", attribute: "remaining" }, start: { type: "value", value: 0 }, end: { type: "value", value: 100 } },
    entityDisplay: [{ entity: "home|sensor.example", name: "Secret label", placement: "hidden" }, { entity: "home|sensor.example", attribute: "remaining", name: "Remaining", placement: "right" }],
  });
  render(<MemoryRouter><NotificationRow item={{ id: rule.id, rule, popup: false, startedAt: 0 }} entities={entities} activity={presentation === "activity"} condensed={presentation === "banner"} /></MemoryRouter>);
  expect(screen.queryByText(/Secret label|Original name/)).not.toBeInTheDocument();
  expect(screen.getByText(presentation === "activity" ? "Remaining" : "Remaining · 60").closest("[data-placement]")).toHaveAttribute("data-placement", "right");
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "60");
});


it("collapses editor sections independently, keeps draft values and reveals invalid hidden fields", async () => {
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [cameraRule()] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  const content = screen.getByRole("button", { name: "Notification content" });
  const trigger = screen.getByRole("button", { name: "When to show it" });
  const readings = screen.getByRole("button", { name: "Entities and readings" });
  expect(within(screen.getByRole("dialog")).queryAllByRole("button", { expanded: true })).toHaveLength(0);
  expect(trigger).toHaveFocus();
  expect(content).toHaveAttribute("aria-expanded", "false");
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(content).toHaveAccessibleDescription(/Example doorbell/);
  expect(readings).toHaveAttribute("aria-expanded", "false");
  await openEditorSection("Notification content");
  await openEditorSection("When to show it");
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Draft title" } });
  fireEvent.click(content);
  await waitFor(() => expect(screen.getByLabelText("Title")).not.toBeVisible());
  expect(screen.getByLabelText("Title")).toBeDisabled();
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("region", { name: "Notification preview" })).toBeVisible();
  expect(within(screen.getByRole("group", { name: "Popup preview" })).getByRole("heading", { name: "Draft title" })).toBeVisible();
  content.focus();
  fireEvent.keyDown(content, { key: "ArrowDown" });
  expect(screen.getByRole("button", { name: "Camera and image" })).toHaveFocus();
  fireEvent.click(content);
  expect(screen.getByLabelText("Title")).toHaveValue("Draft title");
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "" } });
  fireEvent.click(content);
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications).not.toHaveBeenCalled();
  expect(content).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByLabelText("Title")).toHaveValue("");
  expect(screen.getByRole("alert")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  expect(within(screen.getByRole("dialog")).queryAllByRole("button", { expanded: true })).toHaveLength(0);
  expect(screen.getByLabelText("Title")).not.toHaveFocus();
});


it("adds, names and positions a reading in one section, and keeps its draft through collapse", async () => {
  mocks.family.notifications = { ...emptyPlanner().notifications, presentation: "activity", rules: [cameraRule()] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Entities and readings");
  expect(screen.queryByRole("button", { name: "Entity names and placement" })).not.toBeInTheDocument();
  chooseEntity("Add entity", "binary_sensor.example");
  fireEvent.change(screen.getByLabelText("Example detector: display name"), { target: { value: "Status" } });
  fireEvent.change(screen.getByLabelText("Example detector: placement"), { target: { value: "right" } });
  fireEvent.click(screen.getByRole("button", { name: "Entities and readings" }));
  expect(screen.getByLabelText("Example detector: display name")).toBeDisabled();
  const popup = openPreviewPopup();
  expect(within(popup).getByText("Status").closest("[data-placement]")).toHaveAttribute("data-placement", "right");
  closePreviewPopup(popup);
  await openEditorSection("Entities and readings");
  await waitFor(() => expect(screen.getByLabelText("Example detector: display name")).toBeVisible());
  expect(screen.getByLabelText("Example detector: display name")).toHaveValue("Status");
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0]).toMatchObject({ detailEntities: ["home|binary_sensor.example"], entityDisplay: [{ entity: "home|binary_sensor.example", attribute: "", name: "Status", placement: "right" }] });
});

it("explains required entities and opens their assignment, while removing only the extra reading", async () => {
  const configured = notificationRuleSchema.parse({ ...cameraRule(), kind: "ongoing", detailEntities: ["home|binary_sensor.example"], progress: {
    current: { type: "entity", entity: "home|binary_sensor.example" }, start: { type: "entity", entity: "home|sensor.total" }, end: { type: "value", value: 0 },
  } });
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [configured] };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Entities and readings");
  const total = within(screen.getByRole("group", { name: "sensor.total" }));
  expect(total.getByText("In use")).toBeVisible();
  expect(total.getByText("Start value")).toBeVisible();
  expect(total.getByText("Change its assignment before removing this entity.")).toBeVisible();
  expect(total.queryByRole("button", { name: /Remove/ })).not.toBeInTheDocument();
  const source = within(screen.getByRole("group", { name: "Example detector" }));
  expect(source.getByText("Removing the extra reading keeps its other uses.")).toBeVisible();
  fireEvent.click(source.getByRole("button", { name: "Remove additional reading Example detector" }));
  expect(source.getByText("In use")).toBeVisible();
  expect(source.queryByRole("button", { name: /Remove/ })).not.toBeInTheDocument();
  fireEvent.click(source.getByRole("button", { name: "Edit trigger" }));
  expect(screen.getByRole("button", { name: "When to show it" })).toHaveFocus();
  fireEvent.click(total.getByRole("button", { name: "Edit progress" }));
  expect(screen.getByRole("button", { name: "Progress" })).toHaveFocus();
  await openEditorSection("Progress");
  fireEvent.change(screen.getByLabelText("Start value: value source"), { target: { value: "value" } });
  fireEvent.change(screen.getByLabelText("Start value"), { target: { value: "100" } });
  expect(screen.queryByRole("group", { name: "sensor.total" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(setNotifications.mock.lastCall[0].rules[0]).toMatchObject({ detailEntities: [], progress: { current: configured.progress.current, start: { type: "value" } } });
});

it("persists the activity name toggle through other entity edits and updates the preview", async () => {
  mocks.family.notifications = { ...emptyPlanner().notifications, presentation: "activity", rules: [cameraRule()] };
  const view = render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Entities and readings");
  fireEvent.click(screen.getByRole("switch", { name: "Example detector: show name in activity card" }));
  fireEvent.change(screen.getByLabelText("Example detector: display name"), { target: { value: "Detection" } });
  fireEvent.change(screen.getByLabelText("Example detector: placement"), { target: { value: "left" } });
  const popup = openPreviewPopup();
  expect(within(popup).getByText("Detection")).toHaveClass("sr-only");
  closePreviewPopup(popup);
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const saved = setNotifications.mock.lastCall[0].rules[0];
  expect(saved.entityDisplay[0]).toMatchObject({ name: "Detection", placement: "left", hideName: true });
  mocks.family.notifications = { ...emptyPlanner().notifications, presentation: "activity", rules: [saved] };
  view.rerender(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example doorbell" }));
  await openEditorSection("Entities and readings");
  const toggle = screen.getByRole("switch", { name: "Example detector: show name in activity card" });
  expect(toggle).toHaveAttribute("aria-checked", "false");
  fireEvent.click(toggle);
  expect(within(openPreviewPopup()).getByText("Detection")).not.toHaveClass("sr-only");
});

it.each(["subtitle", "left", "right", "footer"] as const)("hides only the activity label at %s, preserving the value and other styles", placement => {
  const rule = notificationRuleSchema.parse({ ...cameraRule(), entityDisplay: [{ entity: "home|binary_sensor.example", name: "Detection", placement, hideName: true }] });
  const item = { id: rule.id, rule, popup: false, startedAt: 0 };
  const view = render(<MemoryRouter><NotificationRow item={item} activity /></MemoryRouter>);
  const reading = view.container.querySelector(`[data-placement="${placement}"]`);
  expect(reading).toHaveTextContent("Off");
  expect(within(reading as HTMLElement).getByText(/Detection/)).toHaveClass("sr-only");
  for (const condensed of [true, false]) {
    view.rerender(<MemoryRouter><NotificationRow item={item} condensed={condensed} /></MemoryRouter>);
    expect(screen.getByText("Detection · Off")).not.toHaveClass("sr-only");
  }
});

it("adds a shopping reminder once, reopens completed items and keeps previews inert", async () => {
  const shopping = mapHome({ "todo.example": state("todo.example", "1", { supported_features: 5 }) }, emptyRegistries, "home");
  const list = shopping.entities[0];
  const todoItems = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ uid: "old", summary: " SALT ", status: "completed" }])
    .mockResolvedValueOnce([{ uid: "open", summary: "Salt", status: "needs_action" }]);
  const command = vi.fn();
  Object.assign(mocks.app, { currentHome: shopping, services: { todo: { add_item: {}, update_item: {} } }, todoItems, command });
  mocks.family.todoLists = { [list.preferenceId]: { kind: "shopping", member: "everyone" } };
  const rule = notificationRuleSchema.parse({ ...cameraRule(), kind: "current", shoppingAction: { list: list.preferenceId, item: "Salt" } });
  const item = { id: rule.id, rule, startedAt: 0, popup: false };
  const view = render(<NotificationRow item={item} preview="current" />);
  const button = screen.getByRole("button", { name: "Add Salt to shopping list" });
  expect(button).toBeDisabled();
  view.rerender(<NotificationRow item={item} />);
  fireEvent.click(button); fireEvent.click(button);
  await screen.findByText("Added to shopping list.");
  expect(command).toHaveBeenCalledWith(list.entityId, "add_item", { item: "Salt" });
  fireEvent.click(button);
  await waitFor(() => expect(command).toHaveBeenCalledWith(list.entityId, "update_item", { item: "old", status: "needs_action" }));
  fireEvent.click(button);
  await screen.findByText("This item is already on the list.");
  expect(command).toHaveBeenCalledTimes(2);
});

it.each([
  { attributes: { options: ["ok", "low"] }, reading: "ok", field: "Value that triggers the alert", entered: "low", operator: "eq", value: "low" },
  { attributes: { unit_of_measurement: "%" }, reading: "8", field: "Alert below · %", entered: "2,5", operator: "lt", value: "2.5" },
])("creates a refill alert for $field using the selected sensor and shopping list", async ({ attributes, reading, field, entered, operator, value }) => {
  const entities = mapHome({
    "sensor.salt": state("sensor.salt", reading, attributes),
    "todo.example": state("todo.example", "0", { supported_features: 1 }),
  }, emptyRegistries, "home");
  Object.assign(mocks.app, { currentHome: entities, services: { todo: { add_item: {} } } });
  mocks.family.todoLists = { "home|todo.example": { member: "everyone", kind: "shopping" } };
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Create refill alert" }));
  const form = within(screen.getByRole("dialog", { name: "Create refill alert" }));
  const submit = form.getByRole("button", { name: "Save notification" });
  expect(submit).toBeDisabled();
  chooseEntity(form.getByRole("button", { name: "Refill sensor" }), "sensor.salt");
  fireEvent.change(form.getByLabelText(field), { target: { value: entered } });
  fireEvent.change(form.getByLabelText("Item"), { target: { value: "Salt" } });
  fireEvent.click(submit);
  expect(setNotifications.mock.lastCall?.[0].rules).toMatchObject([{ kind: "current", title: "Refill Salt",
    trigger: { entity: "home|sensor.salt", operator, value }, shoppingAction: { list: "home|todo.example", item: "Salt" } }]);
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

it("links to shopping list settings when a refill alert has no writable list", () => {
  render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Create refill alert" }));
  expect(screen.getByRole("link", { name: "Set up shopping lists" })).toHaveAttribute("href", "/settings/lists");
  expect(setNotifications).not.toHaveBeenCalled();
});

const reminderRule = (dismissible?: boolean) => notificationRuleSchema.parse({ id: "example-reminder", title: "Example refill", message: "Example level is low", kind: "current", trigger: { type: "state", entity: "home|binary_sensor.example", operator: "eq", value: "on" }, ...(dismissible === undefined ? {} : { dismissible }) });

it("removes every dismiss action from a non-dismissible alert and says calmly that it stays", () => {
  const reminder = reminderRule(false), doorbell = { ...cameraRule(), dismissible: false };
  const value = { notifications: [{ id: reminder.id, rule: reminder, startedAt: 0, popup: false }, { id: doorbell.id, rule: doorbell, startedAt: 0, expiresAt: 10_000, popup: false }], errors: [], dismiss: vi.fn(), camera: vi.fn(), retry: vi.fn() };
  const content = (compact: boolean, presentation?: "banner" | "section" | "activity" | "activity-compact") => <MemoryRouter><NotificationContext.Provider value={value}><NotificationList compact={compact} presentation={presentation} /></NotificationContext.Provider></MemoryRouter>;
  const view = render(content(true));
  expect(screen.queryByRole("button", { name: /^Dismiss/ })).toBeNull();
  // The tile's open button carries the note in its description; no empty or disabled stop takes the old place.
  expect(screen.getByRole("button", { name: "Show details for Example refill" })).toHaveAccessibleDescription(expect.stringContaining("Stays until resolved"));
  expect(screen.getByRole("button", { name: "Open camera for Example doorbell" })).toHaveAccessibleDescription(expect.stringContaining("Stays until it expires"));
  expect(document.querySelectorAll("li button:disabled")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Show details for Example refill" }));
  const dialog = screen.getByRole("dialog", { name: "Example refill" });
  expect(within(dialog).queryByRole("button", { name: "Dismiss notification" })).toBeNull();
  expect(within(dialog).getByText("Stays until resolved")).toBeVisible();
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  for (const presentation of ["banner", "section", "activity", "activity-compact"] as const) {
    view.rerender(content(false, presentation));
    expect(screen.queryByRole("button", { name: /^Dismiss/ })).toBeNull();
    expect(screen.getByText("Stays until resolved")).toBeVisible();
    expect(screen.getByText("Stays until it expires")).toBeVisible();
  }
  expect(value.dismiss).not.toHaveBeenCalled();
  value.notifications = value.notifications.map(item => ({ ...item, rule: { ...item.rule, dismissible: undefined } }));
  view.rerender(content(false, "section"));
  expect(screen.getAllByRole("button", { name: /^Dismiss/ })).toHaveLength(2);
  expect(screen.queryByText(/^Stays until/)).toBeNull();
});

it("clears a non-dismissible alert only when its condition is resolved", () => {
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [reminderRule(false)] };
  mocks.app.currentHome = home("on");
  const content = () => <MemoryRouter><NotificationProvider><NotificationList /></NotificationProvider></MemoryRouter>;
  const view = render(content());
  expect(screen.getByText("Example refill")).toBeVisible();
  expect(screen.getByText("Stays until resolved")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Dismiss Example refill" })).toBeNull();
  mocks.app.currentHome = home("off");
  view.rerender(content());
  expect(screen.queryByText("Example refill")).not.toBeInTheDocument();
});

it("saves the Can be dismissed switch per rule, previews its state and keeps it on for older rules", async () => {
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [reminderRule(), notificationRuleSchema.parse({ ...reminderRule(), id: "example-task", title: "Example task", kind: "ongoing" })] };
  const view = render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example task" }));
  expect(screen.queryByRole("button", { name: "Dismissing" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit Example refill" }));
  expect(screen.getByRole("button", { name: "Dismissing" })).toHaveAccessibleDescription("Can be dismissed");
  await openEditorSection("Dismissing");
  const toggle = screen.getByRole("switch", { name: "Can be dismissed" });
  expect(toggle).toBeChecked();
  expect(toggle).toHaveAccessibleDescription("Dismissing hides the active alert on that screen only.");
  let popup = openPreviewPopup("Example refill");
  expect(within(popup).getByRole("button", { name: "Dismiss notification" })).toBeDisabled();
  closePreviewPopup(popup);
  fireEvent.click(toggle);
  expect(toggle).toHaveAccessibleDescription(/stays until its condition clears or it expires/);
  popup = openPreviewPopup("Example refill");
  expect(within(popup).queryByRole("button", { name: "Dismiss notification" })).toBeNull();
  expect(within(popup).getByText("Stays until resolved")).toBeVisible();
  closePreviewPopup(popup);
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  const saved = setNotifications.mock.lastCall[0].rules[0];
  expect(saved.dismissible).toBe(false);
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [saved] };
  view.rerender(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Edit Example refill" }));
  expect(screen.getByRole("button", { name: "Dismissing" })).toHaveAccessibleDescription("Cannot be dismissed");
  await openEditorSection("Dismissing");
  fireEvent.click(screen.getByRole("switch", { name: "Can be dismissed" }));
  fireEvent.click(screen.getByRole("button", { name: "Save notification" }));
  expect(JSON.stringify(setNotifications.mock.lastCall[0].rules[0])).not.toContain("dismissible");
});

it.each([false, undefined])("never subscribes event types Home Assistant keeps for administrators when the user's admin status is %s, and explains it without an error", userIsAdmin => {
  mocks.app.userIsAdmin = userIsAdmin;
  const rule = { ...cameraRule(), kind: "current" as const, title: "Example button", trigger: { type: "ha-event" as const, eventType: "example_event", filters: {} },
    additionalTriggers: [{ type: "ha-event" as const, eventType: "state_changed", filters: {} }] };
  mocks.family.notifications = { ...emptyPlanner().notifications, rules: [rule] };
  const content = () => <MemoryRouter><NotificationProvider><NotificationList /></NotificationProvider></MemoryRouter>;
  const view = render(content());
  expect(watchEvents.mock.calls.map(([type]) => type)).toEqual(["state_changed"]);
  expect(screen.getByText("Home Assistant only shares the events behind Example button with administrator users, so those triggers stay inactive.")).toBeVisible();
  expect(screen.queryByText(/Could not read sources/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  mocks.app.userIsAdmin = true;
  view.rerender(content());
  expect(watchEvents.mock.calls.map(([type]) => type)).toEqual(["state_changed", "example_event", "state_changed"]);
  expect(screen.queryByText(/with administrator users/)).not.toBeInTheDocument();
});

it("explains in the editor and its preview when a Home Assistant event needs an administrator user", async () => {
  const note = /Home Assistant only lets administrator users follow example_event/;
  mocks.app.userIsAdmin = false;
  const view = render(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add Current alerts" }));
  await openEditorSection("When to show it");
  fireEvent.change(screen.getByLabelText("Trigger"), { target: { value: "ha-event" } });
  expect(screen.queryByText(note)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Event type"), { target: { value: "example_event" } });
  const [field, preview] = screen.getAllByText(note);
  expect(field.closest("fieldset")).toContainElement(screen.getByLabelText("Event type"));
  expect(screen.getByRole("region", { name: "Notification preview" })).toContainElement(preview);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Event type"), { target: { value: "state_changed" } });
  expect(screen.queryByText(/only lets administrator users/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Event type"), { target: { value: "example_event" } });
  mocks.app.userIsAdmin = true;
  view.rerender(<MemoryRouter><NotificationSettings /></MemoryRouter>);
  expect(screen.queryByText(note)).not.toBeInTheDocument();
});
