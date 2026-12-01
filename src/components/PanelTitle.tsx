import { forwardRef, type HTMLAttributes } from "react";
import type { LucideIcon } from "lucide-react";
import type { PlannerArtwork, PlannerIcon as PlannerIconName } from "../../shared/configuration";
import { PlannerIcon } from "./ShoppingListIcon";
import { PlannerCardIcon } from "./CardArtwork";
import { cn } from "@/lib/utils";

type PanelTitleProps = HTMLAttributes<HTMLHeadingElement> & { icon: LucideIcon | PlannerIconName; artwork?: PlannerArtwork; as?: "h1" | "h2" | "h3" };

export const PanelTitle = forwardRef<HTMLHeadingElement, PanelTitleProps>(function PanelTitle({ icon: Icon, artwork, as: Heading = "h2", className, children, ...props }, ref) {
  // A planner icon name is the owner's own choice from the shared icon set, such as Today's pick.
  const icon = typeof Icon === "string" ? <PlannerIcon icon={Icon} className="panel-title-icon" strokeWidth={1.8} aria-hidden="true" />
    : <Icon className="panel-title-icon" strokeWidth={1.8} aria-hidden="true" />;
  return <Heading ref={ref} className={cn("panel-title", className)} {...props}>
    {artwork ? <PlannerCardIcon kind={artwork}>{icon}</PlannerCardIcon> : icon}
    <span>{children}</span>
  </Heading>;
});
