import { useEffect, useMemo, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import {
  AlertTriangle,
  CalendarPlus,
  Clock,
  Download,
  FileCheck,
  FileText,
  RefreshCw,
  Search,
  Send,
  Share2,
  Sparkles,
} from 'lucide-react';
import type {
  AttendanceCheckInRecord,
  DirectoryMember,
  GroupConfig,
  MeetingRecord,
  MeetingResponseRecord,
  MinutesRecord,
  UserAccount,
} from '../types/portal';
import {
  formatFormalMinutes,
  formatWhatsAppMinutes,
  generateNextMeetingCode,
  getMinutesStatusLabel,
  HISTORICAL_RECORD_CAUTIONS,
  SAMPLE_HISTORICAL_MEETING_TEMPLATES,
} from '../lib/minutesGenerator';
import { formatKes, getTodayNairobiIso, getWhatsAppShareUrl } from '../lib/accounting';
import {
  AUTO_CUTOFF_ACTIVE_FROM_MONDAY,
  getNormalizedChairDecision,
  type NairobiClockState,
} from '../lib/attendanceSchedule';
import {
  applyMissedCutoffPenalties,
  saveMeeting,
  saveMinutes,
} from '../lib/portalService';
import { exportMinutesPdf } from '../lib/pdfExport';
import { importHistoricalMinutesArchive } from '../lib/historicalMinutesImport';
import { generateSavaMinutes } from '../lib/sava.functions';
import { auth } from '../lib/firebaseAuth';

interface SecretaryWorkspaceProps {
  currentUser: UserAccount;
  groupConfig: GroupConfig;
  directory: DirectoryMember[];
  meetings: MeetingRecord[];
  minutes: MinutesRecord[];
  attendanceRecords: AttendanceCheckInRecord[];
  meetingResponses?: MeetingResponseRecord[];
  clockState: NairobiClockState;
  focusSubTab?: { tab: 'minutes' | 'meetings'; tick: number };
}

function deriveAttendanceRosterForDate(
  targetDate: string,
  approvedMembers: DirectoryMember[],
  attendanceRecords: AttendanceCheckInRecord[],
  meetingResponses: MeetingResponseRecord[] = [],
  fallbackApologiesNote = ''
): {
  presentText: string;
  absentApologiesText: string;
  presentCount: number;
  absentCount: number;
  matchedRecordsCount: number;
  rollCallSummary: string;
} {
  const byUid = new Map<string, AttendanceCheckInRecord>();
  for (const rec of attendanceRecords) {
    if (rec.weekDate === targetDate) {
      byUid.set(rec.memberUid, rec);
    }
  }
  const rsvpApologyByUid = new Map<string, string>();
  for (const rsvp of meetingResponses) {
    if (rsvp.meetingDate === targetDate && rsvp.responseStatus === 'apology') {
      rsvpApologyByUid.set(rsvp.memberUid, rsvp.apologyReason || 'Apology submitted');
    }
  }

  const presentNames: string[] = [];
  const apologyNames: string[] = [];
  const absentNames: string[] = [];
  const lateNames: string[] = [];

  for (const member of approvedMembers) {
    const rec = byUid.get(member.uid);
    const decision = rec ? getNormalizedChairDecision(rec) : null;
    if (
      rec &&
      (rec.status === 'present' || rec.status === 'late' || decision === 'confirmed_present')
    ) {
      const isLate = rec.status === 'late' && decision !== 'confirmed_present';
      presentNames.push(isLate ? `${member.displayName} (Late)` : member.displayName);
      if (isLate) lateNames.push(member.displayName);
    } else if (rec?.status === 'absent_apology' || rsvpApologyByUid.has(member.uid)) {
      const reason = rec?.notes || rsvpApologyByUid.get(member.uid) || 'Apology';
      apologyNames.push(`${member.displayName} (${reason})`);
    } else {
      absentNames.push(member.displayName);
    }
  }

  const cleanFallback = fallbackApologiesNote.trim();
  const absentSections: string[] = [];
  if (apologyNames.length > 0) absentSections.push(`Apologies: ${apologyNames.join('; ')}`);
  if (absentNames.length > 0) absentSections.push(`Did Not Attend: ${absentNames.join(', ')}`);
  const absentText =
    absentSections.length > 0 ? absentSections.join(' | ') : 'None (All approved members attended)';
  const absentApologiesText =
    cleanFallback && byUid.size === 0 && rsvpApologyByUid.size === 0 ? cleanFallback : absentText;

  const summaryParts: string[] = [];
  if (presentNames.length > 0) summaryParts.push(`Present: ${presentNames.join(', ')}`);
  if (lateNames.length > 0) summaryParts.push(`Late: ${lateNames.join(', ')}`);
  if (apologyNames.length > 0) summaryParts.push(`Apologies: ${apologyNames.join('; ')}`);
  if (absentNames.length > 0) summaryParts.push(`Did Not Attend: ${absentNames.join(', ')}`);

  return {
    presentText: presentNames.join(', ').slice(0, 600),
    absentApologiesText: absentApologiesText.slice(0, 400),
    presentCount: presentNames.length,
    absentCount: absentNames.length + apologyNames.length,
    matchedRecordsCount: byUid.size + rsvpApologyByUid.size,
    rollCallSummary: summaryParts.join(' | ').slice(0, 500),
  };
}

export function SecretaryWorkspace({
  currentUser,
  groupConfig,
  directory,
  meetings,
  minutes,
  attendanceRecords,
  meetingResponses = [],
  clockState,
  focusSubTab,
}: SecretaryWorkspaceProps) {
  const [tab, setTab] = useState<'minutes' | 'meetings'>('minutes');

  useEffect(() => {
    if (focusSubTab && focusSubTab.tick > 0) {
      setTab(focusSubTab.tab);
    }
  }, [focusSubTab]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | MinutesRecord['status']>('all');

  const nextAutoMeetingCode = useMemo(
    () => generateNextMeetingCode(meetings, minutes, 'SA-MTG'),
    [meetings, minutes]
  );

  // Meeting Form
  const [editingMeetingId, setEditingMeetingId] = useState<string | undefined>(undefined);
  const [meetingNumber, setMeetingNumber] = useState(() =>
    generateNextMeetingCode(meetings, minutes, 'SA-MTG')
  );
  const [meetingCodeTouched, setMeetingCodeTouched] = useState(false);
  const [mTitle, setMTitle] = useState('');
  const [mDate, setMDate] = useState(getTodayNairobiIso());
  const [mTime, setMTime] = useState(groupConfig.meetingTime || '8:00 PM EAT');
  const [mVenue, setMVenue] = useState('Online Group Call');
  const [mStatus, setMStatus] = useState<MeetingRecord['status']>('scheduled');
  const [mChair, setMChair] = useState('David Oliver');
  const [mSec, setMSec] = useState(currentUser.displayName);
  const [mOpenPrayer, setMOpenPrayer] = useState('');
  const [mClosePrayer, setMClosePrayer] = useState('');
  const [mAgenda, setMAgenda] = useState('');
  const [meetingBusy, setMeetingBusy] = useState(false);
  const [meetingMsg, setMeetingMsg] = useState('');

  useEffect(() => {
    if (!editingMeetingId && !meetingCodeTouched) {
      setMeetingNumber(nextAutoMeetingCode);
    }
  }, [editingMeetingId, meetingCodeTouched, nextAutoMeetingCode]);

  // Minutes Form
  const [editingMinuteId, setEditingMinuteId] = useState<string | undefined>(undefined);
  const [selectedMeetingId, setSelectedMeetingId] = useState<string>(meetings[0]?.id || '');
  const [minNumber, setMinNumber] = useState(() =>
    meetings[0]?.meetingNumber || generateNextMeetingCode(meetings, minutes, 'SA-MTG')
  );
  const [minTitle, setMinTitle] = useState('');
  const [minDate, setMinDate] = useState(getTodayNairobiIso());
  const [minTime, setMinTime] = useState('8:00 PM EAT');
  const [minVenue, setMinVenue] = useState('');
  const [attendeesList, setAttendeesList] = useState('');
  const [apologiesList, setApologiesList] = useState('');
  const [openingPrayerBy, setOpeningPrayerBy] = useState('');
  const [agendaItems, setAgendaItems] = useState('');
  const [discussionNotes, setDiscussionNotes] = useState('');
  const [resolutions, setResolutions] = useState('');
  const [aob, setAob] = useState('');
  const [closingNote, setClosingNote] = useState('');
  const [closingPrayerBy, setClosingPrayerBy] = useState('');
  const [formattedDocument, setFormattedDocument] = useState('');
  const [minBusy, setMinBusy] = useState(false);
  const [minMsg, setMinMsg] = useState('');
  const [minErr, setMinErr] = useState('');
  const [cutoffBusy, setCutoffBusy] = useState(false);
  const [cutoffMsg, setCutoffMsg] = useState('');
  const [histBusy, setHistBusy] = useState(false);

  const approvedMembers = useMemo(
    () => directory.filter((m) => m.status === 'approved'),
    [directory]
  );

  const minutesDateRoster = useMemo(
    () =>
      deriveAttendanceRosterForDate(
        minDate,
        approvedMembers,
        attendanceRecords,
        meetingResponses
      ),
    [minDate, approvedMembers, attendanceRecords, meetingResponses]
  );

  const meetingDateRoster = useMemo(
    () =>
      deriveAttendanceRosterForDate(
        mDate,
        approvedMembers,
        attendanceRecords,
        meetingResponses
      ),
    [mDate, approvedMembers, attendanceRecords, meetingResponses]
  );

  useEffect(() => {
    if (editingMinuteId) return;
    if (approvedMembers.length === 0 && attendanceRecords.length === 0) return;
    setAttendeesList(minutesDateRoster.presentText);
    setApologiesList(minutesDateRoster.absentApologiesText);
  }, [
    editingMinuteId,
    approvedMembers.length,
    attendanceRecords.length,
    minutesDateRoster.presentText,
    minutesDateRoster.absentApologiesText,
  ]);

  const mondayAttendanceByUid = useMemo(() => {
    const map = new Map<string, AttendanceCheckInRecord>();
    for (const rec of attendanceRecords) {
      if (rec.weekDate === clockState.mondayIso) {
        map.set(rec.memberUid, rec);
      }
    }
    return map;
  }, [attendanceRecords, clockState.mondayIso]);

  const missingCutoffMembers = useMemo(
    () => approvedMembers.filter((m) => !mondayAttendanceByUid.has(m.uid)),
    [approvedMembers, mondayAttendanceByUid]
  );

  const canRunCutoffNow =
    clockState.mondayIso >= AUTO_CUTOFF_ACTIVE_FROM_MONDAY &&
    (!clockState.isMonday || clockState.phase === 'past_cutoff') &&
    missingCutoffMembers.length > 0;

  const handleRunManualCutoffSweep = async () => {
    setCutoffMsg('');
    setCutoffBusy(true);
    try {
      const count = await applyMissedCutoffPenalties({
        weekDate: clockState.mondayIso,
        missingMembers: missingCutoffMembers.map((m) => ({
          uid: m.uid,
          displayName: m.displayName,
        })),
        absencePenaltyKes: groupConfig.absencePenaltyKes,
        actor: currentUser,
      });
      setCutoffMsg(
        count > 0
          ? `Flagged ${count} unchecked member(s) on ${clockState.mondayIso} for Chairperson confirmation (proposed ${formatKes(groupConfig.absencePenaltyKes)}).`
          : 'All approved members already have an attendance check-in recorded for this Monday.'
      );
    } catch (err) {
      setCutoffMsg(err instanceof Error ? err.message : 'Unable to apply cutoff penalties.');
    } finally {
      setCutoffBusy(false);
    }
  };

  const whatsAppReminderText = useMemo(() => {
    const portalOrigin =
      typeof window !== 'undefined'
        ? window.location.origin
        : 'https://success-allies-2026-za.web.app';
    return [
      `*SUCCESS ALLIES — MONDAY MEETING REMINDER*`,
      `Meeting tonight at *9:10 PM EAT* (${clockState.mondayIso}).`,
      `Check-in opens at *7:00 PM EAT*. Log into the portal and register as *Present* before *9:10 PM EAT* to avoid a late fee (${formatKes(
        groupConfig.latePenaltyKes
      )}) or the automatic *${formatKes(groupConfig.absencePenaltyKes)}* penalty past *9:15 PM EAT*.`,
      `Portal: ${portalOrigin}`,
    ].join('\n');
  }, [clockState.mondayIso, groupConfig.absencePenaltyKes, groupConfig.latePenaltyKes]);

  const handleSyncMinutesAttendanceFromCheckIns = () => {
    const roster = deriveAttendanceRosterForDate(
      minDate,
      approvedMembers,
      attendanceRecords,
      meetingResponses
    );
    setAttendeesList(roster.presentText);
    setApologiesList(roster.absentApologiesText);
    setMinMsg(
      roster.matchedRecordsCount > 0
        ? `Synced ${roster.presentCount} member(s) present and ${roster.absentCount} absent/apology from ${minDate} Chairperson-verified attendance.`
        : `No check-in records found yet for ${minDate}; populated ${roster.absentCount} member(s) under Did Not Attend.`
    );
  };

  const handleSelectMeetingForMinutes = (mtgId: string) => {
    setSelectedMeetingId(mtgId);
    const mtg = meetings.find((m) => m.id === mtgId);
    if (mtg) {
      setMinNumber(mtg.meetingNumber);
      setMinTitle(mtg.title);
      setMinDate(mtg.date);
      setMinTime(mtg.time);
      setMinVenue(mtg.venue);
      setOpeningPrayerBy(mtg.openingPrayerBy);
      setClosingPrayerBy(mtg.closingPrayerBy);
      setAgendaItems(mtg.agenda);
      const roster = deriveAttendanceRosterForDate(
        mtg.date,
        approvedMembers,
        attendanceRecords,
        meetingResponses,
        mtg.apologiesNote
      );
      setAttendeesList(roster.presentText);
      setApologiesList(roster.absentApologiesText);
    }
  };

  const handleLoadSampleTemplate = (index: number) => {
    const tpl = SAMPLE_HISTORICAL_MEETING_TEMPLATES[index];
    if (!tpl) return;
    setEditingMinuteId(undefined);
    setMinNumber(tpl.meetingNumber);
    setMinTitle(tpl.meetingTitle);
    setMinDate(tpl.meetingDate);
    setMinTime(tpl.meetingTime);
    setMinVenue(tpl.venue);
    setAttendeesList(tpl.attendeesList);
    setApologiesList(tpl.apologiesList);
    setOpeningPrayerBy(tpl.openingPrayerBy);
    setAgendaItems(tpl.agendaItems);
    setDiscussionNotes(tpl.discussionNotes);
    setResolutions(tpl.resolutions);
    setAob(tpl.aob);
    setClosingNote(tpl.closingNote);
    setClosingPrayerBy(tpl.closingPrayerBy);
    setFormattedDocument(
      formatFormalMinutes({
        ...tpl,
        authoredByName: currentUser.displayName,
      })
    );
    setMinMsg('Loaded sample test meeting notes. Select or create a linked meeting before saving.');
  };

  const handleImportHistoricalOctNov = async () => {
    setMinErr('');
    setMinMsg('');
    setHistBusy(true);
    try {
      const { imported, skipped } = await importHistoricalMinutesArchive(currentUser);
      setMinMsg(
        imported > 0
          ? `Imported ${imported} Oct–Nov 2026 historical meeting & minute record(s) (${skipped} already present). All records remain Submitted for Chairperson review.`
          : 'All four Oct–Nov 2026 historical meeting & minute records are already in the register.'
      );
    } catch (err) {
      setMinErr(err instanceof Error ? err.message : 'Unable to import Oct–Nov 2026 minutes.');
    } finally {
      setHistBusy(false);
    }
  };

  const generateMinutesWithSava = useServerFn(generateSavaMinutes);
  const [savaMinutesBusy, setSavaMinutesBusy] = useState(false);

  const handleGenerateFormatted = async () => {
    setMinErr('');
    setMinMsg('');
    const user = auth.currentUser;
    if (!user) {
      setMinErr('Your session has expired. Please sign in again.');
      return;
    }
    setSavaMinutesBusy(true);
    try {
      const token = await user.getIdToken();
      const result = await generateMinutesWithSava({
        data: {
          uid: user.uid,
          minutes: {
            meetingNumber: minNumber,
            meetingTitle: minTitle,
            meetingDate: minDate,
            meetingTime: minTime,
            venue: minVenue,
            attendeesList,
            apologiesList,
            openingPrayerBy,
            agendaItems,
            discussionNotes,
            resolutions,
            aob,
            closingNote,
            closingPrayerBy,
            authoredByName: currentUser.displayName,
          },
        },
        headers: { Authorization: `Bearer ${token}` },
      });
      if (result.error || !result.minutesText) {
        setMinErr(result.error || 'SAVA could not generate the minutes. Please try again.');
        return;
      }
      setFormattedDocument(result.minutesText);
      setMinMsg('SAVA generated formal minutes from your entered notes. Please review before saving.');
    } catch {
      setMinErr('SAVA could not generate the minutes. Please try again.');
    } finally {
      setSavaMinutesBusy(false);
    }
  };

  const filteredMinutes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return minutes.filter((m) => {
      if (statusFilter !== 'all' && m.status !== statusFilter) return false;
      if (!q) return true;
      return (
        m.meetingTitle.toLowerCase().includes(q) ||
        m.meetingNumber.toLowerCase().includes(q) ||
        m.meetingDate.includes(q) ||
        m.discussionNotes.toLowerCase().includes(q) ||
        m.resolutions.toLowerCase().includes(q)
      );
    });
  }, [minutes, search, statusFilter]);

  const draftOrReturnedCount = useMemo(
    () => minutes.filter((m) => m.status === 'draft' || m.status === 'rejected').length,
    [minutes]
  );
  const submittedCount = useMemo(
    () => minutes.filter((m) => m.status === 'submitted').length,
    [minutes]
  );
  const approvedCount = useMemo(
    () => minutes.filter((m) => m.status === 'approved' || m.status === 'archived').length,
    [minutes]
  );

  const handleSaveMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    setMeetingMsg('');
    setMeetingBusy(true);
    try {
      const id = await saveMeeting(
        {
          meetingNumber: meetingNumber.trim() || nextAutoMeetingCode,
          title: mTitle,
          date: mDate,
          time: mTime,
          venue: mVenue,
          status: mStatus,
          chairpersonName: mChair,
          secretaryName: mSec,
          openingPrayerBy: mOpenPrayer,
          closingPrayerBy: mClosePrayer,
          agenda: mAgenda,
          attendeesCount: meetingDateRoster.presentCount,
          apologiesNote: meetingDateRoster.rollCallSummary,
        },
        currentUser,
        editingMeetingId
      );

      setSelectedMeetingId(id);
      setEditingMeetingId(undefined);
      setMeetingCodeTouched(false);
      setMinNumber(meetingNumber.trim() || nextAutoMeetingCode);
      setMeetingMsg('Meeting saved and logged with automated attendance summary.');
    } catch (err) {
      setMeetingMsg(err instanceof Error ? err.message : 'Failed to save meeting.');
    } finally {
      setMeetingBusy(false);
    }
  };

  const handleSaveMinutes = async (targetStatus: 'draft' | 'submitted') => {
    setMinMsg('');
    setMinErr('');
    if (!selectedMeetingId) {
      setMinErr('Please create or select a linked meeting record first.');
      return;
    }
    if (minTitle.trim().length < 3 || !minNumber.trim()) {
      setMinErr('Meeting number and title are required.');
      return;
    }
    const generated =
      formattedDocument.trim() ||
      formatFormalMinutes({
        meetingNumber: minNumber,
        meetingTitle: minTitle,
        meetingDate: minDate,
        meetingTime: minTime,
        venue: minVenue,
        attendeesList,
        apologiesList,
        openingPrayerBy,
        agendaItems,
        discussionNotes,
        resolutions,
        aob,
        closingNote,
        closingPrayerBy,
        authoredByName: currentUser.displayName,
      });

    setMinBusy(true);
    try {
      const savedId = await saveMinutes(
        {
          meetingId: selectedMeetingId,
          meetingNumber: minNumber,
          meetingTitle: minTitle,
          meetingDate: minDate,
          meetingTime: minTime,
          venue: minVenue,
          attendeesList,
          apologiesList,
          openingPrayerBy,
          agendaItems,
          discussionNotes,
          resolutions,
          aob,
          closingNote,
          closingPrayerBy,
          formattedDocument: generated,
          status: targetStatus,
          rejectionReason: '',
        },
        currentUser,
        editingMinuteId
      );
      setEditingMinuteId(savedId);
      setFormattedDocument(generated);
      setMinMsg(
        targetStatus === 'submitted'
          ? 'Minutes submitted for Chairperson approval.'
          : 'Draft minutes saved.'
      );
    } catch (err) {
      setMinErr(err instanceof Error ? err.message : 'Unable to save minutes.');
    } finally {
      setMinBusy(false);
    }
  };

  const editExistingMinute = (m: MinutesRecord) => {
    setEditingMinuteId(m.id);
    setSelectedMeetingId(m.meetingId);
    setMinNumber(m.meetingNumber);
    setMinTitle(m.meetingTitle);
    setMinDate(m.meetingDate);
    setMinTime(m.meetingTime);
    setMinVenue(m.venue);
    setAttendeesList(m.attendeesList);
    setApologiesList(m.apologiesList);
    setOpeningPrayerBy(m.openingPrayerBy);
    setAgendaItems(m.agendaItems);
    setDiscussionNotes(m.discussionNotes);
    setResolutions(m.resolutions);
    setAob(m.aob);
    setClosingNote(m.closingNote);
    setClosingPrayerBy(m.closingPrayerBy);
    setFormattedDocument(m.formattedDocument);
    setTab('minutes');
  };

  const currentDraftWhatsAppText = formatWhatsAppMinutes({
    meetingNumber: minNumber || 'SA-MTG',
    meetingTitle: minTitle || 'Group Meeting',
    meetingDate: minDate,
    meetingTime: minTime,
    venue: minVenue,
    attendeesList,
    apologiesList,
    openingPrayerBy,
    agendaItems,
    discussionNotes,
    resolutions,
    aob,
    closingNote,
    closingPrayerBy,
    authoredByName: currentUser.displayName,
    approvedByName: '',
  });

  return (
    <div className="space-y-6">
      {/* Executive Secretariat Header */}
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
            Secretariat & Official Records Desk · {currentUser.displayName} ({currentUser.memberCode})
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
            Meetings, Attendance & Formal Minutes Studio
          </h1>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] max-w-2xl">
            Schedule {groupConfig.meetingDay} meetings ({groupConfig.meetingTime}), record member
            attendance & apologies, format fact-preserved minutes, and submit records for
            Chairperson sign-off.
          </p>
        </div>
        <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] shrink-0">
          Absence penalty{' '}
          <strong className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
            {groupConfig.absencePenaltyKes} KES
          </strong>{' '}
          · Late{' '}
          <strong className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
            {groupConfig.latePenaltyKes} KES
          </strong>
        </div>
      </div>

      {/* 4-Metric Secretariat Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Scheduled & Held Meetings</div>
          <div className="font-mono-num text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1.5">
            {meetings.length}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            {meetings.filter((m) => m.status === 'scheduled').length} upcoming scheduled
          </div>
        </div>
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Drafts & Returned Revisions</div>
          <div className="font-mono-num text-2xl font-bold text-[#A56D0A] dark:text-[#FBBF24] mt-1.5">
            {draftOrReturnedCount}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            Ready for Secretary editing
          </div>
        </div>
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Awaiting Chair Sign-Off</div>
          <div className="font-mono-num text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1.5">
            {submittedCount}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            Submitted to Chairperson queue
          </div>
        </div>
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Published Official Minutes</div>
          <div className="font-mono-num text-2xl font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-1.5">
            {approvedCount}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            Visible to all approved members
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
          <button
            type="button"
            onClick={() => setTab('minutes')}
            className={`px-3.5 py-2 min-h-[44px] rounded-md text-xs font-semibold cursor-pointer ${
              tab === 'minutes'
                ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                : 'text-[#4B5E52] dark:text-[#9DB0A2]'
            }`}
          >
            Minutes Studio & Archive ({minutes.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('meetings')}
            className={`px-3.5 py-2 min-h-[44px] rounded-md text-xs font-semibold cursor-pointer ${
              tab === 'meetings'
                ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                : 'text-[#4B5E52] dark:text-[#9DB0A2]'
            }`}
          >
            Meetings & Attendance ({meetings.length})
          </button>
        </div>
      </div>

      {tab === 'meetings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveMeeting}
            className="lg:col-span-5 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <CalendarPlus className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                {editingMeetingId ? 'Edit Meeting Record' : 'Schedule / Record Meeting'}
              </h2>
              {editingMeetingId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingMeetingId(undefined);
                    setMeetingCodeTouched(false);
                    setMeetingNumber(nextAutoMeetingCode);
                  }}
                  className="text-xs text-[#0E6B38] dark:text-[#6EE7A0] underline cursor-pointer"
                >
                  New
                </button>
              )}
            </div>

            {meetingMsg && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200">
                {meetingMsg}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    Meeting No.
                  </label>
                  <span className="text-[10px] font-mono-num text-[#0E6B38] dark:text-[#6EE7A0]">
                    Auto: {nextAutoMeetingCode}
                  </span>
                </div>
                <input
                  required
                  maxLength={24}
                  value={meetingNumber}
                  onChange={(e) => {
                    setMeetingCodeTouched(true);
                    setMeetingNumber(e.target.value);
                  }}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Status
                </label>
                <select
                  value={mStatus}
                  onChange={(e) => setMStatus(e.target.value as MeetingRecord['status'])}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                >
                  <option value="scheduled">Scheduled</option>
                  <option value="completed">Completed</option>
                  <option value="archived">Archived</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                Meeting Title
              </label>
              <input
                required
                minLength={3}
                maxLength={140}
                value={mTitle}
                onChange={(e) => setMTitle(e.target.value)}
                placeholder="e.g. Weekly Cooperative Review"
                className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Date
                </label>
                <input
                  type="date"
                  required
                  value={mDate}
                  onChange={(e) => setMDate(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Time (Configurable)
                </label>
                <input
                  required
                  maxLength={24}
                  value={mTime}
                  onChange={(e) => setMTime(e.target.value)}
                  placeholder="8:00 PM EAT"
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                Venue / Platform
              </label>
              <input
                required
                maxLength={140}
                value={mVenue}
                onChange={(e) => setMVenue(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Opening Prayer
                </label>
                <input
                  maxLength={80}
                  value={mOpenPrayer}
                  onChange={(e) => setMOpenPrayer(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Closing Prayer
                </label>
                <input
                  maxLength={80}
                  value={mClosePrayer}
                  onChange={(e) => setMClosePrayer(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                Chairperson
              </label>
              <input
                maxLength={80}
                value={mChair}
                onChange={(e) => setMChair(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
              />
            </div>

            <div className="p-3 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Automated Attendance &amp; Apologies ({mDate})
                </span>
                <span className="font-mono-num font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                  {meetingDateRoster.presentCount} Present · {meetingDateRoster.absentCount} Absent/Apology
                </span>
              </div>
              <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                Read-only sync from member check-ins, apologies &amp; Chairperson confirmations. Secretary cannot manually override roll call or post penalties.
              </p>
              <div className="text-[11px] text-[#14231B] dark:text-[#EAF2EC]">
                {meetingDateRoster.rollCallSummary || 'No check-ins recorded yet for this date.'}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                Agenda
              </label>
              <textarea
                rows={3}
                maxLength={2000}
                value={mAgenda}
                onChange={(e) => setMAgenda(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={meetingBusy}
              className="w-full py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] disabled:opacity-60 cursor-pointer"
            >
              {meetingBusy ? 'Saving...' : editingMeetingId ? 'Update Meeting' : 'Save Meeting'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-6">
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                    <Clock className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                    Monday Portal Check-In Monitor ({clockState.mondayIso})
                  </h2>
                  <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                    {clockState.timeFormatted} · {clockState.countdownLabel}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <a
                    href={getWhatsAppShareUrl(whatsAppReminderText)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#A56D0A] dark:text-[#FBBF24] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Share 7 PM Reminder
                  </a>
                  {canRunCutoffNow && (
                    <button
                      type="button"
                      disabled={cutoffBusy}
                      onClick={() => void handleRunManualCutoffSweep()}
                      className="px-3 py-2 min-h-[40px] rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      {cutoffBusy
                        ? 'Flagging...'
                        : `Flag 9:15 PM Cutoff (${missingCutoffMembers.length})`}
                    </button>
                  )}
                </div>
              </div>

              {cutoffMsg && (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200">
                  {cutoffMsg}
                </div>
              )}

              {approvedMembers.length === 0 ? (
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  No approved members found in directory yet.
                </p>
              ) : (
                <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] text-xs">
                  {approvedMembers.map((m) => {
                    const rec = mondayAttendanceByUid.get(m.uid);
                    const decision = rec ? getNormalizedChairDecision(rec) : null;
                    return (
                      <div key={m.uid} className="py-2.5 flex items-center justify-between gap-3">
                        <div>
                          <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            {m.displayName}
                          </span>
                          <span className="text-[#4B5E52] dark:text-[#9DB0A2] ml-2">
                            ({m.memberCode})
                          </span>
                        </div>
                        <span
                          className={`font-semibold ${
                            !rec
                              ? 'text-[#4B5E52] dark:text-[#9DB0A2]'
                              : decision === 'confirmed_present' || decision === 'waived'
                                ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                                : decision === 'penalty_accepted'
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-[#A56D0A] dark:text-[#FBBF24]'
                          }`}
                        >
                          {!rec
                            ? 'Not checked in yet'
                            : decision === 'confirmed_present'
                              ? 'Confirmed Present (KSh 0)'
                              : decision === 'waived'
                                ? 'Penalty Waived (KSh 0)'
                                : decision === 'penalty_accepted'
                                  ? `Penalty Confirmed (${formatKes(rec.penaltyKes)})`
                                  : rec.status === 'present'
                                    ? 'Checked In Present (Pending Chair)'
                                    : rec.status === 'late'
                                      ? `Flagged Late · Pending Chair (${formatKes(
                                          rec.proposedPenaltyKes ?? groupConfig.latePenaltyKes
                                        )})`
                                      : `Missed Cutoff · Pending Chair (${formatKes(
                                          rec.proposedPenaltyKes ?? groupConfig.absencePenaltyKes
                                        )})`}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  Meeting History & Schedule
                </h2>
                <span className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  Approved members in directory: {directory.length}
                </span>
              </div>

            {meetings.length === 0 ? (
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-8 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
                No meetings recorded yet. Create your first meeting on the left.
              </p>
            ) : (
              <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                {meetings.map((mtg) => (
                  <div key={mtg.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 text-xs">
                      <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                        {mtg.meetingNumber} — {mtg.title}
                      </div>
                      <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                        {mtg.date} · {mtg.time} · {mtg.venue} · Attendees: {mtg.attendeesCount}
                      </div>
                      {mtg.apologiesNote && (
                        <div className="text-[#A56D0A] dark:text-[#FBBF24]">Notes: {mtg.apologiesNote}</div>
                      )}
                      {(() => {
                        const responses = meetingResponses.filter((r) => r.meetingId === mtg.id);
                        if (responses.length === 0) return null;
                        const attendingList = responses.filter((r) => r.responseStatus === 'attending');
                        const apologyList = responses.filter((r) => r.responseStatus === 'apology');
                        return (
                          <div className="pt-1 space-y-0.5 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            <div>
                              <strong className="text-[#0E6B38] dark:text-[#6EE7A0]">
                                Confirmed ({attendingList.length}):
                              </strong>{' '}
                              {attendingList.map((r) => r.memberName).join(', ') || 'None yet'}
                            </div>
                            {apologyList.length > 0 && (
                              <div className="text-[#A56D0A] dark:text-[#FBBF24]">
                                <strong>Apologies ({apologyList.length}):</strong>{' '}
                                {apologyList
                                  .map((r) => `${r.memberName} (${r.apologyReason})`)
                                  .join(' · ')}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (mtg.id) handleSelectMeetingForMinutes(mtg.id);
                          setTab('minutes');
                        }}
                        className="px-3 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer"
                      >
                        Draft Minutes
                      </button>
                      {mtg.status !== 'archived' && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMeetingId(mtg.id);
                            setMeetingCodeTouched(true);
                            setMeetingNumber(mtg.meetingNumber);
                            setMTitle(mtg.title);
                            setMDate(mtg.date);
                            setMTime(mtg.time);
                            setMVenue(mtg.venue);
                            setMStatus(mtg.status);
                            setMChair(mtg.chairpersonName);
                            setMSec(mtg.secretaryName);
                            setMOpenPrayer(mtg.openingPrayerBy);
                            setMClosePrayer(mtg.closingPrayerBy);
                            setMAgenda(mtg.agenda);
                          }}
                          className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            </div>
          </div>
        </div>
      )}

      {tab === 'minutes' && (
        <div className="space-y-4">
          <details className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-xl p-4 text-xs text-amber-900 dark:text-amber-200">
            <summary className="font-semibold cursor-pointer flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Historical Record Verification Cautions (Click to view Secretary checks)
            </summary>
            <ul className="list-disc pl-5 mt-2 space-y-1">
              {HISTORICAL_RECORD_CAUTIONS.map((caution) => (
                <li key={caution}>{caution}</li>
              ))}
            </ul>
          </details>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                  <FileText className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  {editingMinuteId ? 'Edit Minutes Record' : 'New Structured Meeting Minutes'}
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={histBusy}
                    onClick={() => void handleImportHistoricalOctNov()}
                    className="px-2.5 py-1.5 rounded border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-[11px] font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer disabled:opacity-60"
                  >
                    {histBusy ? 'Importing Archive...' : 'Import Oct–Nov 2026 Archive'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLoadSampleTemplate(0)}
                    className="px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-[11px] font-medium hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                  >
                    Load Sample 1
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLoadSampleTemplate(1)}
                    className="px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-[11px] font-medium hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                  >
                    Load Sample 2
                  </button>
                </div>
              </div>

              {minErr && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200">
                  {minErr}
                </div>
              )}
              {minMsg && (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200">
                  {minMsg}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Linked Meeting Record
                </label>
                <select
                  value={selectedMeetingId}
                  onChange={(e) => handleSelectMeetingForMinutes(e.target.value)}
                  className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                >
                  <option value="">-- Select a meeting (create one in Meetings tab first) --</option>
                  {meetings.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.meetingNumber} · {m.title} ({m.date})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Meeting Ref
                  </label>
                  <input
                    maxLength={24}
                    value={minNumber}
                    onChange={(e) => setMinNumber(e.target.value)}
                    placeholder="SA-MTG-001"
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Date
                  </label>
                  <input
                    type="date"
                    value={minDate}
                    onChange={(e) => setMinDate(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Time
                  </label>
                  <input
                    maxLength={24}
                    value={minTime}
                    onChange={(e) => setMinTime(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Title
                  </label>
                  <input
                    maxLength={140}
                    value={minTitle}
                    onChange={(e) => setMinTitle(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Venue / Platform
                  </label>
                  <input
                    maxLength={140}
                    value={minVenue}
                    onChange={(e) => setMinVenue(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                    <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                      Auto-Attendance for {minDate}:
                    </span>{' '}
                    {minutesDateRoster.presentCount} Registered Present ·{' '}
                    {minutesDateRoster.absentCount} Did Not Attend
                  </div>
                  <button
                    type="button"
                    onClick={handleSyncMinutesAttendanceFromCheckIns}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#0E6B38]/40 dark:border-[#6EE7A0]/40 bg-white dark:bg-[#121F17] text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Sync Attendance from Check-Ins
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                      Members Present (Auto-Synced Read-Only)
                    </label>
                    <input
                      readOnly
                      maxLength={600}
                      value={attendeesList}
                      placeholder="Auto-populated from Chairperson-verified attendance"
                      className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white/70 dark:bg-[#121F17]/70 text-[#14231B] dark:text-[#EAF2EC] text-xs cursor-default"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                      Did Not Attend / Apologies (Auto-Synced Read-Only)
                    </label>
                    <input
                      readOnly
                      maxLength={400}
                      value={apologiesList}
                      placeholder="Auto-populated from absences & member apologies"
                      className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white/70 dark:bg-[#121F17]/70 text-[#14231B] dark:text-[#EAF2EC] text-xs cursor-default"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Opening Prayer Leader
                  </label>
                  <input
                    value={openingPrayerBy}
                    onChange={(e) => setOpeningPrayerBy(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Closing Prayer Leader
                  </label>
                  <input
                    value={closingPrayerBy}
                    onChange={(e) => setClosingPrayerBy(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Agenda Items
                </label>
                <textarea
                  rows={2}
                  value={agendaItems}
                  onChange={(e) => setAgendaItems(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Rough Discussion Notes
                </label>
                <textarea
                  rows={4}
                  value={discussionNotes}
                  onChange={(e) => setDiscussionNotes(e.target.value)}
                  placeholder="Enter exact discussion facts; formatter will preserve facts without inventing details."
                  className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Resolutions & Action Items
                  </label>
                  <textarea
                    rows={3}
                    value={resolutions}
                    onChange={(e) => setResolutions(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    AOB & Closing Note
                  </label>
                  <textarea
                    rows={3}
                    value={aob}
                    onChange={(e) => setAob(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={savaMinutesBusy}
                  onClick={() => void handleGenerateFormatted()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {savaMinutesBusy ? 'SAVA is writing…' : 'Generate Minutes with SAVA'}
                </button>
                <button
                  type="button"
                  disabled={minBusy}
                  onClick={() => void handleSaveMinutes('draft')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                >
                  <FileCheck className="w-3.5 h-3.5" />
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={minBusy}
                  onClick={() => void handleSaveMinutes('submitted')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Submit for Chairperson Approval
                </button>
                {(minTitle.trim() || formattedDocument.trim()) && (
                  <a
                    href={getWhatsAppShareUrl(currentDraftWhatsAppText)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#A56D0A] dark:text-[#FBBF24] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Share on WhatsApp
                  </a>
                )}
              </div>

              {formattedDocument && (
                <div className="border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-3.5 bg-[#FAFAF8] dark:bg-[#132018]">
                  <div className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] mb-2">
                    Formatted Minutes Preview (Fact-Preserved)
                  </div>
                  <textarea
                    rows={10}
                    value={formattedDocument}
                    onChange={(e) => setFormattedDocument(e.target.value)}
                    className="w-full px-3 py-2 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                  />
                </div>
              )}
            </div>

            <div className="lg:col-span-5 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
              <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                Minutes Register
              </h2>
              <div className="space-y-2.5">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#4B5E52] dark:text-[#9DB0A2] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search title, ref, or decision..."
                    className="w-full pl-9 pr-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'all' | MinutesRecord['status'])}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                >
                  <option value="all">All Statuses</option>
                  <option value="draft">Draft</option>
                  <option value="submitted">Pending Approval</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Returned for Revision</option>
                  <option value="archived">Archived</option>
                </select>
              </div>

              {filteredMinutes.length === 0 ? (
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-8 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
                  No minutes records found.
                </p>
              ) : (
                <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                  {filteredMinutes.map((m) => (
                    <div key={m.id} className="py-3 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                          {m.meetingNumber} · {m.meetingTitle}
                        </span>
                        <span className="font-medium text-[#0E6B38] dark:text-[#6EE7A0] whitespace-nowrap">
                          {getMinutesStatusLabel(m.status)}
                        </span>
                      </div>
                      <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                        {m.meetingDate} · {m.meetingTime}
                      </div>
                      {m.rejectionReason && (
                        <div className="text-red-700 dark:text-red-400">
                          Chairperson note: {m.rejectionReason}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {(m.status === 'draft' || m.status === 'rejected' || m.status === 'submitted') && (
                          <button
                            type="button"
                            onClick={() => editExistingMinute(m)}
                            className="px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                          >
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => exportMinutesPdf(m)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          PDF
                        </button>
                        <a
                          href={getWhatsAppShareUrl(formatWhatsAppMinutes(m))}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] text-[#A56D0A] dark:text-[#FBBF24] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]"
                        >
                          <Share2 className="w-3 h-3" />
                          WhatsApp
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
