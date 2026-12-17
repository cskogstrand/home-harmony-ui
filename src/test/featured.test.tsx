import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { AppContext } from "@/contexts/AppContext";
import { FamilyContext } from "@/contexts/FamilyContext";
import { FeaturedToday } from "@/components/FeaturedToday";
import { FeaturedSettings } from "@/components/FeaturedSettings";
import { attributePaths, featuredImageSource, featuredLines, featuredPages } from "@/lib/featured";
import { emptyRegistries, mapHome } from "@/lib/ha-model";
import { emptyPlanner, type FeaturedOptions } from "../../shared/configuration";
import { state } from "./ha-fixtures";
import { restoreRealTimers } from "./timers";

// Fictional REST sensor shaped like a "today" API: the state is the name, the list sits in an attribute.
const pick = "sensor.example_pick";
const home = mapHome({
  [pick]: state(pick, "Winter Fizz", { entries: [{ name: "Winter Fizz", color: "Red", sugar: true, sweetened: "Ja", average: 7.3333, tags: ["new", "local"] }] }),
  "sensor.example_offline": state("sensor.example_offline", "unavailable"),
  "image.example_pick": state("image.example_pick", "2026-12-01T08:00:00+00:00"),
}, emptyRegistries, "home");
const entity = (attribute = "", yes = "", no = "") => ({ type: "entity" as const, entity: `home|${pick}`, attribute, yes, no });
const options: FeaturedOptions = {
  title: "Pick of the day", imageEntity: "home|image.example_pick", eachItem: false, moreImages: [], cropImage: true,
  fields: [
    { id: "lead", label: "", separator: " · ", parts: [entity()] },
    { id: "details", label: "Details", separator: " · ", parts: [entity("entries.0.color"), { type: "text", text: "Sugar:" }, entity("entries.0.sugar"), entity("entries.0.missing")] },
    { id: "sugar", label: "", separator: " · ", parts: [entity("entries.0.sugar", "With sugar", "Sugar-free"), entity("entries.0.sweetened", "Sweet", "")] },
    { id: "score", label: "Score", separator: " ", parts: [entity("entries.0.average"), { type: "text", text: "points" }] },
    { id: "offline", label: "Offline", separator: " · ", parts: [{ type: "entity", entity: "home|sensor.example_offline", attribute: "", yes: "", no: "" }] },
  ],
};

it("joins each line's entity states, attributes and free text, skipping parts without a value", () => {
  expect(featuredLines(options, home.entities, "nb")).toEqual([
    { id: "lead", label: "", value: "Winter Fizz" },
    { id: "details", label: "Details", value: "Red · Sugar: · Ja" },
    { id: "sugar", label: "", value: "With sugar · Sweet" },
    { id: "score", label: "Score", value: "7,33 points" },
  ]);
  expect(attributePaths(home.entities.find(item => item.entityId === pick)!.attributes)).toEqual(expect.arrayContaining(["entries.0.name", "entries.0.average", "entries.0.tags"]));
  expect(featuredImageSource(home.entities, "home|image.example_pick")).toMatch(/^\/api\/image_proxy\/image\.example_pick\?v=/);
  expect(featuredImageSource(home.entities, `home|${pick}`)).toBeUndefined();
});

function view(featuredOptions: FeaturedOptions, children: ReactNode, setDashboard = vi.fn(() => true)) {
  const dashboard = { ...emptyPlanner().dashboard, featured: true, featuredOptions };
  return render(<AppContext.Provider value={{ homeOnline: true, currentHome: home } as never}>
    <FamilyContext.Provider value={{ dashboard, setDashboard } as never}>{children}</FamilyContext.Provider>
  </AppContext.Provider>);
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("shows the owner's title, icon, picture and lines on Today, and hides when nothing has a value", () => {
  view({ ...options, icon: "christmas-soda" }, <FeaturedToday />);
  const card = screen.getByRole("region", { name: "Pick of the day" });
  expect(card.querySelector(".panel-title-icon")).toHaveClass("lucide-christmas-soda");
  expect(card.querySelector("img")).toHaveAttribute("src", expect.stringContaining("/api/image_proxy/image.example_pick"));
  expect(screen.getByText("Red · Sugar: · Yes")).toBeInTheDocument();
  expect(screen.queryByText("Offline")).toBeNull();
  // Only the unlabelled first line leads; a later unlabelled line reads as detail.
  expect(screen.getByText("Winter Fizz").parentElement).toHaveAttribute("data-lead");
  expect(screen.getByText("With sugar · Sweet").parentElement).not.toHaveAttribute("data-lead");
  // The picture opens full size, like camera and person pictures.
  fireEvent.click(screen.getByRole("button", { name: "Expand Pick of the day" }));
  const viewer = screen.getByRole("dialog", { name: "Pick of the day" });
  expect(viewer).toHaveClass("smart-media-dialog");
  expect(viewer.querySelector("img")).toHaveAttribute("src", expect.stringContaining("/api/image_proxy/image.example_pick"));
  cleanup();
  const { container } = view({ ...options, imageEntity: "", fields: options.fields.filter(field => field.id === "offline") }, <FeaturedToday />);
  expect(container).toBeEmptyDOMElement();
  cleanup();
  view({ title: "", imageEntity: "", eachItem: false, moreImages: [], cropImage: true, fields: [] }, <FeaturedToday />);
  expect(screen.getByRole("region", { name: "Today’s pick" })).toHaveTextContent("Choose entities and lines");
});

it("saves the edited card together and leaves out unchosen entities", () => {
  const setDashboard = vi.fn(() => true);
  view({ title: "", imageEntity: "", eachItem: false, moreImages: [], cropImage: true, fields: [] }, <FeaturedSettings disabled={false} />, setDashboard);
  fireEvent.change(screen.getByRole("textbox", { name: "Card title" }), { target: { value: "Pick of the day " } });
  fireEvent.click(screen.getByRole("button", { name: "Add line" }));
  fireEvent.click(screen.getByRole("button", { name: "Add entity" }));
  fireEvent.click(screen.getByRole("button", { name: "Add text" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Free text" }), { target: { value: "Hello" } });
  expect(setDashboard).not.toHaveBeenCalled();
  expect(screen.getByText("Hello", { selector: ".featured-line-preview" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save card" }));
  expect(setDashboard).toHaveBeenCalledWith({ featuredOptions: {
    title: "Pick of the day ", imageEntity: "", eachItem: false, moreImages: [], cropImage: true,
    fields: [{ id: expect.any(String), label: "", separator: " · ", parts: [{ type: "text", text: "Hello" }] }],
  } });
});

it("offers the entity's attributes with their current values, and keeps a saved one it does not report today", () => {
  const setDashboard = vi.fn(() => true);
  view({ ...options, fields: [{ id: "details", label: "Details", separator: " · ", parts: [entity("entries.1.color")] }] }, <FeaturedSettings disabled={false} />, setDashboard);
  const attribute = screen.getByRole("combobox", { name: "Attribute (optional)" });
  expect(attribute).toHaveValue("entries.1.color");
  const choices = [...(attribute as HTMLSelectElement).options].map(option => option.textContent);
  expect(choices).toEqual(expect.arrayContaining(["Entity state · Winter Fizz", "entries.0.color · Red", "entries.0.average · 7.33", "entries.1.color (not reported now)"]));
  expect(screen.queryByRole("textbox", { name: "Text for Yes" })).toBeNull();
  fireEvent.change(attribute, { target: { value: "entries.0.sugar" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Text for No" }), { target: { value: "Sugar-free" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Text for Yes" }), { target: { value: "With sugar" } });
  expect(screen.getByText("With sugar", { selector: ".featured-line-preview" })).toBeInTheDocument();
  fireEvent.change(attribute, { target: { value: "entries.0.color" } });
  expect(screen.getByText("Red", { selector: ".featured-line-preview" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Add attribute" }));
  const [, added] = screen.getAllByRole("combobox", { name: "Attribute (optional)" });
  fireEvent.change(added, { target: { value: "entries.0.average" } });
  expect(screen.getByText("Red · 7.33", { selector: ".featured-line-preview" })).toBeInTheDocument();
  // Parts swap places within their line.
  expect(screen.getByRole("button", { name: "Move Part 1 earlier" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Move Part 2 earlier" }));
  expect(screen.getByText("7.33 · Red", { selector: ".featured-line-preview" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Move Part 2 later" })).toBeDisabled();
});

const queue = "sensor.example_queue";
const queueHome = (entries: object[]) => mapHome({
  [queue]: state(queue, String(entries.length), { entries }),
  "image.example_one": state("image.example_one", "2026-12-01T08:00:00+00:00"),
  "image.example_three": state("image.example_three", "2026-12-01T08:00:00+00:00"),
}, emptyRegistries, "home");
const queueOptions: FeaturedOptions = {
  title: "To taste", eachItem: true, imageEntity: "home|image.example_one", moreImages: ["", "home|image.example_three"], cropImage: true,
  fields: [{ id: "lead", label: "", separator: " · ", parts: ["entries.0.name", "entries.0.color"].map(attribute => ({ type: "entity", entity: `home|${queue}`, attribute, yes: "", no: "" })) }],
};
const drinks = [{ name: "Winter Fizz", color: "Red" }, { name: "Snow Cola" }, { name: "Pine Pop", color: "Green" }];

it("makes one page per list item, each with its own lines and picture", () => {
  const pages = featuredPages(queueOptions, queueHome(drinks).entities, "en");
  expect(pages.map(page => page.lines[0].value)).toEqual(["Winter Fizz · Red", "Snow Cola", "Pine Pop · Green"]);
  expect(pages.map(page => page.image?.match(/image\.example_\w+/)?.[0])).toEqual(["image.example_one", undefined, "image.example_three"]);
  // An empty list has no pages, so the leftover picture does not keep the card up.
  expect(featuredPages(queueOptions, queueHome([]).entities, "en")).toEqual([]);
  // Switched off, the card keeps reading the chosen item only.
  expect(featuredPages({ ...queueOptions, eachItem: false }, queueHome(drinks).entities, "en")).toHaveLength(1);
});

it("loads each page's picture from a web address in the list, and chooses it once in the editor", () => {
  const linked = drinks.map((drink, index) => ({ ...drink, image: ["https://soda.example/one.jpg", null, "javascript:alert(1)"][index] }));
  const imageLink = { entity: `home|${queue}`, attribute: "entries.0.image" };
  expect(featuredPages({ ...queueOptions, imageLink }, queueHome(linked).entities, "en").map(page => page.image)).toEqual(["https://soda.example/one.jpg", undefined, undefined]);
  const setDashboard = vi.fn(() => true);
  const editor = (entries: object[], featuredOptions: FeaturedOptions) => render(<AppContext.Provider value={{ homeOnline: true, currentHome: queueHome(entries) } as never}>
    <FamilyContext.Provider value={{ dashboard: { ...emptyPlanner().dashboard, featuredOptions }, setDashboard } as never}><FeaturedSettings disabled={false} /></FamilyContext.Provider>
  </AppContext.Provider>);
  editor(linked, queueOptions);
  const choice = screen.getByRole("combobox", { name: /Image from an attribute/ });
  fireEvent.change(choice, { target: { value: `home|${queue} entries.0.image` } });
  expect(screen.queryByText("Image for page 1 (optional)")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save card" }));
  expect(setDashboard).toHaveBeenCalledWith({ featuredOptions: expect.objectContaining({ imageLink }) });
  cleanup();
  // An empty list keeps the saved choice.
  editor([], { ...queueOptions, imageLink });
  expect(screen.getByRole("combobox", { name: /Image from an attribute/ })).toHaveValue(`home|${queue} entries.0.image`);
});

it("fills the card from a chosen list sensor, and ticks add and remove lines", () => {
  const entries = [{ id: "a1", productId: "p1", name: "Winter Fizz", color: "", image: null, missing: [{ name: "Example" }] }, { id: "a2", name: "Snow Cola", color: "White", image: "https://soda.example/two.jpg" }];
  const setDashboard = vi.fn(() => true);
  render(<AppContext.Provider value={{ homeOnline: true, currentHome: queueHome(entries) } as never}>
    <FamilyContext.Provider value={{ dashboard: { ...emptyPlanner().dashboard, featuredOptions: { ...options, title: "To taste" } }, setDashboard } as never}><FeaturedSettings disabled={false} /></FamilyContext.Provider>
  </AppContext.Provider>);
  const details = screen.getByText("Lines and pictures").closest("details");
  expect(details).toHaveAttribute("open");
  fireEvent.click(screen.getByRole("button", { name: /Fill from a list/ }));
  // Only sensors that hold a list of items now are offered.
  expect(screen.getByText("1 matching entity")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`${queue}$`) }));
  expect(details).not.toHaveAttribute("open");
  // Ids, addresses and nested lists are not offered; an empty first value borrows the next item's.
  expect(screen.getAllByRole("checkbox").map(box => box.closest("label")?.textContent)).toEqual(["Name · Winter Fizz", "Color · White"]);
  expect(screen.getByRole("checkbox", { name: /Name/ })).toBeChecked();
  fireEvent.click(screen.getByRole("checkbox", { name: /Color/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save card" }));
  const line = (attribute: string, label: string) => ({ id: expect.any(String), label, separator: " · ", parts: [{ type: "entity", entity: `home|${queue}`, attribute, yes: "", no: "" }] });
  const saved = { title: "To taste", eachItem: true, imageEntity: "", moreImages: [], cropImage: true, imageLink: { entity: `home|${queue}`, attribute: "entries.0.image" } };
  expect(setDashboard).toHaveBeenLastCalledWith({ featuredOptions: { ...saved, fields: [line("entries.0.name", ""), line("entries.0.color", "Color")] } });
  fireEvent.click(screen.getByRole("checkbox", { name: /Color/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save card" }));
  expect(setDashboard).toHaveBeenLastCalledWith({ featuredOptions: { ...saved, fields: [line("entries.0.name", "")] } });
});

it("shows several pages as a carousel and a single page without one", () => {
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const card = (entries: object[]) => <AppContext.Provider value={{ homeOnline: true, currentHome: queueHome(entries) } as never}>
    <FamilyContext.Provider value={{ dashboard: { ...emptyPlanner().dashboard, featured: true, featuredOptions: queueOptions } } as never}><FeaturedToday /></FamilyContext.Provider>
  </AppContext.Provider>;
  const { container, rerender } = render(card(drinks));
  expect(screen.getByRole("region", { name: "Pages in To taste" })).toHaveTextContent("Page 1 of 3");
  expect(screen.getByRole("button", { name: "Expand Winter Fizz · Red" })).not.toHaveAttribute("tabindex", "-1");
  expect(screen.getByRole("button", { name: "Expand Pine Pop · Green", hidden: true })).toHaveAttribute("tabindex", "-1");
  rerender(card(drinks.slice(0, 1)));
  expect(screen.queryByRole("region", { name: "Pages in To taste" })).toBeNull();
  expect(screen.getByText("Winter Fizz · Red")).toBeInTheDocument();
  rerender(card([]));
  expect(container).toBeEmptyDOMElement();
});

it("adds a picture per page and drops blank ones at the end when saving", () => {
  const setDashboard = vi.fn(() => true);
  view({ ...queueOptions, eachItem: false, moreImages: [] }, <FeaturedSettings disabled={false} />, setDashboard);
  expect(screen.queryByRole("button", { name: "Add image" })).toBeNull();
  fireEvent.click(screen.getByRole("switch", { name: /One page per list item/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add image" }));
  expect(screen.getByText("Image for page 2 (optional)")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save card" }));
  expect(setDashboard).toHaveBeenCalledWith({ featuredOptions: expect.objectContaining({ eachItem: true, moreImages: [] }) });
});

it("hides a picture that fails to load and tries it again after five minutes", () => {
  vi.useFakeTimers();
  try {
    const { container } = view(options, <FeaturedToday />);
    fireEvent.error(container.querySelector("img"));
    expect(container.querySelector("img")).toBeNull();
    act(() => { vi.advanceTimersByTime(5 * 60_000); });
    expect(container.querySelector("img")).toBeInTheDocument();
  } finally { restoreRealTimers(); }
});
