import { PlannerCardBackdrop } from "@/components/CardArtwork";
import { NotificationList } from "@/components/NotificationCenter";
import { PanelTitle } from "@/components/PanelTitle";
import { uniqueCalendarPlans } from "@/lib/family-calendar";
import { useCalendarPlans } from "@/hooks/use-calendar-plans";
import { useI18n } from "@/hooks/use-i18n";
import { Fragment, useCallback, useRef, useState, type ReactNode } from "react";
import { dashboardRows, type DashboardSection } from "../../shared/configuration";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { Link } from "react-router-dom";
import { ArrowUpRight, CalendarDays, CalendarClock, BookOpen, ChevronDown } from "lucide-react";
import { useFamily, addDays, isWeekend, weekNumber, weekStart, type FamilyEvent, type MemberId } from "@/contexts/FamilyContext";
import { EventEditor, EventButton, EventLabels, MemberAvatar, SchoolPreview } from "@/components/FamilyPlanner";
import { PlannerIcon } from "@/components/ShoppingListIcon";
import { EventDescription } from "@/components/EventDescription";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ListPanel } from "@/components/FamilyLists";
import { CalendarViewControls, FamilyWeekGrid, HomeAssistantCalendar } from "@/components/FamilyCalendar";
import { HomeFavorites, MorningSummary } from "@/components/HomePanels";
import { useSharedConfiguration } from "@/contexts/SharedConfigurationContext";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useApp } from "@/contexts/AppContext";
import { DashboardSettings } from "@/components/DashboardSettings";
import { FamilyDay } from "@/components/FamilyDay";
import { WeatherWidget } from "@/components/WeatherWidget";
import { WasteCollection } from "@/components/WasteCollection";
import { FeaturedToday } from "@/components/FeaturedToday";
import { HomeStatus } from "@/components/HomeStatus";
import { RecentActivity } from "@/components/ActivityFeed";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useWallFill } from "@/hooks/use-wall-fill";
import { wallQuery } from "@/lib/wall-fill";

export default function Dashboard() {
  const { t, dateLabel, eventTimeLabel } = useI18n();
  const { homeOnline, connectionStarting } = useApp();
  const { today, time, members, memberName, memberColor, connectedPlanner, hasTimetable, calendar, calendarStart: start, calendarMembers, todoLists, timetables, timetableEnabled, timetableSettings, homeEntities, selectedAlarm, dashboard } = useFamily();
  const shared = useSharedConfiguration();
  const needsSetup = shared?.state.loaded && !Object.keys(calendarMembers).length && !Object.keys(todoLists).length
    && !Object.values(timetables).some(pages => pages.length) && !Object.values(timetableEnabled).some(Boolean) && !Object.values(timetableSettings).some(settings => settings.type === "calendar") && homeEntities === undefined && !selectedAlarm;
  const weekEnd = addDays(start, 7);
  const planDays = dashboard.nextPlanDays === "auto" ? dashboard.showTomorrow ? 1 : 0 : dashboard.nextPlanDays;
  const planEnd = addDays(today, planDays + 1);
  const upcomingEnd = addDays(today, dashboard.nextPlan ? Math.max(7, planDays + 1) : dashboard.day && dashboard.showTomorrow ? 2 : 0);
  const data = useCalendarPlans(start, upcomingEnd > weekEnd ? upcomingEnd : weekEnd);
  const { events, people: familyMembers } = data;
  const schoolMembers = members.filter(m => hasTimetable(m.id));
  const [editing, setEditing] = useState<FamilyEvent>();
  const [editorOpen, setEditorOpen] = useState(false);
  const [newPlan, setNewPlan] = useState<{ date: string; member: MemberId }>();
  const openEvent = useCallback((event?: FamilyEvent) => { setEditing(event); setNewPlan(undefined); setEditorOpen(true); }, []);
  const addPlan = useCallback((date: string, member: MemberId) => { setEditing(undefined); setNewPlan({ date, member }); setEditorOpen(true); }, []);
  const upcoming = events.filter(e => `${e.date}${e.time}` >= `${today}${time}` || e.date === today && (e.allDay || e.continues));
  const next = upcoming.find(e => !e.allDay);
  const daysAway = next ? differenceInCalendarDays(parseISO(next.date), parseISO(today)) : 0;
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
  const minutesAway = next && daysAway === 0 ? minutes(next.time) - minutes(time) : undefined;
  const countdown = minutesAway === undefined ? daysAway === 1 ? t("Tomorrow") : t("In {count} days", { count: daysAway })
    : minutesAway <= 0 ? t("Now")
    : minutesAway < 60 ? t("In {minutes} min", { minutes: minutesAway })
    : minutesAway % 60 ? t("In {hours} h {minutes} min", { hours: Math.floor(minutesAway / 60), minutes: minutesAway % 60 })
    : t("In {hours} h", { hours: minutesAway / 60 });
  const quietDays = !data.loading && !data.errors.length && (!connectedPlanner || homeOnline)
    && !events.some(e => !e.allDay && e.date >= today && e.date < planEnd
      && (e.date > today || e.continues || (e.endTime ?? e.time) >= time));
  const weekEvents = events.filter(e => e.date >= start && e.date < weekEnd);
  const rows = dashboardRows(dashboard);
  // On the large wall, the chosen section grows down to the dock; its height comes from the rest of the board, not its own rows.
  const wall = useMediaQuery(wallQuery);
  const board = useRef<HTMLDivElement>(null);
  const fillHeight = useWallFill(board, wall && rows.some(row => row.fill));
  const fill = (key: DashboardSection) => dashboard.fill === key ? fillHeight : undefined;
  const quietSummary = t(planDays === 0 ? "No more timed plans today." : planDays === 1 ? "No more timed plans today or tomorrow." : "No more timed plans today or in the next {days} days.", { days: planDays });
  const sections: Record<DashboardSection, ReactNode> = {
    homeStatus: dashboard.homeStatus && <HomeStatus card />,
    morningSummary: dashboard.morningSummary && <MorningSummary />,
    wasteCollection: dashboard.wasteCollection && <WasteCollection />,
    nextPlan: dashboard.nextPlan && <Collapsible key={`${next?.id}:${dashboard.hideNextPlanDescription}`} defaultOpen={!dashboard.hideNextPlanDescription} asChild><section className="glow-panel next-chapter" aria-label={t("Next family plan")}>
      <PlannerCardBackdrop kind="nextPlan" />
      <div className="panel-heading"><PanelTitle artwork="nextPlan" icon={CalendarClock}>{t("Next family plan")}</PanelTitle>
        <Link className="text-link" to={`/calendar?date=${next?.date ?? today}&view=day`}>{t("Open calendar")}<ArrowUpRight size={16} aria-hidden="true" /></Link>
        {next?.note && <CollapsibleTrigger asChild><Button type="button" variant="ghost" size="icon" className="group shrink-0" aria-label={t("Show or hide description")} title={t("Show or hide description")}><ChevronDown aria-hidden="true" className="group-data-[state=open]:rotate-180" /></Button></CollapsibleTrigger>}
      </div>
      {next && connectedPlanner && !homeOnline && <p className="page-note">{t("Showing last loaded plans.")}</p>}
      {next ? <><button type="button" className="event-button next-event press-feedback" style={{ "--member": memberColor(next.member) } as React.CSSProperties} onClick={() => openEvent(next)}>
        <div className="next-event-copy">
          <div className="next-event-title"><h3>{next.icon && <PlannerIcon icon={next.icon} className="mr-2 inline size-[1em] align-[-.125em]" aria-hidden="true" />}{next.title}</h3><Badge variant="secondary" className="next-plan-countdown shrink-0 px-4 py-2 text-sm tabular-nums">{countdown}</Badge></div>
          <small>{[next.todo && t("Task"), memberName(next.member), next.location].filter(Boolean).join(" · ")}</small>
          <EventLabels labels={next.labels} />
        </div>
        <div className="next-event-time"><time>{eventTimeLabel(next)}</time>{daysAway > 1 && <small>{dateLabel(next.date)}</small>}</div>
      </button>{next.note && <CollapsibleContent><EventDescription value={next.note} /></CollapsibleContent>}</> :
        <p className="muted">{connectedPlanner && !homeOnline ? t(connectionStarting ? "Loading your calendar…" : "Plans unavailable.") : data.loading ? t("Loading your calendar…") : data.errors.length ? t("Some calendars or to-do lists could not be loaded.") : quietDays ? quietSummary : t("No upcoming plans to display.")}</p>}
    </section></Collapsible>,
    day: dashboard.day && <FamilyDay data={data} onEdit={openEvent} />,
    week: dashboard.week && <section className="glow-panel family-week" aria-label={t("Everyone’s week")}>
      <PlannerCardBackdrop kind="week" />
      <div className="panel-heading calendar-panel-heading"><PanelTitle artwork="week" icon={CalendarDays}>{t("Everyone’s week")}</PanelTitle><CalendarViewControls /></div>
      <HomeAssistantCalendar data={data} hasVisiblePlans={!!weekEvents.length} />
      {calendar.view === "week" ? <FamilyWeekGrid start={start} events={events} members={familyMembers} compact onEdit={openEvent} onAdd={addPlan} /> : <>
      <div className="week-ribbon">{Array.from({ length: 7 }, (_, i) => addDays(start, i)).map(day => <Link key={day} to={`/calendar?date=${day}&week=${start}`} className={day === today ? "is-today" : ""} data-weekend={isWeekend(day) || undefined} aria-label={t("View {value1}, week {value2}", { value1: dateLabel(day), value2: weekNumber(day) })} aria-current={day === today ? "date" : undefined}><small className="calendar-week-number">{(day === start || day === weekStart(day)) && t("Week {value1}", { value1: weekNumber(day) })}</small><span>{dateLabel(day, { weekday: "short" })}</span><strong>{day.slice(-2)}</strong><i className={weekEvents.some(e => e.date === day) ? "has-events" : ""} /></Link>)}</div>
      <div className="family-lanes">{familyMembers.map(member => {
        const personal = weekEvents.filter(e => e.member === member.id);
        const future = personal.filter(e => `${e.date}${e.time}` >= `${today}${time}` || e.date === today && (e.allDay || e.continues));
        const remaining = future.length ? future : personal;
        const shown = uniqueCalendarPlans(remaining).slice(0, 2);
        return <div className="family-lane" style={{ "--member": member.color } as React.CSSProperties} key={member.id}><div className="lane-heading"><MemberAvatar member={member.id} /><strong>{member.name}</strong>{(homeOnline || !connectedPlanner || personal.length > 0) && <span>{t(uniqueCalendarPlans(personal).length === 1 ? "{count} plan" : "{count} plans", { count: uniqueCalendarPlans(personal).length })}</span>}</div>
          {shown.map(event => <EventButton key={event.id} event={event} showDate onClick={() => openEvent(event)} />)}
          {(homeOnline || !connectedPlanner) && shown.length === 0 && <p className="empty-note">{connectedPlanner ? t("No plans yet.") : t("A lovely open week.")}</p>}
        </div>;
      })}</div></>}
    </section>,
    daily: dashboard.daily && <ListPanel kind="daily" limit={3} fill={fill("daily")} />,
    shopping: dashboard.shopping && <ListPanel kind="shopping" limit={3} fill={fill("shopping")} />,
    homework: dashboard.homework && <ListPanel kind="homework" homeworkPreview={dashboard.homeworkOptions} fill={fill("homework")} />,
    school: dashboard.school && !!schoolMembers.length && <section className="glow-panel school-strip"><div><PanelTitle artwork="school" icon={BookOpen}>{t("School")}</PanelTitle><Link to="/school" className="text-link">{t("School board")}<ArrowUpRight size={17} /></Link></div>{schoolMembers.map(m => <SchoolPreview key={m.id} child={m.id} />)}<PlannerCardBackdrop kind="school" /></section>,
    home: dashboard.home && <HomeFavorites />,
    recentActivity: dashboard.recentActivity && <RecentActivity placement="today" fill={fill("recentActivity")} />,
    featured: dashboard.featured && <FeaturedToday />,
  };
  return <div ref={board} className="portrait-board">
    <header className="ambient-heading">
      <div className="greeting"><div className="today-title"><h1>{t("Today")}</h1><DashboardSettings /></div><p>{dateLabel(today, { weekday: "long", day: "numeric", month: "long" })}</p>
        {needsSetup && <Button asChild><Link to="/onboarding">{t("Get started")}<ArrowUpRight size={17} /></Link></Button>}
      </div>
      <div className="ambient-glance"><time className="ambient-clock">{time}</time><WeatherWidget placement="today" /></div>
    </header>
    <NotificationList compact />
    {!dashboard.order.some(key => dashboard[key]) && <p className="col-span-full text-muted-foreground">{t("All sections are hidden. Use the settings cog to show them again.")}</p>}
    {/* Rows follow the household's order: two half sections share a row on wide screens; a row whose partner has nothing to show lets the other span it. */}
    {rows.map(row => <div key={row.sections[0]} className="board-row" data-columns={Math.min(row.sections.length, 2)} data-tall={row.tall ? true : undefined} data-fill-row={row.fill || undefined}
      style={row.fill && fillHeight !== undefined ? { minHeight: fillHeight } : undefined}>
      {row.sections.map(key => <Fragment key={key}>{sections[key]}</Fragment>)}
    </div>)}
    <EventEditor open={editorOpen} onOpenChange={setEditorOpen} onSaved={data.refresh} event={editing} date={newPlan?.date} member={newPlan?.member} />
  </div>;
}
