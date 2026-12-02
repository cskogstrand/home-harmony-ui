import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, LoaderCircle, Maximize2, Disc3, Link2, Music2, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, SlidersHorizontal, Speaker, Square, Timer, Volume2, VolumeX } from "lucide-react";
import type { Entity, EntityAction } from "@/types/api";
import { useApp } from "@/contexts/AppContext";
import { useI18n } from "@/hooks/use-i18n";
import { available, numberValue, stringValues, supportsAction } from "@/lib/ha-model";
import { SONOS_CONFIRM_MS, groupVolume, groupVolumeChanges, mediaTime, playbackPosition, sonosConfirmation, sonosGroup, volumePercent, volumesConfirmed, type SonosConfirm, type VolumeChange } from "@/lib/sonos";
import { Button } from "@/components/ui/button";
import { Range } from "@/components/devices/CardControls";
import { DeviceControl } from "@/components/devices/DeviceControl";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { SonosLibrary, type SonosCall, type SonosRun } from "@/components/sonos/SonosLibrary";
import { MessageError, type Message } from "@/lib/i18n";
import "@/pages/sonos.css";

type Feedback = { playerId: string; message: Message };
type Pending = Record<string, true>;
const messageOf = (error: unknown): Message => error instanceof MessageError ? { key: error.key, values: error.values } : error instanceof Error ? error.message : "The action could not be completed. Try again.";

/**
 * Tracks each pressed control on its own: it spins and stays disabled until Home Assistant reports the
 * command's result, while every other control stays usable. Commands to one speaker run one at a time,
 * because Home Assistant accepts a single pending command per entity.
 */
function useSonosCommands(players: Entity[], playerId: string, online: boolean) {
  const { command } = useApp();
  const [pending, setPending] = useState<Pending>({});
  const [targets, setTargets] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState<Feedback>();
  const [revision, setRevision] = useState(0);
  const reported = useRef(players);
  const active = useRef(new Set<string>());
  const waits = useRef(new Map<string, { confirm: SonosConfirm; timer: number }>());
  const queuedVolumes = useRef(new Map<string, VolumeChange[] | undefined>());
  const chains = useRef(new Map<string, Promise<unknown>>());
  const finish = useCallback((key: string, failure?: Feedback) => {
    window.clearTimeout(waits.current.get(key)?.timer);
    waits.current.delete(key); active.current.delete(key);
    setPending(({ [key]: _, ...rest }) => rest);
    setTargets(({ [key]: _, ...rest }) => rest);
    if (failure) setFeedback(failure);
  }, []);
  useLayoutEffect(() => {
    reported.current = players;
    for (const [key, wait] of waits.current) if (wait.confirm(players)) finish(key);
  });
  useEffect(() => {
    const pendingWaits = waits.current;
    return () => { for (const wait of pendingWaits.values()) window.clearTimeout(wait.timer); };
  }, []);
  const begin = (key: string) => { active.current.add(key); setPending(value => ({ ...value, [key]: true })); setFeedback(undefined); };
  // The reported state may already show the result when the command returns.
  const confirm = (key: string, confirmed: SonosConfirm | undefined, failurePlayerId: string) => {
    if (!confirmed || confirmed(reported.current)) { finish(key); return; }
    waits.current.set(key, { confirm: confirmed, timer: window.setTimeout(() => finish(key, { playerId: failurePlayerId, message: "The speakers have not reported the change yet. Check the player before trying again." }), SONOS_CONFIRM_MS) });
  };
  const call: SonosCall = (...args) => {
    const [entityId] = args;
    const next = (chains.current.get(entityId) ?? Promise.resolve()).catch(() => undefined).then(() => command(...args));
    chains.current.set(entityId, next);
    return next;
  };
  const run: SonosRun = async (work, key, confirmed) => {
    if (active.current.has(key) || !online) return false;
    const failurePlayerId = playerId;
    begin(key);
    try { await work(); }
    catch (error) { finish(key, { playerId: failurePlayerId, message: messageOf(error) }); return false; }
    setRevision(value => value + 1);
    confirm(key, confirmed, failurePlayerId);
    return true;
  };
  // Volume stays adjustable while it is pending, so a wrong level can be corrected at once: the newest
  // target replaces any not yet sent, and the control settles when the speakers report the last one.
  const setVolume = async (key: string, changes: VolumeChange[], shown: number) => {
    if (!online || !changes.length) return;
    setTargets(value => ({ ...value, [key]: shown }));
    if (queuedVolumes.current.has(key)) { queuedVolumes.current.set(key, changes); return; }
    const failurePlayerId = playerId;
    window.clearTimeout(waits.current.get(key)?.timer);
    waits.current.delete(key);
    begin(key);
    let next: VolumeChange[] | undefined = changes, sent = changes;
    while (next) {
      sent = next;
      queuedVolumes.current.set(key, undefined);
      const results = await Promise.allSettled(sent.map(change => call(change.entityId, "volume_set", change.volume)));
      const failed = results.find(result => result.status === "rejected");
      if (failed) {
        queuedVolumes.current.delete(key);
        finish(key, { playerId: failurePlayerId, message: sent.length > 1 ? "Some speakers did not respond. Check each room’s reported volume before trying again." : messageOf(failed.reason) });
        return;
      }
      next = queuedVolumes.current.get(key);
    }
    queuedVolumes.current.delete(key);
    confirm(key, volumesConfirmed(sent), failurePlayerId);
  };
  return { pending, targets, feedback, revision, call, run, setVolume, busy: Object.keys(pending).length > 0 };
}

export function SonosSession({ selected, players, selectPlayer, roomPicker, expanded = false, onExpandedChange }: { selected: Entity; players: Entity[]; selectPlayer: (id: string) => void; roomPicker?: ReactNode; expanded?: boolean; onExpandedChange?: (open: boolean) => void }) {
  const { homeOnline, services, currentHome } = useApp();
  const { message: t } = useI18n();
  const { coordinator, members } = sonosGroup(selected, players);
  const { pending, targets, feedback, revision, call, run, setVolume, busy } = useSonosCommands(players, selected.entityId, homeOnline);
  const modalRooms = useRef<HTMLDivElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const error = feedback?.playerId === selected.entityId ? feedback.message : "";
  const blocked = !homeOnline || !coordinator || !available(coordinator);
  const send = (action: EntityAction, value?: unknown, key = `${coordinator?.entityId}:${action}`) => { if (coordinator) void run(() => call(coordinator.entityId, action, value), key, sonosConfirmation(coordinator, action, value)); };
  const volumeMembers = members.filter(member => available(member) && volumePercent(member) !== undefined && supportsAction(member, "volume_set", services));
  const volumeKey = `group-volume:${coordinator?.entityId}`;
  // Each room keeps the offset it had when this adjustment began, so repeated changes preserve the group's balance.
  const volumeBase = useRef<Entity[]>([]);
  const changeVolumes = (target: number) => {
    if (!pending[volumeKey]) volumeBase.current = volumeMembers;
    void setVolume(volumeKey, groupVolumeChanges(volumeBase.current, target), target);
  };
  const settings = selected.device && currentHome.entities.filter(entity => entity.device?.id === selected.device.id && entity.integration === "sonos" && ["number", "switch", "select"].includes(entity.domain));
  const sourceAttributes = (coordinator ?? selected).attributes;
  const sources = stringValues(sourceAttributes.source_list);
  const source = typeof sourceAttributes.source === "string" ? sourceAttributes.source : "";
  const feedbackMessages = <>
    {error && <p className="sonos-feedback" role="alert">{t(error)}</p>}
    <div className="sr-only" role="status">{busy ? t("Sending to your speakers…") : ""}</div>
    {!homeOnline && <p className="sonos-feedback" role="status">{t("Speakers are offline. Controls will return when Home Assistant reconnects.")}</p>}
    {!coordinator && <p className="sonos-feedback" role="status">{t("The group coordinator is unavailable. Select another room or check the group in Sonos.")}</p>}
  </>;
  const volume = <div className="sonos-group-volume">
    {pending[volumeKey] ? <LoaderCircle size={22} className="motion-safe:animate-spin" aria-hidden="true" /> : <Volume2 size={22} aria-hidden="true" />}
    <Range label={members.length > 1 ? "Group volume" : "Volume"} value={targets[volumeKey] ?? groupVolume(volumeMembers)} disabled={blocked || !volumeMembers.length} commitOnly set={changeVolumes} />
  </div>;
  const player = <>
    {feedbackMessages}
    <section className={`sonos-player${roomPicker ? "" : " glass-surface"}`} aria-label={t("Now playing")} aria-busy={busy}>
      <SonosPlayer key={coordinator?.entityId ?? selected.entityId} player={coordinator ?? selected} members={members} disabled={blocked} pending={pending} send={send}>
        {volume}
      </SonosPlayer>
      <div className="sonos-player-actions">
        <SonosLibrary player={coordinator ?? selected} destination={members.map(member => member.name).join(" + ")} disabled={blocked} pending={pending} commandError={error} run={run} call={call} revision={revision} onChangeRoom={roomPicker ? () => modalRooms.current?.querySelector("button")?.focus() : undefined} />
        <SonosRooms key={selected.entityId} players={players} selected={selected} coordinator={coordinator} members={members} disabled={blocked} pending={pending} targets={targets} error={error} run={run} call={call} setVolume={setVolume} />
        <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
          <DialogTrigger asChild><Button variant="ghost"><SlidersHorizontal size={19} aria-hidden="true" />{t("Speaker settings")}</Button></DialogTrigger>
          <DialogContent className="sonos-controls-dialog" aria-busy={busy}>
            <DialogHeader><DialogTitle>{t("Speaker settings")}</DialogTitle><DialogDescription>{selected.name} · {t("Sound, night mode and hardware controls reported by this speaker.")}</DialogDescription></DialogHeader>
            <div className="sonos-controls-body">
              {error && <p className="sonos-feedback" role="alert">{t(error)}</p>}
              {members.length > 1 && <label className="sonos-source"><span>{t("Speaker")}</span><select value={selected.entityId} onChange={event => selectPlayer(event.target.value)}>{members.map(member => <option key={member.entityId} value={member.entityId}>{member.name}</option>)}</select></label>}
              {sources.length > 0 && <label className="sonos-source"><span><Music2 size={17} aria-hidden="true" />{t("Source")}</span><select value={source} aria-busy={pending[`${coordinator?.entityId}:select_source`] || undefined} disabled={blocked || !coordinator || !supportsAction(coordinator, "select_source", services) || !!pending[`${coordinator.entityId}:select_source`]} onChange={event => send("select_source", event.target.value)}>{!sources.includes(source) && <option value={source} disabled>{source || t("Choose a source")}</option>}{sources.map(value => <option key={value}>{value}</option>)}</select></label>}
              <div className="sonos-settings-grid">{settings?.length ? settings.map(entity => <div key={entity.entityId}><h3>{entity.name}</h3><DeviceControl entity={entity} /></div>) : <p>{t("No extra controls are enabled for this speaker. Enable its sound settings in Home Assistant to show them here.")}</p>}</div>
              {coordinator && (supportsAction(coordinator, "set_sleep_timer", services) || supportsAction(coordinator, "clear_sleep_timer", services)) && <div className="sonos-sleep"><h3><Timer size={18} aria-hidden="true" />{t("Sleep timer")}</h3>
                <div className="sonos-inline-actions">{supportsAction(coordinator, "set_sleep_timer", services) && [15, 30, 60, 90].map(minutes => <Button key={minutes} variant="outline" disabled={blocked} loading={!!pending[`${coordinator.entityId}:sleep:${minutes}`]} onClick={() => send("set_sleep_timer", minutes * 60, `${coordinator.entityId}:sleep:${minutes}`)}>{t("{minutes} min", { minutes })}</Button>)}
                  {supportsAction(coordinator, "clear_sleep_timer", services) && <Button variant="ghost" disabled={blocked} loading={!!pending[`${coordinator.entityId}:clear_sleep_timer`]} onClick={() => send("clear_sleep_timer")}>{t("Cancel timer")}</Button>}
                </div><p className="sonos-caption">{t("The timer applies to the playing group. Its remaining time is managed by Sonos.")}</p>
              </div>}
            </div>
            <DialogFooter><Button variant="outline" onClick={() => setSettingsOpen(false)}>{t("Done")}</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </section>
  </>;
  if (!roomPicker) return player;
  return <Dialog open={expanded} onOpenChange={onExpandedChange}>
    <section className="sonos-mini glass-surface" aria-label={t("Sonos mini player")} aria-busy={busy}>
      <SonosPlayer compact player={coordinator ?? selected} members={members} disabled={blocked} pending={pending} send={send} roomPicker={roomPicker}>
        {volume}
        <DialogTrigger asChild><Button className="sonos-mini-expand" variant="ghost" size="icon" aria-label={t("Open full player")} title={t("Open full player")}><Maximize2 size={20} aria-hidden="true" /></Button></DialogTrigger>
      </SonosPlayer>
      {!expanded && feedbackMessages}
    </section>
    <DialogContent className="sonos-expanded sonos-page">
      <DialogHeader><DialogTitle>{t("Sonos player")}</DialogTitle><DialogDescription className="sr-only">{t("Now playing")}</DialogDescription></DialogHeader>
      <div ref={modalRooms}>{roomPicker}</div>
      <div className="sonos-expanded-body">{player}</div>
    </DialogContent>
  </Dialog>;
}

function SonosPlayer({ player, members, disabled, pending, send, children, compact = false, roomPicker }: { compact?: boolean; roomPicker?: ReactNode; player: Entity; members: Entity[]; disabled: boolean; pending: Pending; send: (action: EntityAction, value?: unknown) => void; children: ReactNode }) {
  const { services } = useApp();
  const { message: t } = useI18n();
  const [now, setNow] = useState(Date.now());
  const [failedArt, setFailedArt] = useState("");
  useEffect(() => {
    if (compact || disabled || player.state !== "playing") return;
    const timer = window.setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 1000);
    return () => window.clearInterval(timer);
  }, [compact, disabled, player.state]);
  const supports = (action: EntityAction) => supportsAction(player, action, services);
  const waiting = (...actions: EntityAction[]) => actions.some(action => pending[`${player.entityId}:${action}`]);
  const a = player.attributes;
  const title = typeof a.media_title === "string" && a.media_title ? a.media_title : t("A little quiet, for now");
  const subtitle = [a.media_artist, a.media_album_name].filter(value => typeof value === "string" && value).join(" · ");
  const art = typeof a.entity_picture === "string" ? `/api/media_player_proxy/${encodeURIComponent(player.entityId)}?media=${encodeURIComponent(String(a.media_content_id ?? a.media_title ?? ""))}` : "";
  const position = playbackPosition(player, disabled ? Date.parse(player.lastUpdated ?? "") || now : now);
  const duration = numberValue(a.media_duration);
  const playing = player.state === "playing";
  const playbackAction = playing ? supports("media_pause") ? "media_pause" : "media_stop" : "media_play";
  const PlaybackIcon = playing ? playbackAction === "media_pause" ? Pause : Square : Play;
  const repeat = typeof a.repeat === "string" ? a.repeat : "off";
  return <>
    <div className={compact ? "sonos-mini-main" : "sonos-player-main"}>
      <div className="sonos-artwork">{art && failedArt !== art ? <img src={art} alt={t("Album artwork")} onError={() => setFailedArt(art)} /> : <div className="sonos-artwork-empty"><Disc3 size={64} strokeWidth={1} aria-hidden="true" /></div>}</div>
      <div className="sonos-track">
        <div className="sonos-track-info">{!compact && <div className="sonos-playing-in"><Speaker size={16} aria-hidden="true" /><span>{members.map(member => member.name).join(" + ")}</span></div>}
        <h2>{title}</h2><p className="sonos-artist">{subtitle || t("Choose something from your music library.")}</p>
        {!compact && typeof a.media_playlist === "string" && <p className="sonos-caption">{a.media_playlist}</p>}</div>
        {compact && roomPicker}
        {!compact && (duration && duration > 0 && position !== undefined ? <div className="sonos-progress"><Range label="Track position" ariaLabel={t("Track position")} value={Math.floor(position)} min={0} max={duration} unit=" s" commitOnly disabled={disabled || !supports("media_seek")} set={value => send("media_seek", value)} /><div aria-hidden="true"><span>{mediaTime(position)}</span><span>{mediaTime(duration)}</span></div></div> : <p className="sonos-caption sonos-live">{typeof a.media_channel === "string" ? a.media_channel : ""}</p>)}
        <div className="sonos-transport" role="group" aria-label={t("Playback controls")}>
          {!compact && <Button variant="ghost" size="icon" aria-label={t("Shuffle")} title={t("Shuffle")} aria-pressed={a.shuffle === true} loading={waiting("shuffle_set")} disabled={disabled || !supports("shuffle_set")} onClick={() => send("shuffle_set", a.shuffle !== true)}><Shuffle size={20} /></Button>}
          <Button variant="ghost" size="icon" aria-label={t("Previous track")} title={t("Previous track")} loading={waiting("media_previous_track")} disabled={disabled || !supports("media_previous_track")} onClick={() => send("media_previous_track")}><SkipBack size={25} fill="currentColor" /></Button>
          <Button className="sonos-play" size="icon" aria-label={t(playing ? playbackAction === "media_pause" ? "Pause" : "Stop" : "Play")} loading={waiting("media_play", "media_pause", "media_stop")} disabled={disabled || !supports(playbackAction)} onClick={() => send(playbackAction)}><PlaybackIcon size={28} fill="currentColor" /></Button>
          <Button variant="ghost" size="icon" aria-label={t("Next track")} title={t("Next track")} loading={waiting("media_next_track")} disabled={disabled || !supports("media_next_track")} onClick={() => send("media_next_track")}><SkipForward size={25} fill="currentColor" /></Button>
          {!compact && <Button variant="ghost" size="icon" aria-label={t("Repeat: {mode}", { mode: t(repeat === "one" ? "One track" : repeat === "all" ? "All tracks" : "Off") })} title={t("Repeat")} aria-pressed={repeat !== "off"} loading={waiting("repeat_set")} disabled={disabled || !supports("repeat_set")} onClick={() => send("repeat_set", repeat === "off" ? "all" : repeat === "all" ? "one" : "off")}>{repeat === "one" ? <Repeat1 size={20} /> : <Repeat size={20} />}</Button>}
        </div>
        {children}
      </div>
    </div>
  </>;
}

function SonosRooms({ players, selected, coordinator, members, disabled, pending, targets, error, run, call, setVolume }: { players: Entity[]; selected: Entity; coordinator?: Entity; members: Entity[]; disabled: boolean; pending: Pending; targets: Record<string, number>; error: Message; run: SonosRun; call: SonosCall; setVolume: (key: string, changes: VolumeChange[], shown: number) => Promise<void> }) {
  const { services, commands, homeOnline } = useApp();
  const { message: t } = useI18n();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const [originalGroup, setOriginalGroup] = useState("");
  const memberIds = members.map(member => member.entityId);
  const muteMembers = members.filter(member => available(member) && supportsAction(member, "volume_mute", services));
  const allMuted = muteMembers.length > 0 && muteMembers.every(member => member.attributes.is_volume_muted === true);
  const groupable = !!coordinator && supportsAction(coordinator, "join", services);
  const groupKey = `group:${coordinator?.entityId}`, muteGroupKey = `mute-group:${coordinator?.entityId}`;
  const groupChanged = draft.length !== memberIds.length || draft.some(id => !memberIds.includes(id));
  const apply = async () => {
    if (!coordinator) return;
    const removed = memberIds.filter(id => id !== coordinator.entityId && !draft.includes(id));
    const added = draft.filter(id => !memberIds.includes(id));
    const ok = await run(async () => {
      if (originalGroup !== memberIds.join(",")) throw new Error("The group changed. Close the editor and choose your rooms again.");
      // Stop on the first failure; Home Assistant's reported membership shows any partial result.
      for (const id of removed) await call(id, "unjoin");
      if (added.length) await call(coordinator.entityId, "join", added);
    }, groupKey);
    if (ok) setOpen(false);
  };
  return <Dialog open={open} onOpenChange={open => {
    if (pending[groupKey]) return;
    if (open) { setDraft(memberIds); setOriginalGroup(memberIds.join(",")); }
    setOpen(open);
  }}>
    <DialogTrigger asChild><Button variant="ghost"><Link2 size={19} aria-hidden="true" />{t("Group settings")}</Button></DialogTrigger>
      <DialogContent className="sonos-controls-dialog" aria-busy={!!pending[groupKey]}>
        <DialogHeader><DialogTitle>{t("Group settings")}</DialogTitle><DialogDescription>{t("Choose rooms to play together. Added rooms will switch to this group’s music.")}</DialogDescription></DialogHeader>
        <div className="sonos-controls-body">
        {error && <p className="sonos-feedback" role="alert">{t(error)}</p>}
        <section className="sonos-controls-section" aria-label={t("Room volumes")}><h3>{t("Room volumes")}</h3><div className="sonos-room-list">{members.map(member => <div className="sonos-room" key={member.entityId}>
      <div className="sonos-room-heading">{pending[`volume:${member.entityId}`] ? <LoaderCircle size={20} className="motion-safe:animate-spin" aria-hidden="true" /> : <Speaker size={20} aria-hidden="true" />}<strong>{member.name}</strong>{member.entityId === selected.entityId && <span className="sr-only">{t("Selected")}</span>}
        <Button variant="ghost" size="icon" aria-label={t(member.attributes.is_volume_muted === true ? "Unmute {name}" : "Mute {name}", { name: member.name })} title={t(member.attributes.is_volume_muted === true ? "Unmute" : "Mute")} aria-pressed={member.attributes.is_volume_muted === true} loading={!!pending[`mute:${member.entityId}`]} disabled={disabled || !available(member) || !supportsAction(member, "volume_mute", services)} onClick={() => { const muted = member.attributes.is_volume_muted !== true; void run(() => call(member.entityId, "volume_mute", muted), `mute:${member.entityId}`, sonosConfirmation(member, "volume_mute", muted)); }}>{member.attributes.is_volume_muted === true ? <VolumeX size={19} /> : <Volume2 size={19} />}</Button>
      </div>
      {available(member) ? <Range label="Volume" ariaLabel={t("Volume for {name}", { name: member.name })} value={targets[`volume:${member.entityId}`] ?? volumePercent(member)} commitOnly disabled={disabled || !supportsAction(member, "volume_set", services) || volumePercent(member) === undefined} set={value => { void setVolume(`volume:${member.entityId}`, [{ entityId: member.entityId, volume: value / 100 }], value); }} /> : <p className="sonos-caption">{t("Unavailable")}</p>}
    </div>)}</div>
      {!!muteMembers.length && <Button variant="ghost" disabled={disabled} loading={!!pending[muteGroupKey]} onClick={() => {
        const muted = !allMuted, confirmations = muteMembers.map(member => sonosConfirmation(member, "volume_mute", muted));
        void run(async () => {
          const results = await Promise.allSettled(muteMembers.map(member => call(member.entityId, "volume_mute", muted)));
          if (results.some(result => result.status === "rejected")) throw new Error("Some speakers did not respond. Check each room’s mute setting before trying again.");
        }, muteGroupKey, reported => confirmations.every(confirmed => confirmed?.(reported)));
      }}>{allMuted ? <Volume2 size={17} /> : <VolumeX size={17} />}{t(allMuted ? "Unmute group" : "Mute group")}</Button>}
    </section><section className="sonos-controls-section" aria-label={t("Rooms in group")}><h3>{t("Rooms in group")}</h3><div className="sonos-group-editor">
      <Button variant="ghost" disabled={disabled || !groupable} onClick={() => setDraft([...new Set([...memberIds, ...players.filter(player => available(player) && supportsAction(player, "join", services)).map(player => player.entityId)])])}>{t("Select all available rooms")}</Button>
      {players.map(player => <label key={player.entityId}><Checkbox checked={draft.includes(player.entityId)} disabled={disabled || !groupable || player.entityId === coordinator?.entityId || !available(player) || !supportsAction(player, memberIds.includes(player.entityId) ? "unjoin" : "join", services) || !!commands[player.entityId]?.pending} onCheckedChange={checked => setDraft(ids => checked ? [...ids, player.entityId] : ids.filter(id => id !== player.entityId))} /><span>{player.name}{player.entityId === coordinator?.entityId && <small>{t("Plays this group’s music")}</small>}{!available(player) && <small>{t("Unavailable")}</small>}</span></label>)}
    </div></section></div>
        <DialogFooter><Button variant="ghost" disabled={!!pending[groupKey]} onClick={() => setOpen(false)}>{t(groupChanged ? "Cancel" : "Done")}</Button><Button loading={!!pending[groupKey]} disabled={disabled || !homeOnline || !groupable || !groupChanged} onClick={() => { void apply(); }}><Check size={17} />{t("Apply group")}</Button></DialogFooter>
      </DialogContent>
  </Dialog>;
}
