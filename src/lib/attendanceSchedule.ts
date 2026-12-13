export type MondayAttendancePhase =
  | 'non_meeting_day'
  | 'before_reminder'
  | 'open_on_time'
  | 'late_window'
  | 'past_cutoff';

export interface NairobiClockState {
  isoDate: string;
  mondayIso: string;
  dayOfWeek: number; // 1 = Monday ... 7 = Sunday
  hours: number;
  minutes: number;
  seconds: number;
  secondsOfDay: number;
  timeFormatted: string;
  phase: MondayAttendancePhase;
  isMonday: boolean;
  isReminderActive: boolean;
  isCheckInOpen: boolean;
  secondsUntilStart: number;
  secondsUntilCutoff: number;
  countdownLabel: string;
}

// Africa/Nairobi is fixed at UTC+3 year-round (no DST)
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
export const REMINDER_OPEN_SECONDS = 19 * 3600; // 7:00:00 PM EAT
export const PRESENT_DEADLINE_SECONDS = 21 * 3600 + 10 * 60; // 9:10:00 PM EAT
export const CUTOFF_DEADLINE_SECONDS = 21 * 3600 + 15 * 60; // 9:15:00 PM EAT

// First upcoming Monday after deploying automated cutoff penalties (prevents retroactive fines on past Mondays)
export const AUTO_CUTOFF_ACTIVE_FROM_MONDAY = '2026-12-07';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatDurationShort(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function getNairobiClockState(nowMs: number = Date.now()): NairobiClockState {
  const eatDate = new Date(nowMs + EAT_OFFSET_MS);
  const year = eatDate.getUTCFullYear();
  const month = eatDate.getUTCMonth() + 1;
  const day = eatDate.getUTCDate();
  const jsDay = eatDate.getUTCDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const dayOfWeek = jsDay === 0 ? 7 : jsDay;

  const hours = eatDate.getUTCHours();
  const minutes = eatDate.getUTCMinutes();
  const seconds = eatDate.getUTCSeconds();
  const secondsOfDay = hours * 3600 + minutes * 60 + seconds;
  const isoDate = `${year}-${pad2(month)}-${pad2(day)}`;

  const mondayEat = new Date(Date.UTC(year, month - 1, day) - (dayOfWeek - 1) * 86400000);
  const mondayIso = `${mondayEat.getUTCFullYear()}-${pad2(mondayEat.getUTCMonth() + 1)}-${pad2(
    mondayEat.getUTCDate()
  )}`;

  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const timeFormatted = `${hour12}:${pad2(minutes)}:${pad2(seconds)} ${ampm} EAT`;

  const isMonday = dayOfWeek === 1;
  let phase: MondayAttendancePhase = 'non_meeting_day';
  let secondsUntilStart = 0;
  let secondsUntilCutoff = 0;
  let countdownLabel = 'Next attendance check-in opens Monday at 7:00 PM EAT (Meeting 9:10 PM EAT).';

  if (isMonday) {
    if (secondsOfDay < REMINDER_OPEN_SECONDS) {
      phase = 'before_reminder';
      secondsUntilStart = PRESENT_DEADLINE_SECONDS - secondsOfDay;
      secondsUntilCutoff = CUTOFF_DEADLINE_SECONDS - secondsOfDay;
      countdownLabel = `Reminder opens at 7:00 PM EAT (in ${formatDurationShort(
        REMINDER_OPEN_SECONDS - secondsOfDay
      )}). Register Present before 9:10 PM EAT.`;
    } else if (secondsOfDay <= PRESENT_DEADLINE_SECONDS) {
      phase = 'open_on_time';
      secondsUntilStart = PRESENT_DEADLINE_SECONDS - secondsOfDay;
      secondsUntilCutoff = CUTOFF_DEADLINE_SECONDS - secondsOfDay;
      countdownLabel = `${formatDurationShort(
        secondsUntilStart
      )} left to register as Present before 9:10 PM EAT.`;
    } else if (secondsOfDay <= CUTOFF_DEADLINE_SECONDS) {
      phase = 'late_window';
      secondsUntilCutoff = CUTOFF_DEADLINE_SECONDS - secondsOfDay;
      countdownLabel = `Past 9:10 PM EAT — Late check-in flagged for Chairperson review. ${formatDurationShort(
        secondsUntilCutoff
      )} left before 9:15 PM EAT cutoff.`;
    } else {
      phase = 'past_cutoff';
      countdownLabel =
        'Past 9:15 PM EAT cutoff (operational default) — Flagged for Chairperson confirmation (KSh 100 penalty if accepted).';
    }
  }

  return {
    isoDate,
    mondayIso,
    dayOfWeek,
    hours,
    minutes,
    seconds,
    secondsOfDay,
    timeFormatted,
    phase,
    isMonday,
    isReminderActive: isMonday && secondsOfDay >= REMINDER_OPEN_SECONDS,
    isCheckInOpen: isMonday && secondsOfDay >= REMINDER_OPEN_SECONDS,
    secondsUntilStart,
    secondsUntilCutoff,
    countdownLabel,
  };
}

export function getExpectedPenaltyForPhase(
  phase: MondayAttendancePhase,
  latePenaltyKes: number,
  absencePenaltyKes: number
): {
  status: 'present' | 'late' | 'absent_cutoff';
  penaltyKes: number;
} {
  if (phase === 'open_on_time') {
    return { status: 'present', penaltyKes: 0 };
  }
  if (phase === 'late_window') {
    return { status: 'late', penaltyKes: Math.max(0, latePenaltyKes ?? 50) };
  }
  return { status: 'absent_cutoff', penaltyKes: Math.max(0, absencePenaltyKes ?? 100) };
}

export function getNormalizedChairDecision(rec: {
  chairDecision?: 'pending' | 'confirmed_present' | 'penalty_accepted' | 'waived';
  penaltyTxId?: string;
  penaltyKes?: number;
}): 'pending' | 'confirmed_present' | 'penalty_accepted' | 'waived' {
  if (rec.chairDecision) return rec.chairDecision;
  if (rec.penaltyTxId || (rec.penaltyKes ?? 0) > 0) return 'penalty_accepted';
  return 'pending';
}

export function buildMondayReminderIcs(portalUrl: string): string {
  // Next Monday (or today if Monday) at 9:10 PM EAT = 18:10:00Z
  const now = new Date(Date.now() + EAT_OFFSET_MS);
  const jsDay = now.getUTCDay();
  const daysToMon = jsDay === 1 ? 0 : jsDay === 0 ? 1 : 8 - jsDay;
  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysToMon));
  const ymd = `${target.getUTCFullYear()}${pad2(target.getUTCMonth() + 1)}${pad2(
    target.getUTCDate()
  )}`;

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Success Allies//Monday Meeting Reminder//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:success-allies-monday-meeting@success-allies-2026-za.web.app`,
    `DTSTAMP:${ymd}T160000Z`,
    // 9:10 PM EAT = 18:10 UTC; 9:15 PM EAT = 18:15 UTC
    `DTSTART:${ymd}T181000Z`,
    `DTEND:${ymd}T181500Z`,
    'RRULE:FREQ=WEEKLY;BYDAY=MO',
    'SUMMARY:Success Allies Meeting (Register Present Before 9:10 PM EAT)',
    `DESCRIPTION:Log into Success Allies Portal (${portalUrl}) and register as Present before 9:10 PM EAT to avoid late penalty (KSh 50) or past 9:15 PM penalty (KSh 100).`,
    `URL:${portalUrl}`,
    // Alarm 1 at 7:00 PM EAT (130 minutes before 9:10 PM EAT)
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Success Allies meeting tonight at 9:10 PM EAT — log into the portal and check in!',
    'TRIGGER:-PT130M',
    'END:VALARM',
    // Alarm 2 at 9:00 PM EAT (10 minutes before 9:10 PM EAT deadline)
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:10 minutes left to register as Present before 9:10 PM EAT!',
    'TRIGGER:-PT10M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.join('\r\n');
}

export function getGoogleCalendarReminderUrl(portalUrl: string): string {
  const now = new Date(Date.now() + EAT_OFFSET_MS);
  const jsDay = now.getUTCDay();
  const daysToMon = jsDay === 1 ? 0 : jsDay === 0 ? 1 : 8 - jsDay;
  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysToMon));
  const ymd = `${target.getUTCFullYear()}${pad2(target.getUTCMonth() + 1)}${pad2(
    target.getUTCDate()
  )}`;
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: 'Success Allies Reminder: Meeting at 9:10 PM EAT',
    // 7:00 PM - 7:15 PM EAT reminder event (16:00Z - 16:15Z)
    dates: `${ymd}T160000Z/${ymd}T161500Z`,
    recur: 'RRULE:FREQ=WEEKLY;BYDAY=MO',
    details: `Reminder at 7:00 PM EAT: Tonight's Success Allies meeting starts at 9:10 PM EAT. Log into ${portalUrl} and register as Present before 9:10 PM EAT to avoid late penalty (9:10-9:15 PM) or KSh 100 cutoff penalty (past 9:15 PM EAT).`,
    location: portalUrl,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
