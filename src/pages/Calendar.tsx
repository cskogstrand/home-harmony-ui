import { NotificationList } from "@/components/NotificationCenter";
import { calendarRange, moveCalendarDate, uniqueCalendarPlans, type CalendarView } from "@/lib/family-calendar";
import { useCalendarPlans } from "@/hooks/use-calendar-plans";
import { useI18n } from "@/hooks/use-i18n";
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarCheck, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useApp } from "@/contexts/AppContext";
import { useFamily, isPlannerDate, isWeekend, weekStart, weekNumber, addDays, type FamilyEvent, type MemberId } from "@/contexts/FamilyContext";
import { PageHeading, MemberAvatar, EventButton, EventEditor } from "@/components/FamilyPlanner";
import { CalendarViewControls, FamilyWeekGrid, HomeAssistantCalendar } from "@/components/FamilyCalendar";
import { PlannerCardBackdrop, PlannerCardIcon } from "@/components/CardArtwork";
import { CalendarDay, CalendarMonth } from "@/components/CalendarViews";
import { WasteCollection } from "@/components/WasteCollection";
import { AvatarFilters } from "@/components/AvatarFilters";
import "./calendar.css";

const views = { month: "Month", week: "Week", day: "Day" } as const;
const previousLabels = { month: "Previous month", week: "Previous week", day: "Previous day" } as const;
const nextLabels = { month: "Next month", week: "Next week", day: "Next day" } as const;

export default function Calendar() {
  const { t, dateLabel } = useI18n();
  const { homeOnline, currentHome, connectionStarting } = useApp();
  const { today, calendar, calendarMembers, todoLists, wasteCalendarEntity } = useFamily();
  const [params, setParams] = useSearchParams();
  const selected = params.get("date"), selectedWeek = params.get("week"), selectedView = params.get("view");
  const validDate = isPlannerDate(selected) ? selected : null;
  // Phones open on the day: a seven-column week only fits there with sideways scrolling.
  const phone = window.matchMedia?.("(max-width: 699px)").matches;
  const view: CalendarView = selectedView === "month" || selectedView === "day" || selectedView === "week" ? selectedView : validDate || phone && !isPlannerDate(selectedWeek) ? "day" : "week";
  const date = validDate ?? (isPlannerDate(selectedWeek) ? selectedWeek : today);
  const { start, end } = calendarRange(date, view, isPlannerDate(selectedWeek) ? "today" : calendar.startDay);
  const data = useCalendarPlans(start, end);
  const { events, people: familyMembers } = data;
  const [selectedMember, setMember] = useState<MemberId | "all">("all");
  const member = familyMembers.some(m => m.id === selectedMember) ? selectedMember : "all";
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<FamilyEvent>();
  const [newPlan, setNewPlan] = useState<{ date: string; member: MemberId }>();
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpDate, setJumpDate] = useState(date);
  const openEvent = useCallback((event?: FamilyEvent) => { setEditing(event); setNewPlan(undefined); setEditorOpen(true); }, []);
  const addPlan = useCallback((date: string, person: MemberId) => { setEditing(undefined); setNewPlan({ date, member: person }); setEditorOpen(true); }, []);
  const navigate = useCallback((date: string, nextView = view) => setParams(previous => {
    const next = new URLSearchParams(previous);
    next.delete("week"); next.set("date", date); next.set("view", nextView);
    return next;
  }), [setParams, view]);
  const openDay = useCallback((day: string) => navigate(day, "day"), [navigate]);
  const visible = useMemo(() => events.filter(e => e.date >= start && e.date < end && (member === "all" || e.member === member)), [events, start, end, member]);
  const people = useMemo(() => familyMembers.filter(m => member === "all" || member === m.id), [familyMembers, member]);
  const calendars = Object.entries(calendarMembers).filter(([, id]) => people.some(person => person.id === id));
  const hasLists = Object.values(todoLists).some(list => list.kind !== "shopping" && people.some(person => person.id === list.member));
  const missing = calendars.some(([id]) => !currentHome.entities.some(entity => entity.preferenceId === id));
  const unavailable = !homeOnline ? t(connectionStarting ? "Loading plans…" : "Plans unavailable.") : !calendars.length && !hasLists ? t("No calendars or to-do lists selected")
    : data.loading ? t("Loading plans…") : data.errors.length || missing ? t("Some calendars or to-do lists could not be loaded.") : undefined;
  const period = view === "month" ? dateLabel(date, { month: "long", year: "numeric" }) : view === "day" ? dateLabel(date, { day: "numeric", month: "long", year: "numeric" })
    : `${dateLabel(start, { day: "numeric", month: "short" })} — ${dateLabel(addDays(end, -1), { day: "numeric", month: "short", year: "numeric" })}`;
  // Narrow toolbars at large text show a shorter period (days and weeks without the year); the button's name keeps the full one.
  const shortPeriod = view === "month" ? dateLabel(date, { month: "short", year: "numeric" }) : view === "day" ? dateLabel(date, { day: "numeric", month: "short" })
    : `${dateLabel(start, { day: "numeric", month: "short" })} – ${dateLabel(addDays(end, -1), { day: "numeric", month: "short" })}`;

  return <div className="planner-page calendar-page">
    <PageHeading title={t("Calendar")}><Button onClick={() => openEvent()}><Plus size={18} aria-hidden="true" />{t("Add a plan")}</Button></PageHeading>
    <NotificationList compact />
    <section className="glow-panel calendar-toolbar" aria-label={t("Calendar navigation")}>
      <PlannerCardBackdrop kind="calendar" />
      <div className="calendar-navigation">
        <div className="calendar-date-navigation">
          <Button variant="ghost" size="icon" aria-label={t(previousLabels[view])} onClick={() => navigate(moveCalendarDate(date, view, -1))}><ChevronLeft /></Button>
          <Popover open={jumpOpen} onOpenChange={open => { setJumpDate(date); setJumpOpen(open); }}>
            <h2 className="calendar-period-heading" aria-label={period}><PopoverTrigger asChild><Button variant="ghost" className="calendar-period" aria-label={`${t("Jump to date")}: ${period}`}><PlannerCardIcon kind="calendar" /><span className="calendar-period-text" aria-hidden="true"><span className="calendar-period-long">{period}</span><span className="calendar-period-short">{shortPeriod}</span></span><span className="sr-only" aria-live="polite">{period}</span><ChevronDown size={16} aria-hidden="true" /></Button></PopoverTrigger></h2>
            <PopoverContent aria-label={t("Jump to date")}>
              <form className="planner-form" onSubmit={event => { event.preventDefault(); if (isPlannerDate(jumpDate)) { navigate(jumpDate); setJumpOpen(false); } }}>
                <label>{t("Jump to date")}<input type="date" required value={jumpDate} onChange={event => setJumpDate(event.target.value)} /></label>
                <Button type="submit" disabled={!isPlannerDate(jumpDate)}>{t("Go to date")}</Button>
              </form>
            </PopoverContent>
          </Popover>
          <Button variant="ghost" size="icon" aria-label={t(nextLabels[view])} onClick={() => navigate(moveCalendarDate(date, view, 1))}><ChevronRight /></Button>
        </div>
        <Button variant="ghost" className="calendar-today" onClick={() => navigate(today)}><CalendarCheck aria-hidden="true" />{t("Today")}</Button>
        <div className="calendar-segment calendar-view-switch" role="group" aria-label={t("Calendar view")}>
          {(Object.keys(views) as CalendarView[]).map(mode => <button key={mode} aria-pressed={view === mode} onClick={() => navigate(date, mode)}>{t(views[mode])}</button>)}
        </div>
      </div>
      <div className="calendar-filter-bar">
        <AvatarFilters label={t("Filter by person")} selected={member} onSelect={setMember} options={[
          { id: "all", label: t("All people") },
          ...familyMembers.map(m => ({ id: m.id, label: m.name, avatar: <MemberAvatar member={m.id} /> })),
        ]} />
        {view === "week" && <CalendarViewControls note={t("View and person filters apply to this screen only.")} onChange={change => {
          if (change.startDay) setParams({});
        }} />}
      </div>
      {view === "week" && calendar.view === "people" && <div className="week-ribbon">{Array.from({ length: 7 }, (_, i) => addDays(start, i)).map(day => <button key={day} className={day === today ? "today-outline" : ""} data-weekend={isWeekend(day) || undefined} onClick={() => openDay(day)} aria-label={dateLabel(day, { weekday: "long", day: "numeric", month: "long" })}><small className="calendar-week-number">{(day === start || day === weekStart(day)) && t("Week {value1}", { value1: weekNumber(day) })}</small><span>{dateLabel(day, { weekday: "short" })}</span><strong>{day.slice(-2)}</strong><i className={visible.some(e => e.date === day) ? "has-events" : ""} /></button>)}</div>}
      {(homeOnline || visible.length > 0 || view === "week" || view === "month") && <HomeAssistantCalendar data={data} hasVisiblePlans={!!visible.length} />}
      {homeOnline && !data.loading && !data.errors.length && unavailable && <p className="page-note" role="status">{unavailable}</p>}
      {homeOnline && !calendars.length && !hasLists && <Link className="text-link" to="/settings/calendars">{t("Choose calendars")}</Link>}
    </section>
    {view === "month" ? <CalendarMonth date={date} start={start} end={end} events={visible} unavailable={unavailable} onDay={openDay} onEdit={openEvent} /> :
      view === "day" ? <CalendarDay date={date} events={visible} unavailable={unavailable} onEdit={openEvent} /> :
      calendar.view === "week" ? <section className="glow-panel weekly-panel"><PlannerCardBackdrop kind="calendar" /><FamilyWeekGrid start={start} events={visible} members={people} onEdit={openEvent} onAdd={addPlan} onDay={openDay} /></section> :
        <div className="calendar-lanes">{people.map(person => {
          const personal = uniqueCalendarPlans(visible.filter(e => e.member === person.id));
          return <section className="glow-panel calendar-lane" style={{ "--member": person.color } as React.CSSProperties} key={person.id}><PlannerCardBackdrop kind="calendar" /><header><MemberAvatar member={person.id} /><div><h2>{person.name}</h2>{(homeOnline || personal.length > 0) && <p>{t(personal.length === 1 ? "{count} plan in these 7 days" : "{count} plans in these 7 days", { count: personal.length })}</p>}</div></header>
            {personal.map(event => <EventButton key={event.id} event={event} showDate onClick={() => openEvent(event)} />)}
            {homeOnline && !personal.length && <div className="empty-note"><CalendarDays size={25} aria-hidden="true" /><p>{unavailable || t("No plans yet.")}</p></div>}
          </section>;
        })}</div>}
    {wasteCalendarEntity && <WasteCollection days={90} />}
    <EventEditor open={editorOpen} onOpenChange={setEditorOpen} onSaved={data.refresh} event={editing} date={newPlan?.date ?? date} member={newPlan?.member ?? (member === "all" ? undefined : member)} />
  </div>;
}
