import type { HassEntities } from "home-assistant-js-websocket";

export interface AreaRegistryEntry { area_id: string; name: string; icon?: string | null }
export interface PhysicalDevice {
  id: string;
  identifiers?: [string, string][];
  area_id?: string | null;
  name?: string | null;
  name_by_user?: string | null;
  manufacturer?: string | null;
  model?: string | null;
  sw_version?: string | null;
  /** The device this one connects through, such as a printer's filament unit. */
  via_device_id?: string | null;
}
export interface EntityRegistryEntry {
  id: string;
  unique_id?: string;
  entity_id: string;
  platform?: string;
  config_entry_id?: string | null;
  area_id?: string | null;
  device_id?: string | null;
  name?: string | null;
  original_name?: string | null;
  translation_key?: string | null;
  disabled_by?: string | null;
  hidden_by?: string | null;
  entity_category?: string | null;
  /** Per-domain registry options, such as `sensor.display_precision`. */
  options?: Record<string, Record<string, unknown> | null> | null;
}
export interface Registries {
  areas: AreaRegistryEntry[];
  devices: PhysicalDevice[];
  entities: EntityRegistryEntry[];
}
// A controllable entity is not a physical device. Several entities may share device.id.
export interface Entity {
  entityId: string;
  uniqueId?: string;
  preferenceId: string;
  name: string;
  domain: string;
  integration?: string;
  /** The Home Assistant config entry (integration instance) that provides this entity, when registered. */
  configEntryId?: string;
  registryName?: string;
  category?: string | null;
  state: string;
  /** Home Assistant's translation of the current state in the dashboard language, when it has one. */
  stateLabel?: string;
  /** Home Assistant's word for what the entity is, in the dashboard language: its device class ("Speaker"), else its domain ("Media player"). */
  kindLabel?: string;
  /** Home Assistant's translations of this entity's states, by state, so a logged state reads like the current one. */
  stateLabels?: Readonly<Record<string, string>>;
  /** Decimals Home Assistant shows for this sensor: the user's display precision, else the integration's suggestion. */
  displayPrecision?: number;
  attributes: Record<string, unknown>;
  areaId: string;
  device?: PhysicalDevice;
  lastChanged?: string;
  lastUpdated?: string;
}
export interface Area { id: string; name: string; entities: Entity[] }
export interface Home {
  name: string;
  timeZone: string;
  temperatureUnit?: string;
  entities: Entity[];
  areas: Area[];
  devices: PhysicalDevice[];
}
export type EntityStates = HassEntities;
export type AlarmAction = "alarm_disarm" | "alarm_arm_home" | "alarm_arm_away" | "alarm_arm_night" | "alarm_arm_vacation" | "alarm_arm_custom_bypass" | "alarm_trigger";
export type TodoAction = "add_item" | "update_item" | "remove_item";
export type EntityAction = "turn_on" | "turn_off" | "brightness" | "rgb_color" | "color_temp_kelvin" | "white" | "effect"
  | "temperature" | "hvac_mode" | "set_fan_mode" | "set_preset_mode" | "set_swing_mode" | "set_humidity"
  | "open_cover" | "close_cover" | "stop_cover" | "position" | "tilt_position"
  | "media_play" | "media_pause" | "media_stop" | "media_previous_track" | "media_next_track" | "media_seek"
  | "volume_set" | "volume_mute" | "volume_up" | "volume_down" | "select_source" | "select_sound_mode" | "shuffle_set" | "repeat_set"
  | "play_media" | "clear_playlist" | "join" | "unjoin" | "play_queue" | "remove_from_queue" | "set_sleep_timer" | "clear_sleep_timer"
  | "set_percentage" | "oscillate" | "set_direction" | "set_mode" | "set_operation_mode" | "set_away_mode"
  | "start" | "pause" | "stop" | "return_to_base" | "locate" | "set_fan_speed" | "vacuum_clean_segment" | "start_mowing" | "dock"
  | "open_valve" | "close_valve" | "stop_valve" | "set_valve_position"
  | "set_value" | "select_option" | "increment" | "decrement" | "reset" | "cancel" | "finish" | "press" | "trigger"
  | "lock" | "unlock" | "create_event" | "update_event" | "delete_event" | AlarmAction | TodoAction;
export interface TodoItem { uid: string; summary: string; status: "needs_action" | "completed" | null; due?: string | null; description?: string | null }
export interface CalendarEvent {
  summary: string;
  start: string | { date: string } | { dateTime: string };
  end: string | { date: string } | { dateTime: string };
  location?: string | null;
  description?: string | null;
  uid?: string | null;
  recurrence_id?: string | null;
  rrule?: string | null;
}
