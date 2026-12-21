import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createI18n } from "@/lib/i18n";
import { EventButton, EventLabels } from "@/components/FamilyPlanner";
import type { FamilyEvent } from "@/contexts/FamilyContext";

vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => createI18n("en") }));
vi.mock("@/contexts/FamilyContext", async original => ({ ...await original<typeof import("@/contexts/FamilyContext")>(),
  useFamily: () => ({ memberName: () => "Person A", memberColor: () => "#88aacc", today: "2026-10-29", time: "12:00" }) }));
afterEach(cleanup);

const plan: FamilyEvent = { id: "practice", title: "Practice", member: "example", date: "2026-10-29", time: "15:30", endTime: "16:50", location: "Rink", note: "" };

it("shows each label on the plan and in its accessible name", () => {
  render(<EventButton event={{ ...plan, labels: ["Garderobe 1", "Bane 2"] }} onClick={() => {}} />);
  const button = screen.getByRole("button");
  expect(button).toHaveAccessibleName(expect.stringContaining("Garderobe 1"));
  expect([...button.querySelectorAll(".event-label")].map(label => label.textContent)).toEqual(["Garderobe 1", "Bane 2"]);
  expect(button.querySelector(".event-label svg")).toHaveAttribute("aria-hidden", "true");
});

it("renders nothing for a plan without labels", () => {
  const { container } = render(<><EventButton event={plan} onClick={() => {}} /><EventLabels labels={[]} /></>);
  expect(container.querySelector(".event-labels")).toBeNull();
});
