import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { AppContext } from "@/contexts/AppContext";
import { FamilyContext } from "@/contexts/FamilyContext";
import { FeaturedToday } from "@/components/FeaturedToday";
import { FeaturedSettings } from "@/components/FeaturedSettings";
import { attributePaths, featuredImageSource, featuredLines } from "@/lib/featured";
import { emptyRegistries, mapHome } from "@/lib/ha-model";
import { emptyPlanner, type FeaturedOptions } from "../../shared/configuration";
import { state } from "./ha-fixtures";

// Fictional REST sensor shaped like a "today" API: the state is the name, the list sits in an attribute.
const pick = "sensor.example_pick";
const home = mapHome({
  [pick]: state(pick, "Winter Fizz", { entries: [{ name: "Winter Fizz", color: "Red", sugar: true, average: 7.3333, tags: ["new", "local"] }] }),
  "sensor.example_offline": state("sensor.example_offline", "unavailable"),
  "image.example_pick": state("image.example_pick", "2026-12-01T08:00:00+00:00"),
}, emptyRegistries, "home");
const entity = (attribute = "") => ({ type: "entity" as const, entity: `home|${pick}`, attribute });
const options: FeaturedOptions = {
  title: "Pick of the day", imageEntity: "home|image.example_pick",
  fields: [
    { id: "lead", label: "", separator: " · ", parts: [entity()] },
    { id: "details", label: "Details", separator: " · ", parts: [entity("entries.0.color"), { type: "text", text: "Sugar:" }, entity("entries.0.sugar"), entity("entries.0.missing")] },
    { id: "score", label: "Score", separator: " ", parts: [entity("entries.0.average"), { type: "text", text: "points" }] },
    { id: "offline", label: "Offline", separator: " · ", parts: [{ type: "entity", entity: "home|sensor.example_offline", attribute: "" }] },
  ],
};

it("joins each line's entity states, attributes and free text, skipping parts without a value", () => {
  expect(featuredLines(options, home.entities, "nb")).toEqual([
    { id: "lead", label: "", value: "Winter Fizz" },
    { id: "details", label: "Details", value: "Red · Sugar: · Ja" },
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
afterEach(cleanup);

it("shows the owner's title, picture and lines on Today, and hides when nothing has a value", () => {
  view(options, <FeaturedToday />);
  const card = screen.getByRole("region", { name: "Pick of the day" });
  expect(card.querySelector("img")).toHaveAttribute("src", expect.stringContaining("/api/image_proxy/image.example_pick"));
  expect(screen.getByText("Red · Sugar: · Yes")).toBeInTheDocument();
  expect(screen.queryByText("Offline")).toBeNull();
  cleanup();
  const { container } = view({ ...options, imageEntity: "", fields: [options.fields[3]] }, <FeaturedToday />);
  expect(container).toBeEmptyDOMElement();
  cleanup();
  view({ title: "", imageEntity: "", fields: [] }, <FeaturedToday />);
  expect(screen.getByRole("region", { name: "Today’s pick" })).toHaveTextContent("Choose entities and lines");
});

it("saves the edited card together and leaves out unchosen entities", () => {
  const setDashboard = vi.fn(() => true);
  view({ title: "", imageEntity: "", fields: [] }, <FeaturedSettings disabled={false} />, setDashboard);
  fireEvent.change(screen.getByRole("textbox", { name: "Card title" }), { target: { value: "Pick of the day " } });
  fireEvent.click(screen.getByRole("button", { name: "Add line" }));
  fireEvent.click(screen.getByRole("button", { name: "Add entity" }));
  fireEvent.click(screen.getByRole("button", { name: "Add text" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Free text" }), { target: { value: "Hello" } });
  expect(setDashboard).not.toHaveBeenCalled();
  expect(screen.getByText("Shows now: Hello")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save card" }));
  expect(setDashboard).toHaveBeenCalledWith({ featuredOptions: {
    title: "Pick of the day ", imageEntity: "",
    fields: [{ id: expect.any(String), label: "", separator: " · ", parts: [{ type: "text", text: "Hello" }] }],
  } });
});
