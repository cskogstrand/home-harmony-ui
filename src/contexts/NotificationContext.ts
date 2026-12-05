import { createContext, useContext } from "react";
import type { HomeNotification } from "@/lib/notifications";
import type { MessageKey } from "@/lib/i18n";
import type { RepairIssue } from "@/lib/ha-health";

/**
 * Why notification sources fail. `repair`: Home Assistant has an open repair for the source's integration (such as an
 * expired sign-in). `unavailable`: the integration reports its entities unavailable or did not load them. `not-found`:
 * the saved entity no longer exists. `read`: a calendar or event subscription failed. `sources` names the devices.
 */
export interface NotificationSourceIssue {
  key: string;
  kind: "repair" | "unavailable" | "not-found" | "read";
  repair?: RepairIssue;
  configEntryId?: string;
  rules: string[];
  sources: string[];
}

const defaults = {
  notifications: [] as HomeNotification[], errors: [] as string[],
  dismiss: (_id: string) => {}, camera: (_id: string, _open: boolean) => {}, retry: () => {},
};
/** `adminRules`: rules with a Home Assistant event trigger that only an administrator user may follow; they stay inactive. */
export const NotificationContext = createContext<typeof defaults & { statusMessage?: MessageKey; waitingRules?: string[]; adminRules?: string[]; sourceIssues?: NotificationSourceIssue[] }>(defaults);
export const useNotifications = () => useContext(NotificationContext);

export const NotificationDebugContext = createContext({
  previewStartedAt: undefined as number | undefined, setPreviewStartedAt: (_time: number | undefined) => {},
});
