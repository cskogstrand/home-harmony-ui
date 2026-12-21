import { MessageError, type Message } from "@/lib/i18n";
import { useI18n } from "@/hooks/use-i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, ChevronLeft, ChevronRight, Trash2, ImageOff, Maximize2, PencilOff, ListTodo, Tag, type LucideIcon } from "lucide-react";
import type { PlannerArtwork } from "../../shared/configuration";
import { PanelTitle } from "./PanelTitle";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { newPlanTimes, shiftedPlanEnd } from "@/lib/calendar-editor";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Carousel, CarouselContent, CarouselItem, CarouselPrevious, CarouselNext } from "@/components/ui/carousel";
import { useCarouselPage } from "@/hooks/use-carousel-page";
import { useFamily, newPlannerId, addDays, type FamilyEvent, type MemberId } from "@/contexts/FamilyContext";
import { useApp } from "@/contexts/AppContext";
import { available, calendarTimeInput, calendarTimeValue, supportsAction } from "@/lib/ha-model";
import { timetableImagePath } from "../../shared/timetables";
import { CalendarTimetable } from "./CalendarTimetable";
import { EntityPicker } from "./EntityPicker";
import { memberColorForeground } from "@/lib/member-colors";
import { EventDescription } from "./EventDescription";
import { isWasteCollected } from "@/lib/waste-collection";
import { WasteTypeIcons } from "./WasteCollection";
import { PlannerIcon } from "./ShoppingListIcon";

export function PageHeading({ context, title, description, children }: { context?: string; title: string; description?: string; children?: ReactNode }) {
  return <header className="page-heading"><div><h1>{title}</h1>{context && <p className="page-context">{context}</p>}{description && <p>{description}</p>}</div>{children}</header>;
}
export function MemberAvatar({ member, small = false }: { member: MemberId; small?: boolean }) {
  const { allMembers: members, memberName, memberColor } = useFamily();
  const person = members.find(m => m.id === member);
  const color = memberColor(member);
  return <Avatar className={`member-avatar ${small ? "small" : ""}`} style={{ background: color, color: memberColorForeground(color), border: `2px solid ${color}` }} aria-label={memberName(member)}>
    <AvatarImage src={person?.picture} alt="" className="object-cover" />
    <AvatarFallback className="bg-transparent">{person?.initials ?? "?"}</AvatarFallback>
  </Avatar>;
}
export function MemberOptions() {
  const { t } = useI18n();
  const { members } = useFamily();
  return <><option value="" disabled>{t(members.length ? "Choose a person" : "No people available.")}</option>{members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</>;
}
export function PanelHeading({ title, icon, artwork, to, label = "View all" }: { title: string; icon: LucideIcon; artwork?: PlannerArtwork; to?: string; label?: string }) {
  const { message } = useI18n();
  return <div className="panel-heading"><PanelTitle icon={icon} artwork={artwork}>{title}</PanelTitle>{to && <Link to={to} className="text-link">{message(label)}<ArrowUpRight size={17} aria-hidden="true" /></Link>}</div>;
}
/** Short labels from Home Assistant on an event, such as a locker room; nothing when the event has none. */
export function EventLabels({ labels }: { labels?: string[] }) {
  if (!labels?.length) return null;
  return <span className="event-labels">{labels.map(label => <span key={label} className="event-label"><Tag aria-hidden="true" />{label}</span>)}</span>;
}
export function EventButton({ event, onClick, showDate = false, showMember = false, hideMember = false, continuesBefore = false, continuesAfter = false }: { event: FamilyEvent; onClick: () => void; showDate?: boolean; showMember?: boolean; hideMember?: boolean; continuesBefore?: boolean; continuesAfter?: boolean }) {
  const { t, dateLabel, eventTimeLabel } = useI18n();
  const { memberName, memberColor, today, time } = useFamily();
  const span = event.calendarSpan;
  const dates = span && span.firstDay !== span.lastDay ? `${dateLabel(span.firstDay)} – ${dateLabel(span.lastDay)}` : dateLabel(event.date, { weekday: "short", day: "numeric" });
  const details = [!hideMember && (showMember || !event.location) && memberName(event.member), event.location].filter(Boolean).join(" · ");
  return <button type="button" className={`event-button press-feedback${continuesBefore ? " event-continues-before" : ""}${continuesAfter ? " event-continues-after" : ""}`} style={{ "--member": memberColor(event.member) } as React.CSSProperties} onClick={onClick}>
    <div className="event-title"><strong>{continuesBefore && <ChevronLeft size={13} aria-hidden="true" />}{event.title || (event.wasteCollection && t("Waste collection"))}{continuesAfter && <ChevronRight size={13} aria-hidden="true" />}</strong>{event.icon && <PlannerIcon icon={event.icon} size={16} aria-hidden="true" />}{event.todo && <ListTodo size={16} role="img" aria-label={t("Task")} />}{event.wasteCollection && <WasteTypeIcons title={event.title} size={16} />}</div>
    <div className="event-time"><span className={showDate ? undefined : "sr-only"}>{dates}</span> <time>{event.wasteCollection ? t(isWasteCollected(event.date, today, time) ? "Picked up today" : "Waste collection") : eventTimeLabel(event)}</time></div>
    <EventLabels labels={event.labels} />
    {details && <small>{details}</small>}
    {continuesBefore && <span className="sr-only">{t("Starts before this week.")}</span>}{continuesAfter && <span className="sr-only">{t("Ends after this week.")}</span>}
  </button>;
}
export function EventEditor({ open, onOpenChange, onSaved, event, date, member }: { open: boolean; onOpenChange: (open: boolean) => void; onSaved: () => void; event?: FamilyEvent; date?: string; member?: MemberId }) {
  const { t, message, dateLabel, eventTimeLabel } = useI18n();
  const { today, time, saveEvent, deleteEvent, memberName, members, calendarMembers, connectedPlanner } = useFamily();
  const defaultMember = member ?? members[0]?.id ?? "";
  const { haUrl, currentHome, homeOnline, services, command, commands } = useApp();
  const [draft, setDraft] = useState<FamilyEvent | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [calendarId, setCalendarId] = useState("");
  const [endDate, setEndDate] = useState("");
  const [endTime, setEndTime] = useState("17:00");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const busy = saving || deleting;
  const [error, setError] = useState<Message>("");
  const wasOpen = useRef(false);
  const source = event?.wasteCollection ? undefined : event?.calendarEvent;
  const editingRemote = !!event?.calendarId;
  useEffect(() => {
    if (open && !wasOpen.current) {
      const start = source && calendarTimeInput(source.start, currentHome.timeZone);
      const end = source && calendarTimeInput(source.end, currentHome.timeZone);
      const initial = newPlanTimes(date ?? today, today, time ?? "09:00");
      setDraft(event ? { ...event, ...(start && { date: start.slice(0, 10), time: start.slice(11) || "00:00" }) } : { id: newPlannerId(), title: "", date: initial.start.date, time: initial.start.time, member: defaultMember, location: "", note: "" });
      setConfirmDelete(false); setCalendarId(""); setEndDate(end ? event.allDay ? addDays(end, -1) : end.slice(0, 10) : event?.date ?? initial.end.date); setEndTime(end?.slice(11) || event?.endTime || (!event && haUrl ? initial.end.time : "")); setError("");
    }
    wasOpen.current = open;
  }, [open, event, source, date, today, time, defaultMember, currentHome.timeZone, haUrl]);
  const remote = editingRemote || connectedPlanner && !event;
  const calendars = currentHome.entities.filter(e => e.domain === "calendar" && calendarMembers[e.preferenceId] === draft?.member);
  const writable = calendars.filter(e => available(e) && supportsAction(e, "create_event", services));
  const calendar = editingRemote ? currentHome.entities.find(e => e.entityId === event.calendarId) : calendars.find(e => e.preferenceId === calendarId) ?? (!calendarId && writable.length === 1 ? writable[0] : undefined);
  const editingUnsupported = editingRemote && !!calendar && !supportsAction(calendar, "update_event", services);
  // ponytail: change individual occurrences; series edits/deletions need an explicit scope selector.
  const readOnlyReason = !editingRemote ? ""
    : event.wasteCollection ? t("Waste collections use the collection date only. Edit them in the source calendar.")
    : !calendar ? t("This calendar is no longer available in Home Assistant.")
    : editingUnsupported ? t("Home Assistant’s integration for this calendar does not support editing existing events. Edit them in the source calendar.")
    : !source?.uid ? t("Home Assistant did not provide the event ID needed to save changes. Edit this event in the source calendar.")
    : source.rrule && !source.recurrence_id ? t("Home Assistant did not identify this occurrence of the recurring event. Edit it in the source calendar.")
    : "";
  const readOnly = !!readOnlyReason;
  const deletable = !!event && !event.wasteCollection && (!editingRemote || !!calendar && supportsAction(calendar, "delete_event", services) && !!source?.uid && (!source.rrule || !!source.recurrence_id));
  const canDelete = deletable && !busy && (!editingRemote || homeOnline && available(calendar) && !commands[calendar.entityId]?.pending);
  const canSave = !!draft?.member && !busy && !confirmDelete && !readOnly && (!remote || homeOnline && !!calendar && available(calendar) && (editingRemote || writable.includes(calendar)) && !commands[calendar.entityId]?.pending);
  const moveStart = (date: string, time: string) => {
    const end = shiftedPlanEnd(draft.date, draft.allDay ? "00:00" : draft.time, endDate, draft.allDay ? "00:00" : endTime, date, draft.allDay ? "00:00" : time);
    if (end) { setEndDate(end.date); if (!draft.allDay) setEndTime(end.time); }
    setDraft({ ...draft, date, time });
  };
  const save = async () => {
    if (!draft?.title.trim() || !canSave) return;
    setError("");
    if (!remote) {
      if (endTime && endTime <= draft.time) { setError("End time must be after the start time."); return; }
      if (saveEvent({ ...draft, endTime: endTime || undefined })) onOpenChange(false); return;
    }
    if (draft.allDay ? endDate < draft.date : `${endDate}T${endTime}` <= `${draft.date}T${draft.time}`) { setError("End date and time must be after the start."); return; }
    setSaving(true);
    try {
      if (!draft.allDay) {
        calendarTimeValue(source?.start, `${draft.date}T${draft.time}`, currentHome.timeZone);
        calendarTimeValue(source?.end, `${endDate}T${endTime}`, currentHome.timeZone);
      }
      if (editingRemote) await command(calendar.entityId, "update_event", {
        uid: source.uid, ...(source.recurrence_id && { recurrence_id: source.recurrence_id }),
        event: {
          summary: draft.title, location: draft.location, description: draft.note,
          dtstart: calendarTimeValue(source.start, draft.allDay ? draft.date : `${draft.date}T${draft.time}`, currentHome.timeZone),
          dtend: calendarTimeValue(source.end, draft.allDay ? addDays(endDate, 1) : `${endDate}T${endTime}`, currentHome.timeZone),
        },
      });
      else await command(calendar.entityId, "create_event", {
        summary: draft.title, ...(draft.allDay ? { start_date: draft.date, end_date: addDays(endDate, 1) } : { start_date_time: `${draft.date}T${draft.time}:00`, end_date_time: `${endDate}T${endTime}:00` }),
        location: draft.location, description: draft.note,
      });
      onSaved();
      onOpenChange(false);
    } catch (error) { setError(error instanceof MessageError ? error : (error as Error).message); }
    finally { setSaving(false); }
  };
  const remove = async () => {
    if (!confirmDelete || !canDelete) return false;
    setError("");
    if (!editingRemote) { if (!deleteEvent(event.id)) return false; onOpenChange(false); return; }
    setDeleting(true);
    try {
      await command(calendar.entityId, "delete_event", { uid: source.uid, ...(source.recurrence_id && { recurrence_id: source.recurrence_id }) });
      onSaved();
      onOpenChange(false);
    }
    finally { setDeleting(false); }
  };
  if (event?.todo) return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent>
    <DialogHeader><DialogTitle>{event.title}</DialogTitle><DialogDescription>{t("Task")} · {memberName(event.member)}</DialogDescription></DialogHeader>
    <div className="dialog-form-body space-y-3 break-words"><p>{t("Due date")}: {dateLabel(event.date)}{!event.allDay && ` · ${event.time}`}</p>
      {event.note && <EventDescription value={event.note} />}
      <Link className="text-link" to={`/lists?${new URLSearchParams({ tab: event.todo.kind, list: event.todo.list })}`} onClick={() => onOpenChange(false)}>{t("Open to-do list")}</Link>
    </div>
  </DialogContent></Dialog>;
  const deleteButton = deletable && <Button type="button" variant="ghost" disabled={!canDelete || confirmDelete} onClick={() => { setError(""); setConfirmDelete(true); }}><Trash2 size={16} />{t("Delete")}</Button>;
  return <Dialog open={open} onOpenChange={value => { if (!busy) onOpenChange(value); }}><DialogContent>
    <DialogHeader><DialogTitle className={event?.wasteCollection ? "flex items-start gap-2" : undefined}>{event?.wasteCollection && <WasteTypeIcons title={event.title} />}{editingRemote ? event.title || (event.wasteCollection && t("Waste collection")) : event ? t("A moment in your week") : t("Make a little plan")}</DialogTitle><DialogDescription className={editingUnsupported && !event.wasteCollection ? "sr-only" : undefined}>{readOnlyReason || (remote ? t("Save to Home Assistant and its connected calendar. Times use {timeZone}.", { timeZone: currentHome.timeZone }) : t("Saved to the family calendar on this screen."))}</DialogDescription></DialogHeader>
    {readOnly ? <div className="dialog-form-body space-y-3 break-words"><p>{dateLabel(event.date)} · {event.wasteCollection ? t(isWasteCollected(event.date, today, time) ? "Picked up today" : "Waste collection") : eventTimeLabel(event)} · {memberName(event.member)}</p><EventLabels labels={event.labels} />{event.location && <p>{event.location}</p>}{event.note && <EventDescription value={event.note} />}<a className="text-link" href={`${haUrl}/calendar`} target="_blank" rel="noreferrer">{t("Open calendar in Home Assistant")}</a><div className="form-actions">{deleteButton}
      {editingUnsupported && !event.wasteCollection && <Popover><PopoverTrigger asChild><Button type="button" variant="ghost" size="icon" className="text-muted-foreground" aria-label={t("Editing unavailable")}><PencilOff size={18} aria-hidden="true" /></Button></PopoverTrigger>
        <PopoverContent side="top" align="end" className="max-w-[calc(100vw-2rem)] text-sm" aria-label={t("Editing unavailable")}>{readOnlyReason}</PopoverContent>
      </Popover>}
    </div></div> : draft && <form onSubmit={e => { e.preventDefault(); void save(); }}><fieldset className="planner-form" disabled={busy} aria-busy={busy}>
      <div className="planner-form dialog-form-body">
      {remote && !homeOnline && <p className="form-notice" role="status">{t("Connect to Home Assistant to save this plan.")} <Link className="text-link" to="/settings/connection">{t("Connection settings")}</Link></p>}
      {source?.recurrence_id && <p>{t("Only this occurrence will be changed.")}</p>}
      {!event && remote && <label className="settings-control-row">{t("All day")}<Switch checked={!!draft.allDay} onCheckedChange={allDay => { setDraft({ ...draft, allDay }); if (allDay) setEndDate(draft.date); else if (endDate === draft.date && endTime <= draft.time) setEndDate(addDays(draft.date, 1)); }} /></label>}
      {draft.allDay && <p>{t("All-day event. End date is the last day included.")}</p>}
      <label>{t("What’s happening?")}<input autoFocus required maxLength={editingRemote ? undefined : 100} value={draft.title} placeholder={t("Dinner with grandparents")} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
      <div className="form-row"><label>{t("Date")}<input type="date" required min="2000-01-01" max="2100-12-31" value={draft.date} onChange={e => moveStart(e.target.value, draft.time)} /></label>
        {!draft.allDay && <label>{t("Time")}<input type="time" required step={editingRemote ? 1 : 60} value={draft.time} onChange={e => moveStart(draft.date, e.target.value)} /></label>}</div>
      <div className="form-row">{remote && <label>{t("End date")}<input type="date" required min={draft.date} max="2100-12-31" value={endDate} onChange={e => setEndDate(e.target.value)} /></label>}{!draft.allDay && <label>{t("End time{value1}", { value1: remote ? "" : t(" (optional)") })}<input type="time" required={remote} step={editingRemote ? 1 : 60} value={endTime} onChange={e => setEndTime(e.target.value)} /></label>}</div>
      <label>{t("Who’s going?")}<select required disabled={editingRemote} value={draft.member} onChange={e => { setDraft({ ...draft, member: e.target.value as MemberId }); setCalendarId(""); setError(""); }}><MemberOptions />{draft.member && !members.some(m => m.id === draft.member) && <option value={draft.member}>{memberName(draft.member)}</option>}</select></label>
      {editingRemote && <><p>{t("Calendar: {value1}", { value1: calendar?.name })}</p><EventLabels labels={event?.labels} /></>}
      {remote && !editingRemote && <><EntityPicker label={t("Calendar")} placeholder={t("Choose a calendar")} entities={calendars} value={calendar?.preferenceId ?? ""} disabled={busy} disabledReason={entity => !writable.includes(entity) ? t("Read-only or unavailable") : ""} onChange={value => { setCalendarId(value); setError(""); }} />
        {homeOnline && !writable.length && <p role="status">{t("No writable calendar is available for {value1}. Assign a calendar that supports creating events in ", { value1: memberName(draft.member) })}<Link className="text-link" to="/settings/calendars">{t("Home settings")}</Link>.</p>}</>}
      {editingRemote && draft.note && <EventDescription value={draft.note} />}
      <details className="optional-fields"><summary>{t("Location and notes")}</summary><div className="planner-form"><label>{t("Where?")}<input maxLength={editingRemote ? undefined : 150} value={draft.location} placeholder={t("Add a place")} onChange={e => setDraft({ ...draft, location: e.target.value })} /></label>
      <label>{t("A little reminder")}<textarea maxLength={editingRemote ? undefined : 200} value={draft.note} placeholder={t("Who’s driving? What should we bring?")} onChange={e => setDraft({ ...draft, note: e.target.value })} /></label></div></details>
      </div>
      <div className="form-actions">{deleteButton}
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>{t("Cancel")}</Button><Button type="submit" disabled={!canSave}>{saving ? t("Saving…") : t("Save plan")}</Button></div>
    </fieldset></form>}
    {confirmDelete && <ConfirmDialog open onOpenChange={setConfirmDelete} title={t("Confirm event deletion")} description={editingRemote ? source.recurrence_id ? t("Remove only this occurrence of “{value1}” from {value2} and its source calendar? Other occurrences will stay.", { value1: event.title, value2: calendar?.name }) : t("Remove “{value1}” from {value2} and its source calendar? This cannot be undone.", { value1: event.title, value2: calendar?.name }) : t("Remove “{value1}” from the family calendar? This cannot be undone.", { value1: event.title })} cancelLabel={t("Keep event")} confirmLabel={t("Remove event")} pendingLabel={t("Deleting…")} destructive disabled={!canDelete} onConfirm={remove} />}
    {error && <p role="alert">{message(error)}</p>}
  </DialogContent></Dialog>;
}
function TimetableImage({ imageUrl, alt }: { imageUrl?: string; alt: string }) {
  const { t } = useI18n();
  const { storageRequest } = useApp();
  const { appearance } = useFamily();
  const privateImage = !!imageUrl && timetableImagePath.test(imageUrl);
  const selectedUrl = privateImage ? imageUrl.replace(/-dark\.svg$/, ".png") : imageUrl;
  const [loaded, setLoaded] = useState<{ url: string; src: string }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    setLoaded(undefined);
    if (!privateImage) return;
    let cancelled = false;
    let objectUrl: string;
    void storageRequest(selectedUrl).then(async response => {
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (!cancelled) { objectUrl = URL.createObjectURL(blob); setLoaded({ url: selectedUrl, src: objectUrl }); }
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [selectedUrl, privateImage, storageRequest]);
  const src = privateImage ? loaded?.url === selectedUrl ? loaded.src : undefined : selectedUrl;
  if (privateImage && !failed && !src) return <div className="image-unavailable" role="status"><p>{t("Loading timetable…")}</p></div>;
  return !imageUrl || failed ? <div className="image-unavailable" role="status"><ImageOff /><p>{imageUrl ? t("The timetable image couldn’t load.") : t("No timetable yet.")}</p>{privateImage ? <small>{t("Reconnect or reload to try again.")}</small> : <Link className={buttonVariants({ variant: "outline" })} to="/settings/timetables">{t(imageUrl ? "Check timetable settings" : "Add a timetable")}<ArrowUpRight aria-hidden="true" /></Link>}</div> :
    <img className={`timetable-image${privateImage && appearance.darkTimetables ? " timetable-image-dark" : ""}`} src={src} alt={alt} draggable={false} onError={() => setFailed(true)} />;
}
function TimetablePages({ child, startIndex = 0, onEnlarge }: { child: MemberId; startIndex?: number; onEnlarge?: (page: number) => void }) {
  const { t } = useI18n();
  const { timetables, memberName, timetableSettings } = useFamily();
  const pages = timetables[child] ?? [];
  const carousel = useRef<HTMLDivElement>(null);
  const { page, setApi } = useCarouselPage(carousel, startIndex);
  const renderPage = (url: string | undefined, index: number) => {
    const pageLabel = pages.length > 1 ? t(", page {page} of {total}", { page: index + 1, total: pages.length }) : "";
    const image = <TimetableImage imageUrl={url} alt={t(timetableSettings[child]?.education === "kindergarten" ? "{value1}’s kindergarten timetable{value2}" : "{value1}’s school timetable{value2}", { value1: memberName(child), value2: pageLabel })} />;
    return onEnlarge && url ? <button className="timetable-page" onClick={() => onEnlarge(index)} tabIndex={pages.length <= 1 || page === index ? 0 : -1} aria-label={t("Enlarge {value1}’s timetable{value2}", { value1: memberName(child), value2: pageLabel })}>{image}</button> : image;
  };
  if (pages.length <= 1) return renderPage(pages[0], 0);
  return <Carousel ref={carousel} tabIndex={0} className="timetable-carousel" aria-label={t("{value1}’s timetable pages", { value1: memberName(child) })} opts={{ startIndex }} setApi={setApi}>
    <CarouselContent className="timetable-pages">{pages.map((url, index) => <CarouselItem key={index} aria-label={t("Page {value1} of {value2}", { value1: index + 1, value2: pages.length })} aria-hidden={page !== index}>{renderPage(url, index)}</CarouselItem>)}</CarouselContent>
    <div className="timetable-controls"><CarouselPrevious className="static translate-y-0" aria-label={t("Previous timetable page")} /><span aria-live="polite" aria-atomic="true">{t("Page {value1} of {value2}", { value1: page + 1, value2: pages.length })}</span><CarouselNext className="static translate-y-0" aria-label={t("Next timetable page")} /></div>
  </Carousel>;
}
export function SchoolPreview({ child, dayView = false }: { child: MemberId; dayView?: boolean }) {
  const { t } = useI18n();
  const { memberName, connectedPlanner, timetableSettings } = useFamily();
  const [openPage, setOpenPage] = useState<number | null>(null);
  const opener = useRef<HTMLElement>(null);
  const enlarge = (page: number) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpenPage(page);
  };
  const settings = timetableSettings[child];
  const calendar = settings?.type === "calendar";
  return <><div className={`school-preview${calendar ? " school-preview-calendar" : ""}`}>
    <div><MemberAvatar member={child} small /><strong>{memberName(child)}</strong>{!connectedPlanner && ["emma", "leo"].includes(child) && <span>{child === "emma" ? t("Year 5") : t("Year 2")}</span>}<Maximize2 size={16} /></div>
    {calendar ? <><CalendarTimetable child={child} settings={settings} dayView={dayView} />{!dayView && <Button variant="outline" className="mt-3" onClick={() => enlarge(0)}><Maximize2 size={16} />{t("Expand timetable")}</Button>}</> : <TimetablePages child={child} onEnlarge={enlarge} />}
  </div><Dialog open={openPage !== null} onOpenChange={open => { if (!open) setOpenPage(null); }}><DialogContent className="timetable-dialog" onCloseAutoFocus={event => { if (opener.current?.isConnected) { event.preventDefault(); opener.current.focus({ preventScroll: true }); } }}><DialogHeader><DialogTitle>{t(settings?.education === "kindergarten" ? "{value1}’s kindergarten week" : "{value1}’s school week", { value1: memberName(child) })}</DialogTitle><DialogDescription>{calendar ? t("Live calendars from Home Assistant. Change sources in Settings → Timetables.") : t("Saved timetable pages. Update them in Settings → Timetables.")}</DialogDescription></DialogHeader>{calendar ? <div className="timetable-dialog-scroll"><CalendarTimetable child={child} settings={settings} /></div> : <TimetablePages child={child} startIndex={openPage ?? 0} />}</DialogContent></Dialog></>;
}
