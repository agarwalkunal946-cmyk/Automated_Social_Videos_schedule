import { useMemo, useState } from "react";
import { Icon, PlatformStack } from "../components/icons.jsx";
import { Button, EmptyState, PageHeader, StatusChip, Toggle } from "../components/ui.jsx";
import { TIMEZONE, dateKey, formatDate, formatDateTime, formatTime, nextSlots, relativeTime, toInputTime } from "../lib/api.js";

const WEEKDAYS = [[1, "M"], [2, "T"], [3, "W"], [4, "T"], [5, "F"], [6, "S"], [0, "S"]];

function startOfWeek(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const shift = (d.getDay() + 6) % 7; // Monday first
  d.setDate(d.getDate() - shift);
  return d;
}

function timeLabel(time) {
  const [h, m] = time.split(":").map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return formatTime(d);
}

export default function CalendarPage({ app }) {
  const { posts, slotSettings, setSlotSettings, actions, navigate } = app;
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [newTime, setNewTime] = useState("13:00");

  const days = useMemo(
    () => Array.from({ length: 7 }, (_, index) => {
      const d = new Date(weekStart);
      d.setDate(weekStart.getDate() + index);
      return d;
    }),
    [weekStart],
  );

  const dated = posts.filter((post) => post.scheduled_at && ["scheduled", "published", "failed"].includes(post.status));
  const byDay = useMemo(() => {
    const map = {};
    for (const post of dated) {
      const key = dateKey(post.scheduled_at);
      (map[key] ||= []).push(post);
    }
    Object.values(map).forEach((list) => list.sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at)));
    return map;
  }, [dated]);

  const takenMinutes = new Set(dated.map((post) => Math.floor(new Date(post.scheduled_at).getTime() / 60000)));
  const upcoming = dated.filter((post) => post.status === "scheduled").sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
  const preview = nextSlots(3, posts, slotSettings);
  const todayKey = dateKey(new Date());
  const weekLabel = `${days[0].toLocaleDateString([], { month: "short", day: "numeric" })} – ${days[6].toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}`;

  function shiftWeek(delta) {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + delta * 7);
    setWeekStart(d);
  }

  function addTime() {
    if (!newTime || slotSettings.times.includes(newTime)) return;
    setSlotSettings({ ...slotSettings, times: [...slotSettings.times, newTime].sort() });
  }

  function toggleDay(day) {
    const daysOn = slotSettings.days.includes(day) ? slotSettings.days.filter((item) => item !== day) : [...slotSettings.days, day];
    setSlotSettings({ ...slotSettings, days: daysOn });
  }

  return (
    <>
      <PageHeader
        eyebrow="Calendar"
        title={<>Your <em>publishing</em> week</>}
        subtitle={`Scheduled clips and open slots. Times shown in ${TIMEZONE}.`}
        actions={
          <div className="week-nav">
            <button className="icon-btn" onClick={() => shiftWeek(-1)} aria-label="Previous week"><Icon name="chevronLeft" /></button>
            <span className="week-label">{weekLabel}</span>
            <button className="icon-btn" onClick={() => shiftWeek(1)} aria-label="Next week"><Icon name="chevronRight" /></button>
            <Button size="sm" variant="ghost" onClick={() => setWeekStart(startOfWeek(new Date()))}>Today</Button>
          </div>
        }
      />

      <div className="calendar-layout">
        <div className="calendar-main">
          <div className="week">
            {days.map((day) => {
              const key = dateKey(day);
              const items = byDay[key] || [];
              const endOfDay = new Date(day);
              endOfDay.setHours(23, 59, 59, 999);
              const isPast = endOfDay < new Date();
              const openSlots = !isPast && slotSettings.days.includes(day.getDay())
                ? slotSettings.times.filter((time) => {
                    const [h, m] = time.split(":").map(Number);
                    const slot = new Date(day);
                    slot.setHours(h, m, 0, 0);
                    return slot.getTime() > Date.now() + 20 * 60000 && !takenMinutes.has(Math.floor(slot.getTime() / 60000));
                  })
                : [];
              return (
                <div key={key} className={`day ${key === todayKey ? "today" : ""} ${isPast ? "past" : ""}`}>
                  <div className="day-head">
                    <span>{day.toLocaleDateString([], { weekday: "short" })}</span>
                    <strong>{day.getDate()}</strong>
                  </div>
                  <div className="day-body">
                    {[
                      ...items.map((post) => ({ at: toInputTime(post.scheduled_at), post })),
                      ...openSlots.map((time) => ({ at: time, time })),
                    ]
                      .sort((a, b) => a.at.localeCompare(b.at))
                      .map((entry) => entry.post ? (
                        <button key={entry.post.id} className={`event event-${entry.post.status}`} onClick={() => navigate("review", { filter: entry.post.status })} title={entry.post.title}>
                          <span className="event-time">{formatTime(entry.post.scheduled_at)}</span>
                          <strong>{entry.post.title}</strong>
                          <PlatformStack platforms={entry.post.platforms} size={14} />
                        </button>
                      ) : (
                        <div key={entry.time} className="open-slot"><Icon name="plus" size={12} />{timeLabel(entry.time)}</div>
                      ))}
                    {!items.length && !openSlots.length && <span className="day-empty">—</span>}
                  </div>
                </div>
              );
            })}
          </div>

          <section className="card">
            <div className="card-head">
              <div><div className="eyebrow">Queue</div><h2>Upcoming posts</h2></div>
              <span className="muted small">{upcoming.length} scheduled</span>
            </div>
            {upcoming.length ? (
              <div className="upcoming">
                {upcoming.map((post) => (
                  <div key={post.id} className="upcoming-row">
                    <div className="up-date"><strong>{formatTime(post.scheduled_at)}</strong><span>{formatDate(post.scheduled_at)}</span></div>
                    <div className="up-body">
                      <strong>{post.title}</strong>
                      <span><PlatformStack platforms={post.platforms} size={15} /> {relativeTime(post.scheduled_at)}</span>
                    </div>
                    <StatusChip status={post.status} />
                    <Button size="sm" variant="ghost" onClick={() => actions.unschedule(post)}>Unschedule</Button>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                icon="calendar"
                title="Nothing scheduled"
                text="Approve clips in the review queue, then drop them into your next free slots."
                action={<Button variant="primary" iconRight="arrowRight" onClick={() => navigate("review", { filter: "approved" })}>Go to approved clips</Button>}
              />
            )}
          </section>
        </div>

        <aside className="card slots-card">
          <div className="eyebrow">Auto-schedule</div>
          <h2>Publishing slots</h2>
          <p className="muted small">Clips fill these times in order. One clip per slot; taken slots are skipped.</p>

          <div className={`auto-row compact ${slotSettings.autoSchedule ? "on" : ""}`}>
            <Toggle checked={slotSettings.autoSchedule} onChange={(value) => setSlotSettings({ ...slotSettings, autoSchedule: value })} label="Auto-schedule new clips" />
            <div className="auto-copy">
              <strong>Auto-schedule new clips</strong>
              <span>{slotSettings.autoSchedule ? "New edits skip review and fill the next slots." : "Off: approve clips yourself first."}</span>
            </div>
          </div>

          <div className="slot-section">
            <span className="option-label">Days</span>
            <div className="day-toggles">
              {WEEKDAYS.map(([day, label], index) => (
                <button key={`${day}-${index}`} className={slotSettings.days.includes(day) ? "on" : ""} onClick={() => toggleDay(day)} aria-pressed={slotSettings.days.includes(day)}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="slot-section">
            <span className="option-label">Times</span>
            <div className="time-chips">
              {slotSettings.times.map((time) => (
                <span key={time} className="time-chip">
                  <Icon name="clock" size={13} />{timeLabel(time)}
                  <button onClick={() => setSlotSettings({ ...slotSettings, times: slotSettings.times.filter((item) => item !== time) })} aria-label={`Remove ${time}`}><Icon name="x" size={12} /></button>
                </span>
              ))}
              {!slotSettings.times.length && <span className="muted small">No times yet.</span>}
            </div>
            <div className="add-time">
              <input type="time" value={newTime} onChange={(event) => setNewTime(event.target.value)} aria-label="New slot time" />
              <Button size="sm" variant="soft" icon="plus" onClick={addTime}>Add time</Button>
            </div>
          </div>

          <div className="slot-section">
            <span className="option-label">Next open slots</span>
            {preview.length ? (
              <ul className="next-slots">
                {preview.map((slot) => <li key={slot.toISOString()}><Icon name="zap" size={13} />{formatDateTime(slot)}</li>)}
              </ul>
            ) : (
              <span className="muted small">Pick at least one day and time.</span>
            )}
          </div>
          <p className="muted tiny">Saved in this browser. LinkedIn and X post from your running backend; YouTube releases on its own.</p>
        </aside>
      </div>
    </>
  );
}
