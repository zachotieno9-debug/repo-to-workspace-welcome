import { useEffect, useMemo, useRef, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  FileCheck2,
  FileText,
  Mail,
  MessageSquare,
  Phone,
  RotateCcw,
  Send,
  Share2,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Users,
  X,
} from 'lucide-react';
import type {
  AnnouncementRecord,
  AttendanceCheckInRecord,
  AuditLogRecord,
  ContributionRecord,
  DigitalReceipt,
  DirectoryMember,
  FraudAlertRecord,
  FundCategory,
  GroupConfig,
  InAppNotificationRecord,
  KbChunkRecord,
  LedgerTransaction,
  LoanClearanceCertificateRecord,
  LoanRecord,
  MeetingRecord,
  MinutesRecord,
  NoticeReceiptRecord,
  OfficialContactsSupportDoc,
  RepaymentRecord,
  TransactionDirection,
  TransactionType,
  UserAccount,
} from '../types/portal';
import {
  buildResolvedSupportContacts,
  getSuggestedQuestionsForRole,
  SAVA_IDENTITY,
  type OfficialContactInfo,
} from '../lib/savaDirectory';
import {
  resolveOfficialContactsForKey,
  submitSavaFeedback,
  type SavaPersonalSummaryPayload,
} from '../lib/savaClient';
import {
  runLocalSavaEngine,
  type SavaNavigationTarget,
  type SavaWorkflowTrigger,
} from '../lib/savaLocalEngine';
import {
  calculateContributionSplit,
  computeMemberFinancialSummary,
  computeWeeklyContributionStatus,
  formatKes,
  getTodayNairobiIso,
  getWhatsAppShareUrl,
  parseMpesaSms,
} from '../lib/accounting';
import {
  getExpectedPenaltyForPhase,
  type MondayAttendancePhase,
  type NairobiClockState,
} from '../lib/attendanceSchedule';
import { formatWhatsAppMinutes } from '../lib/minutesGenerator';
import { askSava, generateSavaMinutes } from '../lib/sava.functions';
import { auth } from '../lib/firebaseAuth';
import {
  clearSavaMemory,
  readSavaMemory,
  trimSavaMemory,
  writeSavaMemory,
} from '../lib/savaMemory';
import {
  postContributionWithLedger,
  postStandaloneTransaction,
  reverseTransaction,
  saveMeeting,
  saveMinutes,
  submitSelfAttendanceCheckIn,
} from '../lib/portalService';
import {
  exportMinutesPdf,
  exportReceiptPdf,
  exportStatementPdf,
  exportUserManualPdf,
} from '../lib/pdfExport';
import { importHistoricalMinutesArchive } from '../lib/historicalMinutesImport';

interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  status?: 'answered' | 'insufficient_knowledge' | 'out_of_scope' | 'auth_required_personal';
  citedSources?: string[];
  contacts?: OfficialContactInfo[];
  recommendedOfficialKey?: string;
  offerPdfStatement?: boolean;
  offerUserManualPdf?: boolean;
  personalSummary?: SavaPersonalSummaryPayload | null;
  matchingReceipts?: DigitalReceipt[];
  offerCheckInAction?: {
    weekDate: string;
    phase: MondayAttendancePhase;
    label: string;
  } | null;
  navigationActions?: SavaNavigationTarget[];
  workflowTrigger?: SavaWorkflowTrigger | null;
  questionContext?: string;
  feedback?: 'helpful' | 'not_helpful';
}

export interface SavaChatbotProps {
  userAccount: UserAccount;
  allUsers: UserAccount[];
  directory: DirectoryMember[];
  groupConfig: GroupConfig;
  meetings: MeetingRecord[];
  minutes: MinutesRecord[];
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  receipts: DigitalReceipt[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  announcements: AnnouncementRecord[];
  attendanceRecords: AttendanceCheckInRecord[];
  auditLogs: AuditLogRecord[];
  clockState: NairobiClockState;
  officialContacts: OfficialContactsSupportDoc | null;
  approvedKbChunks: KbChunkRecord[];
  fraudAlerts?: FraudAlertRecord[];
  clearanceCertificates?: LoanClearanceCertificateRecord[];
  notifications?: InAppNotificationRecord[];
  noticeReceipts?: NoticeReceiptRecord[];
  onNavigate: (target: SavaNavigationTarget) => void;
  defaultOpen?: boolean;
  onCloseRequest?: () => void;
}

type ActivePanelTab = 'chat' | 'directory' | 'mpesa' | 'reversal' | 'minutes';

function nowTimeLabel(): string {
  try {
    return new Intl.DateTimeFormat('en-KE', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toTimeString().slice(0, 5);
  }
}

function makeWelcomeMessage(userAccount: UserAccount): ChatMessageItem {
  return {
    id: 'sava_welcome',
    role: 'assistant',
    text: `Hello ${userAccount.displayName}! (${userAccount.role.toUpperCase()} · ${userAccount.memberCode})\n\n${SAVA_IDENTITY.welcomeMessage}`,
    timestamp: nowTimeLabel(),
    status: 'answered',
  };
}

function SupportContactCard({ contact }: { contact: OfficialContactInfo }) {
  return (
    <div className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] p-2.5 space-y-1.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
          {contact.title}
          {contact.officerName ? ` · ${contact.officerName}` : ''}
        </span>
        <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] truncate">
          {contact.roleSubtitle}
        </span>
      </div>
      {contact.configNotice && (
        <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">{contact.configNotice}</p>
      )}
      <div className="flex flex-wrap gap-1.5">
        {contact.phoneTel && contact.phoneDisplay && (
          <a
            href={contact.phoneTel}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-md bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D] transition-colors"
          >
            <Phone className="w-3.5 h-3.5 shrink-0" />
            <span>Call {contact.phoneDisplay}</span>
          </a>
        )}
        {contact.whatsappUrl && (
          <a
            href={contact.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-md border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] dark:border-[#6EE7A0] font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors"
          >
            <MessageSquare className="w-3.5 h-3.5 shrink-0" />
            <span>WhatsApp</span>
          </a>
        )}
        {contact.emailHref && contact.email && (
          <a
            href={contact.emailHref}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-md bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D] transition-colors break-all"
          >
            <Mail className="w-3.5 h-3.5 shrink-0" />
            <span>{contact.email}</span>
          </a>
        )}
      </div>
    </div>
  );
}

const MINUTES_WIZARD_STEP_TITLES = [
  '1. Meeting Number',
  '2. Meeting Title',
  '3. Meeting Date',
  '4. Meeting Time (EAT)',
  '5. Venue / Platform',
  '6. Chairperson Name',
  '7. Opening Prayer Leader',
  '8. Members Present',
  '9. Apologies & Absences',
  '10. Agenda Items',
  '11. Deliberations & Discussion Notes',
  '12. Resolutions & Action Items',
  '13. AOB, Closing Note & Prayer',
] as const;

export function SavaChatbot({
  userAccount,
  allUsers,
  directory,
  groupConfig,
  meetings,
  minutes,
  contributions,
  transactions,
  receipts,
  loans,
  repayments,
  announcements,
  attendanceRecords,
  auditLogs,
  clockState,
  officialContacts,
  approvedKbChunks,
  fraudAlerts = [],
  clearanceCertificates = [],
  notifications = [],
  noticeReceipts = [],
  onNavigate,
  defaultOpen = false,
  onCloseRequest,
}: SavaChatbotProps) {
  const askSavaGroq = useServerFn(askSava);
  const generateMinutesWithSava = useServerFn(generateSavaMinutes);
  const [open, setOpen] = useState(defaultOpen);
  const [activeTab, setActiveTab] = useState<ActivePanelTab>('chat');
  const [messages, setMessages] = useState<ChatMessageItem[]>(() => [
    makeWelcomeMessage(userAccount),
  ]);
  const [input, setInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState('');
  const [pdfBusyId, setPdfBusyId] = useState<string | null>(null);
  const [checkInBusyId, setCheckInBusyId] = useState<string | null>(null);
  const [histBusy, setHistBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState('');

  // Treasurer M-Pesa SMS Wizard State
  const [mpesaSmsText, setMpesaSmsText] = useState('');
  const [mpesaCode, setMpesaCode] = useState('');
  const [mpesaAmount, setMpesaAmount] = useState(String(groupConfig.weeklyContributionKes));
  const [mpesaDate, setMpesaDate] = useState(getTodayNairobiIso());
  const [mpesaTime, setMpesaTime] = useState('');
  const [mpesaSenderName, setMpesaSenderName] = useState('');
  const [mpesaSenderPhone, setMpesaSenderPhone] = useState('');
  const [mpesaMatchStatus, setMpesaMatchStatus] = useState<
    'exact' | 'unambiguous' | 'ambiguous' | 'unmatched' | 'idle'
  >('idle');
  const [mpesaCandidates, setMpesaCandidates] = useState<Array<{ uid: string; displayName: string }>>([]);
  const [mpesaEntryMode, setMpesaEntryMode] = useState<'contribution' | 'standalone'>('contribution');
  const [mpesaMemberUid, setMpesaMemberUid] = useState('');
  const [mpesaStorageLabel, setMpesaStorageLabel] = useState('M-Shwari (Temporary Storage)');
  const [mpesaNotes, setMpesaNotes] = useState('');
  const [mpesaStandaloneType, setMpesaStandaloneType] = useState<TransactionType>('mshwari_deposit');
  const [mpesaStandaloneDirection, setMpesaStandaloneDirection] =
    useState<TransactionDirection>('credit');
  const [mpesaStandaloneCategory, setMpesaStandaloneCategory] =
    useState<FundCategory>('mshwari_holding');
  const [mpesaConfirmed, setMpesaConfirmed] = useState(false);
  const [mpesaBusy, setMpesaBusy] = useState(false);
  const [mpesaError, setMpesaError] = useState('');
  const [mpesaPostedReceipt, setMpesaPostedReceipt] = useState<DigitalReceipt | null>(null);

  // Treasurer Reversal Wizard State
  const [revSearch, setRevSearch] = useState('');
  const [revSelectedTxId, setRevSelectedTxId] = useState('');
  const [revReason, setRevReason] = useState('');
  const [revBusy, setRevBusy] = useState(false);
  const [revError, setRevError] = useState('');
  const [revSuccess, setRevSuccess] = useState('');

  // Secretary 13-Step Guided Minutes Interview State
  const [wizStep, setWizStep] = useState(0); // 0..12, 13 = final preview
  const [wizMeetingNumber, setWizMeetingNumber] = useState(
    `SA-MTG-${String(meetings.length + 1).padStart(3, '0')}`
  );
  const [wizTitle, setWizTitle] = useState('Weekly Cooperative Meeting');
  const [wizDate, setWizDate] = useState(getTodayNairobiIso());
  const [wizTime, setWizTime] = useState(groupConfig.meetingTime || '9:10 PM EAT');
  const [wizVenue, setWizVenue] = useState('Google Meet (Virtual)');
  const [wizChairName, setWizChairName] = useState(
    () =>
      directory.find((m) => m.role === 'chairperson' && m.status === 'approved')?.displayName ||
      'David Oliver'
  );
  const [wizOpenPrayer, setWizOpenPrayer] = useState('');
  const [wizAttendeesText, setWizAttendeesText] = useState('');
  const [wizSelectedAttUids, setWizSelectedAttUids] = useState<string[]>([]);
  const [wizApologies, setWizApologies] = useState('');
  const [wizAgenda, setWizAgenda] = useState('');
  const [wizDiscussion, setWizDiscussion] = useState('');
  const [wizResolutions, setWizResolutions] = useState('');
  const [wizAob, setWizAob] = useState('');
  const [wizClosingNote, setWizClosingNote] = useState('');
  const [wizClosingPrayer, setWizClosingPrayer] = useState('');
  const [wizBusy, setWizBusy] = useState(false);
  const [wizError, setWizError] = useState('');
  const [formattedWizardPreview, setFormattedWizardPreview] = useState('');
  const [wizSavedMinute, setWizSavedMinute] = useState<MinutesRecord | null>(null);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const isTreasurer = userAccount.role === 'treasurer' || userAccount.role === 'admin';
  const isSecretary = userAccount.role === 'secretary' || userAccount.role === 'admin';
  const isChairperson = userAccount.role === 'chairperson' || userAccount.role === 'admin';

  const approvedMembers = useMemo(
    () => directory.filter((m) => m.status === 'approved'),
    [directory]
  );

  const suggestedQuestions = useMemo(
    () => getSuggestedQuestionsForRole(userAccount.role),
    [userAccount.role]
  );

  const resolvedContactsList = useMemo(
    () => Object.values(buildResolvedSupportContacts(officialContacts)),
    [officialContacts]
  );

  useEffect(() => {
    if (open && activeTab === 'chat') {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open, activeTab]);

  useEffect(() => {
    if (open && activeTab === 'chat') {
      const id = window.setTimeout(() => inputRef.current?.focus(), 80);
      return () => window.clearTimeout(id);
    }
  }, [open, activeTab]);

  useEffect(() => {
    const restored = readSavaMemory(userAccount.uid);
    setMessages([makeWelcomeMessage(userAccount), ...restored]);
    setChatError('');
    // A signed-in account change must load only that account's private browser memory.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userAccount.uid]);

  const updateMessages = (
    updater: (previous: ChatMessageItem[]) => ChatMessageItem[]
  ) => {
    setMessages((previous) => {
      const next = updater(previous);
      const retained = trimSavaMemory(next.filter((message) => message.id !== 'sava_welcome'));
      writeSavaMemory(userAccount.uid, retained);
      return [makeWelcomeMessage(userAccount), ...retained];
    });
  };

  const handleReset = () => {
    clearSavaMemory(userAccount.uid);
    setMessages([makeWelcomeMessage(userAccount)]);
    setChatError('');
    setActionNotice('');
    setActiveTab('chat');
  };

  const handleDownloadOwnStatementPdf = async (
    msgId: string,
    summaryHint?: SavaPersonalSummaryPayload | null
  ) => {
    setPdfBusyId(msgId);
    setActionNotice('');
    try {
      const myTxs = transactions.filter((t) => t.memberUid === userAccount.uid);
      const liveSummary = computeMemberFinancialSummary(
        userAccount.uid,
        transactions,
        contributions,
        loans,
        repayments
      );

      const creditsKes = myTxs
        .filter((t) => t.status === 'posted' && t.direction === 'credit')
        .reduce((acc, t) => acc + t.amountKes, 0);
      const debitsKes = myTxs
        .filter((t) => t.status === 'posted' && t.direction === 'debit')
        .reduce((acc, t) => acc + t.amountKes, 0);

      const todayStr = getTodayNairobiIso();
      await exportStatementPdf({
        title: `PERSONAL MEMBER STATEMENT — ${userAccount.displayName.toUpperCase()} (${userAccount.memberCode})`,
        dateRangeLabel: `All Recorded Entries to ${todayStr}`,
        openingBalanceKes: 0,
        creditsKes,
        debitsKes,
        closingBalanceKes:
          summaryHint?.individualSavingsBalanceKes ?? liveSummary.individualSavingsBalanceKes,
        outstandingLoansKes: summaryHint?.outstandingLoanKes ?? liveSummary.outstandingLoanKes,
        transactions: myTxs,
      });
      setActionNotice('Your formatted personal statement PDF has been generated.');
    } catch (err) {
      setActionNotice(
        err instanceof Error
          ? err.message
          : 'Could not generate statement PDF. Try from My Member Account → Statement.'
      );
    } finally {
      setPdfBusyId(null);
    }
  };

  const handleSelfCheckInFromSava = async (
    msgId: string,
    action: { weekDate: string; phase: MondayAttendancePhase; label: string }
  ) => {
    setCheckInBusyId(msgId);
    setActionNotice('');
    try {
      const expected = getExpectedPenaltyForPhase(
        action.phase,
        groupConfig.latePenaltyKes,
        groupConfig.absencePenaltyKes
      );
      await submitSelfAttendanceCheckIn({
        member: userAccount,
        weekDate: action.weekDate,
        status: expected.status,
        proposedPenaltyKes: expected.penaltyKes,
        notes: `Submitted via SAVA Monday check-in (${clockState.timeFormatted}).`,
      });
      updateMessages((prev) => [
        ...prev,
        {
          id: `checkin_ok_${Date.now()}`,
          role: 'assistant',
          text: `Check-in recorded for Monday ${action.weekDate} (${expected.status.toUpperCase()}). Your record is queued for Chairperson verification.`,
          timestamp: nowTimeLabel(),
          status: 'answered',
          citedSources: ['Live Monday Attendance Ledger'],
        },
      ]);
    } catch (err) {
      setActionNotice(
        err instanceof Error ? err.message : 'Unable to submit check-in right now.'
      );
    } finally {
      setCheckInBusyId(null);
    }
  };

  const handleRunHistoricalImport = async () => {
    if (!isSecretary || histBusy) return;
    setHistBusy(true);
    setActionNotice('');
    try {
      const res = await importHistoricalMinutesArchive(userAccount);
      updateMessages((prev) => [
        ...prev,
        {
          id: `hist_ok_${Date.now()}`,
          role: 'assistant',
          text: `Historical Oct–Nov 2026 minutes sync finished: ${res.imported} imported into Submitted status (awaiting Chairperson approval), ${res.skipped} already present and skipped cleanly.`,
          timestamp: nowTimeLabel(),
          status: 'answered',
          citedSources: ['Historical Minutes Archive (Oct–Nov 2026)'],
          navigationActions: [
            { nav: 'secretary', subTab: 'minutes', label: 'Open Minutes Studio' },
          ],
        },
      ]);
    } catch (err) {
      setActionNotice(
        err instanceof Error ? err.message : 'Failed to import Oct–Nov 2026 archive.'
      );
    } finally {
      setHistBusy(false);
    }
  };

  const handleSend = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || chatBusy) return;

    const userMsg: ChatMessageItem = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: clean,
      timestamp: nowTimeLabel(),
    };
    const history = trimSavaMemory([
      ...messages.filter((message) => message.id !== 'sava_welcome'),
      userMsg,
    ]);

    updateMessages((prev) => [...prev, userMsg]);
    setInput('');
    setActionNotice('');
    setChatError('');
    setChatBusy(true);

    // The local engine supplies only safe portal actions; Groq writes every answer.
    const result = runLocalSavaEngine({
      query: clean,
      userAccount,
      allUsers,
      directory,
      groupConfig,
      meetings,
      minutes,
      contributions,
      transactions,
      receipts,
      loans,
      repayments,
      announcements,
      attendanceRecords,
      auditLogs,
      clockState,
      officialContacts,
      approvedKbChunks,
      fraudAlerts,
      clearanceCertificates,
      notifications,
      noticeReceipts,
    });

    try {
      const summary = computeMemberFinancialSummary(
        userAccount.uid,
        transactions,
        contributions,
        loans,
        repayments,
        attendanceRecords
      );
      const terms = Array.from(
        new Set(clean.toLowerCase().match(/[a-z0-9]{4,}/g) || [])
      );
      const knowledge = approvedKbChunks
        .map((chunk) => {
          const haystack = `${chunk.docTitle} ${chunk.sectionTitle} ${chunk.keywords} ${chunk.content}`.toLowerCase();
          const score = terms.reduce(
            (total, term) => total + (haystack.includes(term) ? 1 : 0),
            0
          );
          return { chunk, score };
        })
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
        .map(({ chunk }) => ({
          source: `${chunk.docTitle} · ${chunk.sectionTitle}`,
          content: chunk.content.slice(0, 2000),
        }));

      const firebaseUser = auth.currentUser;
      const token = firebaseUser ? await firebaseUser.getIdToken() : '';
      if (!token) throw new Error('Your session has expired. Please sign in again.');

      const response = await askSavaGroq({
        data: {
          uid: userAccount.uid,
          messages: history.map((message) => ({
            role: message.role,
            content: message.text,
          })),
          context: {
            memberName: userAccount.displayName,
            memberCode: userAccount.memberCode,
            role: userAccount.role,
            groupRules: `Weekly contribution KSh ${groupConfig.weeklyContributionKes}; growth ${groupConfig.growthPercentage}%; savings ${groupConfig.savingsPercentage}%; late penalty KSh ${groupConfig.latePenaltyKes}; absence penalty KSh ${groupConfig.absencePenaltyKes}; meetings ${groupConfig.meetingDay} at ${groupConfig.meetingTime}; loan eligibility ${groupConfig.loanEligibilityMonths} months; loan interest ${groupConfig.loanInterestRatePercent}% (${groupConfig.loanInterestPolicyNote}).`,
            financialSummary: `Individual savings KSh ${summary.individualSavingsBalanceKes}; outstanding loans KSh ${summary.outstandingLoanKes}; net penalties owed KSh ${summary.netFinesOwedKes}.`,
            knowledge,
          },
        },
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.error || !response.reply) {
        throw new Error(response.error || "SAVA couldn't reply right now. Please try again.");
      }

      const contacts = resolveOfficialContactsForKey(
        result.recommendedOfficial,
        officialContacts
      );
      const assistantMsg: ChatMessageItem = {
        id: `a_${Date.now() + 1}`,
        role: 'assistant',
        text: response.reply,
        timestamp: nowTimeLabel(),
        status: 'answered',
        citedSources:
          knowledge.length > 0 ? knowledge.map((item) => item.source) : result.citedSources,
        contacts,
        recommendedOfficialKey: result.recommendedOfficial,
        offerPdfStatement: result.offerPdfStatement,
        offerUserManualPdf: result.offerUserManualPdf,
        personalSummary: result.personalSummary,
        matchingReceipts: result.matchingReceipts,
        offerCheckInAction: result.offerCheckInAction,
        navigationActions: result.navigationActions,
        workflowTrigger: result.workflowTrigger,
        questionContext: clean,
      };

      updateMessages((prev) => [...prev, assistantMsg]);

      if (result.workflowTrigger === 'start_mpesa_wizard' && isTreasurer) {
        setActiveTab('mpesa');
      } else if (result.workflowTrigger === 'start_reversal_wizard' && isTreasurer) {
        setActiveTab('reversal');
      } else if (result.workflowTrigger === 'start_minutes_wizard' && isSecretary) {
        setActiveTab('minutes');
      } else {
        setActiveTab('chat');
      }
    } catch (error) {
      setChatError(
        error instanceof Error
          ? error.message
          : "SAVA couldn't reply right now. Please try again."
      );
    } finally {
      setChatBusy(false);
    }
  };

  const handleFeedback = async (msgId: string, rating: 'helpful' | 'not_helpful') => {
    const target = messages.find((m) => m.id === msgId);
    if (!target || target.feedback) return;

    updateMessages((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, feedback: rating } : m))
    );

    try {
      await submitSavaFeedback({
        rating,
        questionSummary: target.questionContext || 'General SAVA inquiry',
        responseExcerpt: target.text,
        citedDocs: target.citedSources || [],
        routedContact: target.recommendedOfficialKey || 'none',
        callerUid: userAccount.uid,
        callerRole: userAccount.role,
      });
    } catch {
      // Non-fatal
    }
  };

  // ===========================================================================
  // TREASURER M-PESA WIZARD HANDLERS
  // ===========================================================================
  const handleParseSmsWizard = () => {
    setMpesaError('');
    setMpesaPostedReceipt(null);
    const parsed = parseMpesaSms(mpesaSmsText, approvedMembers);
    if (!parsed.ok) {
      setMpesaMatchStatus('unmatched');
      setMpesaError(
        'Could not detect a valid M-Pesa confirmation code and KSh amount. Please enter details manually.'
      );
      return;
    }

    setMpesaCode(parsed.code);
    if (parsed.amountKes) setMpesaAmount(String(parsed.amountKes));
    if (parsed.txDate) setMpesaDate(parsed.txDate);
    setMpesaTime(parsed.txTime || '');
    setMpesaSenderName(parsed.senderName || '');
    setMpesaSenderPhone(parsed.senderPhone || '');
    setMpesaMatchStatus(parsed.matchStatus);
    setMpesaCandidates(parsed.candidateMembers);

    if (
      (parsed.matchStatus === 'exact' || parsed.matchStatus === 'unambiguous') &&
      parsed.matchedMemberUid
    ) {
      setMpesaMemberUid(parsed.matchedMemberUid);
      setMpesaEntryMode('contribution');
    } else {
      setMpesaMemberUid('');
    }
  };

  const duplicateRefHit = useMemo(() => {
    const cleanRef = mpesaCode.trim().toUpperCase();
    if (!cleanRef) return false;
    return (
      contributions.some(
        (c) => c.status === 'posted' && c.referenceCode.trim().toUpperCase() === cleanRef
      ) ||
      transactions.some(
        (t) => t.status === 'posted' && t.referenceNumber.trim().toUpperCase() === cleanRef
      )
    );
  }, [contributions, mpesaCode, transactions]);

  const selectedMemberWeeklyStatus = useMemo(() => {
    if (!mpesaMemberUid || mpesaEntryMode !== 'contribution') return null;
    return computeWeeklyContributionStatus(mpesaMemberUid, contributions, groupConfig);
  }, [contributions, groupConfig, mpesaEntryMode, mpesaMemberUid]);

  const handleSubmitMpesaWizard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isTreasurer || mpesaBusy) return;
    setMpesaError('');

    const amt = Number(mpesaAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setMpesaError('Enter a valid positive KES amount.');
      return;
    }
    if (!mpesaCode.trim()) {
      setMpesaError('Enter the M-Pesa transaction reference code.');
      return;
    }
    if (!mpesaConfirmed) {
      setMpesaError('Please tick the confirmation checkbox before posting.');
      return;
    }

    setMpesaBusy(true);
    try {
      const targetMember = approvedMembers.find((m) => m.uid === mpesaMemberUid);

      if (mpesaEntryMode === 'contribution') {
        if (!targetMember) {
          setMpesaError('Select a verified approved member before posting a contribution.');
          setMpesaBusy(false);
          return;
        }
        const notesMerged = [
          mpesaNotes.trim(),
          mpesaSenderName ? `Sender: ${mpesaSenderName}` : '',
          mpesaSenderPhone ? `Phone: ${mpesaSenderPhone}` : '',
          mpesaTime ? `Time: ${mpesaTime}` : '',
        ]
          .filter(Boolean)
          .join(' · ');

        const receiptNum = await postContributionWithLedger({
          memberUid: targetMember.uid,
          memberName: targetMember.displayName,
          weekDate: mpesaDate,
          totalAmountKes: amt,
          config: groupConfig,
          storageAccountLabel: mpesaStorageLabel,
          referenceCode: mpesaCode.trim().toUpperCase(),
          notes: notesMerged || 'Posted via SAVA M-Pesa SMS Wizard',
          actor: userAccount,
        });

        const { growthAllocationKes, savingsAllocationKes } = calculateContributionSplit(
          amt,
          groupConfig.growthPercentage,
          groupConfig.savingsPercentage
        );

        const syntheticReceipt: DigitalReceipt = {
          receiptNumber: receiptNum,
          transactionId: mpesaCode.trim().toUpperCase(),
          memberUid: targetMember.uid,
          memberName: targetMember.displayName,
          category: 'Weekly Contribution',
          amountKes: amt,
          growthSplitKes: growthAllocationKes,
          savingsSplitKes: savingsAllocationKes,
          storageAccountLabel: mpesaStorageLabel,
          manualEntryNotice:
            'Manually recorded by Treasurer; not automatically verified via bank/M-Shwari API.',
          issuedByUid: userAccount.uid,
          issuedByName: userAccount.displayName,
          receiptDate: mpesaDate,
          status: 'valid',
        };
        setMpesaPostedReceipt(syntheticReceipt);
      } else {
        await postStandaloneTransaction({
          memberUid: 'GROUP',
          memberName: mpesaSenderName || 'Success Allies Group',
          transactionDate: mpesaDate,
          type: mpesaStandaloneType,
          direction: mpesaStandaloneDirection,
          fundCategory: mpesaStandaloneCategory,
          amountKes: amt,
          referenceNumber: mpesaCode.trim().toUpperCase(),
          description:
            mpesaNotes.trim() ||
            `Standalone ${mpesaStandaloneType} (${mpesaSenderName || 'Group entry'})`,
          issueReceipt: false,
          actor: userAccount,
        });
        setMpesaPostedReceipt(null);
      }

      setMpesaSmsText('');
      setMpesaCode('');
      setMpesaConfirmed(false);
      setActionNotice('Transaction posted cleanly to Firestore ledger.');
    } catch (err) {
      setMpesaError(err instanceof Error ? err.message : 'Failed to post transaction.');
    } finally {
      setMpesaBusy(false);
    }
  };

  // ===========================================================================
  // TREASURER REVERSAL WIZARD HANDLERS
  // ===========================================================================
  const postedTransactionsForReversal = useMemo(() => {
    const q = revSearch.trim().toLowerCase();
    return transactions
      .filter((t) => t.status === 'posted' && t.type !== 'reversal')
      .filter((t) => {
        if (!q) return true;
        return (
          t.memberName.toLowerCase().includes(q) ||
          t.referenceNumber.toLowerCase().includes(q) ||
          t.receiptNumber.toLowerCase().includes(q) ||
          t.type.toLowerCase().includes(q)
        );
      })
      .slice(0, 12);
  }, [revSearch, transactions]);

  const selectedReversalTx = useMemo(
    () => transactions.find((t) => t.id === revSelectedTxId) || null,
    [revSelectedTxId, transactions]
  );

  const companionReversalTxs = useMemo(() => {
    if (!selectedReversalTx || !selectedReversalTx.receiptNumber) return [];
    return transactions.filter(
      (t) =>
        t.id !== selectedReversalTx.id &&
        t.status === 'posted' &&
        t.receiptNumber === selectedReversalTx.receiptNumber
    );
  }, [selectedReversalTx, transactions]);

  const linkedContrib = useMemo(() => {
    if (!selectedReversalTx?.receiptNumber) return null;
    return (
      contributions.find(
        (c) => c.receiptNumber === selectedReversalTx.receiptNumber && c.status === 'posted'
      ) || null
    );
  }, [contributions, selectedReversalTx]);

  const linkedReceipt = useMemo(() => {
    if (!selectedReversalTx?.receiptNumber) return null;
    return (
      receipts.find(
        (r) => r.receiptNumber === selectedReversalTx.receiptNumber && r.status === 'valid'
      ) || null
    );
  }, [receipts, selectedReversalTx]);

  const handleConfirmReversalWizard = async () => {
    if (!isTreasurer || !selectedReversalTx || revBusy) return;
    setRevError('');
    setRevSuccess('');
    if (revReason.trim().length < 3) {
      setRevError('Please enter a clear reversal reason (at least 3 characters).');
      return;
    }
    setRevBusy(true);
    try {
      await reverseTransaction({
        tx: selectedReversalTx,
        companionTxs: companionReversalTxs,
        reason: revReason.trim(),
        actor: userAccount,
        linkedContributionId: linkedContrib?.id,
        linkedReceiptId: linkedReceipt?.id,
      });
      setRevSuccess(
        `Reversed entry ${selectedReversalTx.referenceNumber || selectedReversalTx.id} cleanly with full audit log.`
      );
      setRevSelectedTxId('');
      setRevReason('');
    } catch (err) {
      setRevError(err instanceof Error ? err.message : 'Could not complete reversal.');
    } finally {
      setRevBusy(false);
    }
  };

  // ===========================================================================
  // SECRETARY 13-STEP MINUTES WIZARD HELPERS
  // ===========================================================================
  const resolvedAttendeesList = useMemo(() => {
    const pickedNames = approvedMembers
      .filter((m) => wizSelectedAttUids.includes(m.uid))
      .map((m) => `${m.displayName} (${m.role})`);
    const extra = wizAttendeesText.trim();
    return [pickedNames.join(', '), extra].filter(Boolean).join('; ');
  }, [approvedMembers, wizAttendeesText, wizSelectedAttUids]);

  const wizardMinutesInput = useMemo(
    () => ({
      meetingNumber: wizMeetingNumber,
      meetingTitle: wizTitle,
      meetingDate: wizDate,
      meetingTime: wizTime,
      venue: wizVenue,
      attendeesList: resolvedAttendeesList,
      apologiesList: wizApologies,
      openingPrayerBy: wizOpenPrayer,
      agendaItems: wizAgenda,
      discussionNotes: wizDiscussion,
      resolutions: wizResolutions,
      aob: wizAob,
      closingNote: wizClosingNote,
      closingPrayerBy: wizClosingPrayer,
      authoredByName: userAccount.displayName,
    }),
    [
      resolvedAttendeesList,
      userAccount.displayName,
      wizAgenda,
      wizAob,
      wizApologies,
      wizClosingNote,
      wizClosingPrayer,
      wizDate,
      wizDiscussion,
      wizMeetingNumber,
      wizOpenPrayer,
      wizResolutions,
      wizTime,
      wizTitle,
      wizVenue,
    ]
  );

  const handleGenerateWizardMinutes = async () => {
    if (!isSecretary || wizBusy) return;
    setWizBusy(true);
    setWizError('');
    try {
      const firebaseUser = auth.currentUser;
      const token = firebaseUser ? await firebaseUser.getIdToken() : '';
      if (!token) throw new Error('Your session has expired. Please sign in again.');
      const response = await generateMinutesWithSava({
        data: { uid: userAccount.uid, minutes: wizardMinutesInput },
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.error || !response.minutesText) {
        throw new Error(response.error || 'SAVA could not format the minutes right now.');
      }
      setFormattedWizardPreview(response.minutesText);
      setWizStep(13);
    } catch (error) {
      setWizError(
        error instanceof Error ? error.message : 'SAVA could not format the minutes right now.'
      );
    } finally {
      setWizBusy(false);
    }
  };

  const handleSaveWizardMinutes = async (targetStatus: 'draft' | 'submitted') => {
    if (!isSecretary || wizBusy) return;
    setWizError('');
    if (!wizMeetingNumber.trim() || !wizTitle.trim() || !wizDate.trim() || !wizVenue.trim()) {
      setWizError('Meeting Number, Title, Date, and Venue are required.');
      return;
    }

    setWizBusy(true);
    try {
      const attendeesCount =
        wizSelectedAttUids.length > 0
          ? wizSelectedAttUids.length
          : resolvedAttendeesList
            ? resolvedAttendeesList.split(/[,;]/).filter((s) => s.trim()).length
            : 0;

      const meetingId = await saveMeeting(
        {
          meetingNumber: wizMeetingNumber.trim(),
          title: wizTitle.trim(),
          date: wizDate.trim(),
          time: wizTime.trim() || '9:10 PM EAT',
          venue: wizVenue.trim(),
          status: 'completed',
          chairpersonName: wizChairName.trim() || 'Chairperson',
          secretaryName: userAccount.displayName,
          openingPrayerBy: wizOpenPrayer.trim(),
          closingPrayerBy: wizClosingPrayer.trim(),
          agenda: wizAgenda.trim() || 'Agenda items recorded in minutes.',
          attendeesCount,
          apologiesNote: wizApologies.trim(),
        },
        userAccount
      );

      const minuteId = await saveMinutes(
        {
          meetingId,
          meetingNumber: wizMeetingNumber.trim(),
          meetingTitle: wizTitle.trim(),
          meetingDate: wizDate.trim(),
          meetingTime: wizTime.trim() || '9:10 PM EAT',
          venue: wizVenue.trim(),
          attendeesList: resolvedAttendeesList,
          apologiesList: wizApologies.trim(),
          openingPrayerBy: wizOpenPrayer.trim(),
          agendaItems: wizAgenda.trim(),
          discussionNotes: wizDiscussion.trim(),
          resolutions: wizResolutions.trim(),
          aob: wizAob.trim(),
          closingNote: wizClosingNote.trim(),
          closingPrayerBy: wizClosingPrayer.trim(),
          formattedDocument: formattedWizardPreview,
          status: targetStatus,
          rejectionReason: '',
        },
        userAccount
      );

      const savedObj: MinutesRecord = {
        id: minuteId,
        meetingId,
        meetingNumber: wizMeetingNumber.trim(),
        meetingTitle: wizTitle.trim(),
        meetingDate: wizDate.trim(),
        meetingTime: wizTime.trim() || '9:10 PM EAT',
        venue: wizVenue.trim(),
        attendeesList: resolvedAttendeesList,
        apologiesList: wizApologies.trim(),
        openingPrayerBy: wizOpenPrayer.trim(),
        agendaItems: wizAgenda.trim(),
        discussionNotes: wizDiscussion.trim(),
        resolutions: wizResolutions.trim(),
        aob: wizAob.trim(),
        closingNote: wizClosingNote.trim(),
        closingPrayerBy: wizClosingPrayer.trim(),
        formattedDocument: formattedWizardPreview,
        status: targetStatus,
        rejectionReason: '',
        authoredByUid: userAccount.uid,
        authoredByName: userAccount.displayName,
        approvedByUid: '',
        approvedByName: '',
      };

      setWizSavedMinute(savedObj);
      setActionNotice(
        targetStatus === 'submitted'
          ? `Minutes ${savedObj.meetingNumber} submitted for Chairperson approval.`
          : `Minutes ${savedObj.meetingNumber} saved as Secretary Draft.`
      );
    } catch (err) {
      setWizError(err instanceof Error ? err.message : 'Failed to save minutes.');
    } finally {
      setWizBusy(false);
    }
  };

  const positionClass = 'bottom-20 right-4 lg:bottom-5 lg:right-5';

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open Success Allies Virtual Assistant (SAVA)"
        className={`no-print fixed ${positionClass} z-40 inline-flex items-center gap-2 px-4 py-3 min-h-[46px] rounded-full bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs sm:text-sm font-semibold shadow-lg transition-transform active:scale-95 cursor-pointer`}
      >
        <MessageSquare className="w-4 h-4 shrink-0" />
        <span className="whitespace-nowrap">Ask SAVA</span>
      </button>
    );
  }

  return (
    <section
      aria-label="Success Allies Virtual Assistant (SAVA)"
      className={`no-print fixed ${positionClass} z-50 w-[calc(100vw-2rem)] sm:w-[440px] max-h-[calc(100dvh-6.5rem)] lg:max-h-[650px] bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl shadow-2xl flex flex-col overflow-hidden`}
    >
      {/* Header */}
      <header className="bg-[#0E6B38] text-white px-4 py-3 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="font-display text-sm font-bold truncate">
            Success Allies Virtual Assistant
          </h2>
          <p className="text-[11px] text-emerald-100 truncate">
            SAVA · {userAccount.role.toUpperCase()} ({userAccount.memberCode}) · Private Portal Mode
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleReset}
            aria-label="Clear Chat"
            title="Clear Chat"
            className="px-2 min-h-[38px] rounded-lg hover:bg-white/15 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span className="text-[11px] font-semibold">Clear Chat</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onCloseRequest?.();
            }}
            aria-label="Close SAVA assistant"
            className="p-2 min-h-[38px] min-w-[38px] rounded-lg hover:bg-white/15 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Primary Mode Bar */}
      <div className="px-3 py-2 border-b border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] flex flex-wrap items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setActiveTab('chat')}
          className={`flex-1 py-1.5 px-2.5 min-h-[34px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            activeTab === 'chat'
              ? 'bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] border border-[#DCE5DC] dark:border-[#2A3D30]'
              : 'text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B]'
          }`}
        >
          Assistant Chat
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('directory')}
          className={`flex-1 py-1.5 px-2.5 min-h-[34px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            activeTab === 'directory'
              ? 'bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] border border-[#DCE5DC] dark:border-[#2A3D30]'
              : 'text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B]'
          }`}
        >
          <Users className="w-3.5 h-3.5 shrink-0" />
          <span>Contacts</span>
        </button>
        {isTreasurer && (
          <button
            type="button"
            onClick={() => setActiveTab(activeTab === 'mpesa' ? 'chat' : 'mpesa')}
            className={`py-1.5 px-2.5 min-h-[34px] rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
              activeTab === 'mpesa' || activeTab === 'reversal'
                ? 'bg-[#0E6B38] text-white'
                : 'border border-[#DCE5DC] dark:border-[#2A3D30] text-[#0E6B38] dark:text-[#6EE7A0]'
            }`}
          >
            Finance Wizards
          </button>
        )}
        {isSecretary && (
          <button
            type="button"
            onClick={() => setActiveTab(activeTab === 'minutes' ? 'chat' : 'minutes')}
            className={`py-1.5 px-2.5 min-h-[34px] rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
              activeTab === 'minutes'
                ? 'bg-[#0E6B38] text-white'
                : 'border border-[#DCE5DC] dark:border-[#2A3D30] text-[#0E6B38] dark:text-[#6EE7A0]'
            }`}
          >
            13-Step Minutes
          </button>
        )}
        {isChairperson && (
          <button
            type="button"
            onClick={() => handleSend('Show live Chairperson oversight queue')}
            className="py-1.5 px-2.5 min-h-[34px] rounded-lg text-[11px] font-semibold border border-[#DCE5DC] dark:border-[#2A3D30] text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors cursor-pointer"
          >
            Oversight
          </button>
        )}
      </div>

      {/* ===================================================================== */}
      {/* TAB: PROTECTED OFFICIAL SUPPORT CONTACTS                              */}
      {/* ===================================================================== */}
      {activeTab === 'directory' && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
            Authorized leadership &amp; portal support contacts loaded from protected portal
            settings. Call is enabled for officers; WhatsApp is enabled strictly for the Treasurer.
          </p>
          {resolvedContactsList.map((c) => (
            <div
              key={c.key}
              className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] p-3 space-y-2 text-xs"
            >
              <div>
                <div className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                  {c.title}
                  {c.officerName ? ` · ${c.officerName}` : ''}
                </div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                  {c.roleSubtitle}
                </div>
              </div>
              <ul className="space-y-0.5 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] list-disc pl-4">
                {c.responsibilities.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              {c.configNotice && (
                <div className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 rounded-lg px-2.5 py-1.5">
                  {c.configNotice}
                </div>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                {c.phoneTel && c.phoneDisplay && (
                  <a
                    href={c.phoneTel}
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D]"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>Call {c.phoneDisplay}</span>
                  </a>
                )}
                {c.whatsappUrl && (
                  <a
                    href={c.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] dark:border-[#6EE7A0] font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>WhatsApp Treasurer</span>
                  </a>
                )}
                {c.emailHref && c.email && (
                  <a
                    href={c.emailHref}
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D] break-all"
                  >
                    <Mail className="w-3.5 h-3.5 shrink-0" />
                    <span>{c.email}</span>
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB: TREASURER M-PESA SMS WIZARD                                      */}
      {/* ===================================================================== */}
      {activeTab === 'mpesa' && isTreasurer && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
              Treasurer Guided Finance Wizards
            </h3>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('mpesa')}
                className="px-2.5 py-1 rounded-md bg-[#0E6B38] text-white font-semibold cursor-pointer"
              >
                M-Pesa SMS
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('reversal')}
                className="px-2.5 py-1 rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer"
              >
                Reversal
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] p-3 space-y-2">
            <label className="font-semibold block">
              Step 1: Paste Raw M-Pesa Confirmation SMS
            </label>
            <textarea
              rows={3}
              value={mpesaSmsText}
              onChange={(e) => setMpesaSmsText(e.target.value)}
              placeholder="e.g. UC84XYZ123 Confirmed. Ksh200.00 received from JOHN OKISE 0712345678 on 24/11/26 at 8:42 PM."
              className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-2.5 py-2 text-xs"
            />
            <button
              type="button"
              onClick={handleParseSmsWizard}
              disabled={!mpesaSmsText.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white font-semibold cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Parse M-Pesa SMS</span>
            </button>
          </div>

          {mpesaMatchStatus !== 'idle' && (
            <div
              className={`rounded-lg border p-2.5 text-[11px] space-y-1 ${
                mpesaMatchStatus === 'exact' || mpesaMatchStatus === 'unambiguous'
                  ? 'border-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                  : 'border-amber-300 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
              }`}
            >
              <div className="font-semibold">
                Match Status: {mpesaMatchStatus.toUpperCase()}
                {mpesaSenderName ? ` · Sender: ${mpesaSenderName}` : ''}
                {mpesaSenderPhone ? ` · Phone: ${mpesaSenderPhone}` : ''}
                {mpesaTime ? ` · Time: ${mpesaTime}` : ''}
              </div>
              {mpesaMatchStatus === 'ambiguous' && (
                <div className="space-y-1.5">
                  <div>
                    Multiple members share this name — please specify which member before posting:
                  </div>
                  {mpesaCandidates.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {mpesaCandidates.map((cand) => (
                        <button
                          key={cand.uid}
                          type="button"
                          onClick={() => {
                            setMpesaMemberUid(cand.uid);
                            setMpesaEntryMode('contribution');
                          }}
                          className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                            mpesaMemberUid === cand.uid
                              ? 'bg-[#0E6B38] text-white border-[#0E6B38]'
                              : 'bg-white dark:bg-[#18271D] border-amber-500 text-[#14231B] dark:text-[#EAF2EC]'
                          }`}
                        >
                          Select {cand.displayName}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {mpesaMatchStatus === 'unmatched' && (
                <div>
                  No exact approved member matched. Select a member below or switch to Standalone
                  Non-Member / Group Entry.
                </div>
              )}
            </div>
          )}

          {duplicateRefHit && (
            <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/30 p-2.5 text-[11px] text-red-800 dark:text-red-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Duplicate Alert: Reference code <strong>{mpesaCode}</strong> already exists in posted
                ledger entries! Verify before posting twice.
              </span>
            </div>
          )}

          {selectedMemberWeeklyStatus?.paidThisWeek && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-2.5 text-[11px] text-amber-900 dark:text-amber-200">
              Note: Selected member has already paid{' '}
              <strong>{formatKes(selectedMemberWeeklyStatus.paidThisWeekKes)}</strong> for Week{' '}
              {selectedMemberWeeklyStatus.weekNumber}. Verify if this is arrears or next-week
              payment.
            </div>
          )}

          <form onSubmit={(e) => void handleSubmitMpesaWizard(e)} className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMpesaEntryMode('contribution')}
                className={`py-2 px-2 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                  mpesaEntryMode === 'contribution'
                    ? 'bg-[#0E6B38] text-white border-[#0E6B38]'
                    : 'border-[#DCE5DC] dark:border-[#2A3D30]'
                }`}
              >
                Member Contribution (75/25)
              </button>
              <button
                type="button"
                onClick={() => setMpesaEntryMode('standalone')}
                className={`py-2 px-2 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                  mpesaEntryMode === 'standalone'
                    ? 'bg-[#0E6B38] text-white border-[#0E6B38]'
                    : 'border-[#DCE5DC] dark:border-[#2A3D30]'
                }`}
              >
                Standalone / Group Entry
              </button>
            </div>

            {mpesaEntryMode === 'contribution' ? (
              <div>
                <label className="font-semibold block mb-1">Approved Member</label>
                <select
                  value={mpesaMemberUid}
                  onChange={(e) => setMpesaMemberUid(e.target.value)}
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2.5 py-2 text-xs"
                >
                  <option value="">-- Select Member --</option>
                  {approvedMembers.map((m) => (
                    <option key={m.uid} value={m.uid}>
                      {m.displayName} ({m.memberCode})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                <select
                  value={mpesaStandaloneType}
                  onChange={(e) => setMpesaStandaloneType(e.target.value as TransactionType)}
                  className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-2 text-[11px]"
                >
                  <option value="mshwari_deposit">M-Shwari Dep</option>
                  <option value="group_expense">Group Expense</option>
                  <option value="adjustment">Adjustment</option>
                  <option value="withdrawal">Withdrawal</option>
                </select>
                <select
                  value={mpesaStandaloneDirection}
                  onChange={(e) =>
                    setMpesaStandaloneDirection(e.target.value as TransactionDirection)
                  }
                  className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-2 text-[11px]"
                >
                  <option value="credit">Credit (+)</option>
                  <option value="debit">Debit (-)</option>
                </select>
                <select
                  value={mpesaStandaloneCategory}
                  onChange={(e) => setMpesaStandaloneCategory(e.target.value as FundCategory)}
                  className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-2 text-[11px]"
                >
                  <option value="mshwari_holding">M-Shwari</option>
                  <option value="group_growth">Growth Fund</option>
                  <option value="expense">Expense</option>
                </select>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="font-semibold block mb-1">Ref Code</label>
                <input
                  type="text"
                  value={mpesaCode}
                  onChange={(e) => setMpesaCode(e.target.value.toUpperCase())}
                  placeholder="UC84..."
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-1.5 font-mono-num"
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Amount (KES)</label>
                <input
                  type="number"
                  min={1}
                  value={mpesaAmount}
                  onChange={(e) => setMpesaAmount(e.target.value)}
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-1.5 font-mono-num"
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Date</label>
                <input
                  type="date"
                  value={mpesaDate}
                  onChange={(e) => setMpesaDate(e.target.value)}
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-1.5"
                />
              </div>
            </div>

            {mpesaEntryMode === 'contribution' && Number(mpesaAmount) > 0 && (
              <div className="rounded-lg bg-[#FAFAF8] dark:bg-[#142219] border border-[#DCE5DC] dark:border-[#2A3D30] p-2 text-[11px] flex justify-between">
                <span>
                  Individual Savings ({groupConfig.savingsPercentage}%):{' '}
                  <strong>
                    {formatKes(
                      calculateContributionSplit(
                        Number(mpesaAmount),
                        groupConfig.growthPercentage,
                        groupConfig.savingsPercentage
                      ).savingsAllocationKes
                    )}
                  </strong>
                </span>
                <span>
                  Growth ({groupConfig.growthPercentage}%):{' '}
                  <strong>
                    {formatKes(
                      calculateContributionSplit(
                        Number(mpesaAmount),
                        groupConfig.growthPercentage,
                        groupConfig.savingsPercentage
                      ).growthAllocationKes
                    )}
                  </strong>
                </span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={mpesaStorageLabel}
                onChange={(e) => setMpesaStorageLabel(e.target.value)}
                placeholder="Storage Account Label"
                className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-1.5"
              />
              <input
                type="text"
                value={mpesaNotes}
                onChange={(e) => setMpesaNotes(e.target.value)}
                placeholder="Optional audit note"
                className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-1.5"
              />
            </div>

            <label className="flex items-start gap-2 text-[11px] cursor-pointer">
              <input
                type="checkbox"
                checked={mpesaConfirmed}
                onChange={(e) => setMpesaConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                I confirm I verified this manual M-Pesa receipt and details before posting to the
                immutable ledger.
              </span>
            </label>

            {mpesaError && (
              <div className="text-[11px] text-red-700 dark:text-red-300">{mpesaError}</div>
            )}

            <button
              type="submit"
              disabled={mpesaBusy}
              className="w-full py-2.5 min-h-[40px] rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white font-semibold cursor-pointer"
            >
              {mpesaBusy ? 'Posting to Ledger...' : 'Confirm & Post Entry'}
            </button>
          </form>

          {mpesaPostedReceipt && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-2">
              <div className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  Posted Receipt {mpesaPostedReceipt.receiptNumber} ·{' '}
                  {formatKes(mpesaPostedReceipt.amountKes)}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void exportReceiptPdf(mpesaPostedReceipt)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E6B38] text-white font-semibold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Receipt PDF</span>
                </button>
                <a
                  href={getWhatsAppShareUrl(
                    `Success Allies Official Receipt\nReceipt: ${mpesaPostedReceipt.receiptNumber}\nMember: ${mpesaPostedReceipt.memberName}\nAmount: ${formatKes(mpesaPostedReceipt.amountKes)} (Savings ${formatKes(mpesaPostedReceipt.savingsSplitKes)}, Growth ${formatKes(mpesaPostedReceipt.growthSplitKes)})\nDate: ${mpesaPostedReceipt.receiptDate}`
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Share Receipt on WhatsApp</span>
                </a>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB: TREASURER LEDGER REVERSAL WIZARD                                 */}
      {/* ===================================================================== */}
      {activeTab === 'reversal' && isTreasurer && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
              Guided Ledger Reversal Wizard
            </h3>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('mpesa')}
                className="px-2.5 py-1 rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer"
              >
                M-Pesa SMS
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('reversal')}
                className="px-2.5 py-1 rounded-md bg-[#0E6B38] text-white font-semibold cursor-pointer"
              >
                Reversal
              </button>
            </div>
          </div>

          <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
            Posted ledger entries cannot be deleted. Reversal posts compensating contra entries and
            marks linked contributions/receipts as reversed/voided with full audit logging.
          </p>

          <input
            type="text"
            value={revSearch}
            onChange={(e) => setRevSearch(e.target.value)}
            placeholder="Search by member name, reference code, or receipt no..."
            className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-3 py-2 text-xs"
          />

          <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
            {postedTransactionsForReversal.map((tx) => {
              const selected = tx.id === revSelectedTxId;
              return (
                <button
                  key={tx.id}
                  type="button"
                  onClick={() => {
                    setRevSelectedTxId(tx.id || '');
                    setRevError('');
                    setRevSuccess('');
                  }}
                  className={`w-full text-left rounded-lg border p-2.5 space-y-0.5 cursor-pointer ${
                    selected
                      ? 'border-[#0E6B38] bg-emerald-50/70 dark:bg-emerald-950/30'
                      : 'border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219]'
                  }`}
                >
                  <div className="flex justify-between font-semibold">
                    <span>
                      {tx.memberName} · {tx.type.replace(/_/g, ' ')}
                    </span>
                    <span className="font-mono-num">{formatKes(tx.amountKes)}</span>
                  </div>
                  <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                    {tx.transactionDate} · Ref: {tx.referenceNumber}{' '}
                    {tx.receiptNumber ? `· Receipt ${tx.receiptNumber}` : ''}
                  </div>
                </button>
              );
            })}
            {postedTransactionsForReversal.length === 0 && (
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] py-4 text-center">
                No matching posted transactions found.
              </div>
            )}
          </div>

          {selectedReversalTx && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/70 dark:bg-amber-950/20 p-3 space-y-2">
              <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                Impact Preview:
              </div>
              <ul className="list-disc pl-4 text-[11px] space-y-0.5">
                <li>
                  Primary entry: {selectedReversalTx.type} (
                  {formatKes(selectedReversalTx.amountKes)})
                </li>
                {companionReversalTxs.length > 0 && (
                  <li>
                    Companion split entry(ies) sharing receipt{' '}
                    {selectedReversalTx.receiptNumber}:{' '}
                    {companionReversalTxs
                      .map((c) => `${c.type} (${formatKes(c.amountKes)})`)
                      .join(', ')}
                  </li>
                )}
                {linkedContrib && (
                  <li>Linked Contribution ({formatKes(linkedContrib.totalAmountKes)}) → reversed</li>
                )}
                {linkedReceipt && (
                  <li>Linked Digital Receipt ({linkedReceipt.receiptNumber}) → voided</li>
                )}
              </ul>
              <input
                type="text"
                value={revReason}
                onChange={(e) => setRevReason(e.target.value)}
                placeholder="Required reason for reversal (e.g. Duplicate SMS entry)"
                className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2.5 py-2 text-xs"
              />
              {revError && (
                <div className="text-[11px] text-red-700 dark:text-red-300">{revError}</div>
              )}
              <button
                type="button"
                disabled={revBusy}
                onClick={() => void handleConfirmReversalWizard()}
                className="w-full py-2 min-h-[38px] rounded-lg bg-red-700 hover:bg-red-800 disabled:opacity-50 text-white font-semibold cursor-pointer"
              >
                {revBusy ? 'Reversing Entry...' : 'Confirm Reversal & Void Receipt'}
              </button>
            </div>
          )}

          {revSuccess && (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 p-2.5 text-[11px] text-emerald-800 dark:text-emerald-200">
              {revSuccess}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB: SECRETARY 13-STEP GUIDED MINUTES INTERVIEW                       */}
      {/* ===================================================================== */}
      {activeTab === 'minutes' && isSecretary && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                13-Step Guided Minutes Interview
              </h3>
              <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                {wizStep < 13
                  ? `Step ${wizStep + 1} of 13 · Factual capture only (never fabricates unrecorded fields)`
                  : 'Final Formatted Preview & Submission'}
              </p>
            </div>
            <button
              type="button"
              disabled={wizBusy}
              onClick={() => void handleGenerateWizardMinutes()}
              className="px-2.5 py-1 rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] font-semibold cursor-pointer disabled:opacity-50"
            >
              {wizBusy ? 'SAVA formatting…' : 'Preview'}
            </button>
          </div>

          {wizStep < 13 ? (
            <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] p-3.5 space-y-3">
              <div className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                {MINUTES_WIZARD_STEP_TITLES[wizStep]}
              </div>

              {wizStep === 0 && (
                <input
                  type="text"
                  value={wizMeetingNumber}
                  onChange={(e) => setWizMeetingNumber(e.target.value)}
                  placeholder="SA-MTG-005"
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 1 && (
                <input
                  type="text"
                  value={wizTitle}
                  onChange={(e) => setWizTitle(e.target.value)}
                  placeholder="Weekly Monday Cooperative Meeting"
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 2 && (
                <input
                  type="date"
                  value={wizDate}
                  onChange={(e) => setWizDate(e.target.value)}
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 3 && (
                <input
                  type="text"
                  value={wizTime}
                  maxLength={24}
                  onChange={(e) => setWizTime(e.target.value)}
                  placeholder="9:10 PM - 10:15 PM"
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 4 && (
                <input
                  type="text"
                  value={wizVenue}
                  onChange={(e) => setWizVenue(e.target.value)}
                  placeholder="Google Meet (Virtual)"
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 5 && (
                <input
                  type="text"
                  value={wizChairName}
                  onChange={(e) => setWizChairName(e.target.value)}
                  placeholder="Chairperson name"
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 6 && (
                <input
                  type="text"
                  value={wizOpenPrayer}
                  onChange={(e) => setWizOpenPrayer(e.target.value)}
                  placeholder="Name of member who led opening prayer"
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 7 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {approvedMembers.map((m) => {
                      const active = wizSelectedAttUids.includes(m.uid);
                      return (
                        <button
                          key={m.uid}
                          type="button"
                          onClick={() =>
                            setWizSelectedAttUids((prev) =>
                              active ? prev.filter((id) => id !== m.uid) : [...prev, m.uid]
                            )
                          }
                          className={`px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer ${
                            active
                              ? 'bg-[#0E6B38] text-white border-[#0E6B38]'
                              : 'bg-white dark:bg-[#18271D] border-[#DCE5DC] dark:border-[#2A3D30]'
                          }`}
                        >
                          {m.displayName}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="text"
                    value={wizAttendeesText}
                    onChange={(e) => setWizAttendeesText(e.target.value)}
                    placeholder="Or type additional names/notes"
                    className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                  />
                </div>
              )}
              {wizStep === 8 && (
                <textarea
                  rows={2}
                  value={wizApologies}
                  onChange={(e) => setWizApologies(e.target.value)}
                  placeholder="Members who sent apologies or absent without apology (or leave blank if none)"
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 9 && (
                <textarea
                  rows={3}
                  value={wizAgenda}
                  onChange={(e) => setWizAgenda(e.target.value)}
                  placeholder="List agenda items discussed..."
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 10 && (
                <textarea
                  rows={4}
                  value={wizDiscussion}
                  onChange={(e) => setWizDiscussion(e.target.value)}
                  placeholder="Enter factual deliberation notes..."
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 11 && (
                <textarea
                  rows={3}
                  value={wizResolutions}
                  onChange={(e) => setWizResolutions(e.target.value)}
                  placeholder="Agreed resolutions and action owners..."
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 12 && (
                <div className="space-y-2">
                  <textarea
                    rows={2}
                    value={wizAob}
                    onChange={(e) => setWizAob(e.target.value)}
                    placeholder="Any Other Business (AOB)"
                    className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                  />
                  <input
                    type="text"
                    value={wizClosingNote}
                    onChange={(e) => setWizClosingNote(e.target.value)}
                    placeholder="Closing note (e.g. Closed at 10:15 PM EAT)"
                    className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                  />
                  <input
                    type="text"
                    value={wizClosingPrayer}
                    onChange={(e) => setWizClosingPrayer(e.target.value)}
                    placeholder="Closing prayer leader"
                    className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                  />
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={wizStep === 0}
                  onClick={() => setWizStep((s) => Math.max(0, s - 1))}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] disabled:opacity-40 font-semibold cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={wizBusy}
                    onClick={() => {
                      if (wizStep === 12) void handleGenerateWizardMinutes();
                      else setWizStep((s) => Math.min(13, s + 1));
                    }}
                    className="px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Skip
                  </button>
                  <button
                    type="button"
                    disabled={wizBusy}
                    onClick={() => {
                      if (wizStep === 12) void handleGenerateWizardMinutes();
                      else setWizStep((s) => Math.min(13, s + 1));
                    }}
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#0E6B38] text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <span>
                      {wizBusy && wizStep === 12
                        ? 'SAVA formatting…'
                        : wizStep === 12
                          ? 'Preview with SAVA'
                          : 'Next'}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <pre className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] p-3 text-[11px] whitespace-pre-wrap font-sans max-h-56 overflow-y-auto">
                {formattedWizardPreview}
              </pre>

              {wizError && (
                <div className="text-[11px] text-red-700 dark:text-red-300">{wizError}</div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setFormattedWizardPreview('');
                    setWizStep(0);
                  }}
                  className="px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer"
                >
                  Edit Steps
                </button>
                <button
                  type="button"
                  disabled={wizBusy || !formattedWizardPreview}
                  onClick={() => void handleSaveWizardMinutes('draft')}
                  className="px-3 py-2 rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold cursor-pointer disabled:opacity-50"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={wizBusy || !formattedWizardPreview}
                  onClick={() => void handleSaveWizardMinutes('submitted')}
                  className="px-3.5 py-2 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {wizBusy ? 'Saving...' : 'Submit for Chairperson Approval'}
                </button>
              </div>

              {wizSavedMinute && (
                <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-2">
                  <div className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0] flex items-center gap-1.5">
                    <FileCheck2 className="w-4 h-4" />
                    <span>
                      Saved {wizSavedMinute.meetingNumber} ({wizSavedMinute.status.toUpperCase()})
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void exportMinutesPdf(wizSavedMinute)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E6B38] text-white font-semibold cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Minutes PDF</span>
                    </button>
                    <a
                      href={getWhatsAppShareUrl(formatWhatsAppMinutes(wizSavedMinute))}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Share on WhatsApp</span>
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB: ASSISTANT CHAT                                                   */}
      {/* ===================================================================== */}
      {activeTab === 'chat' && (
        <>
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} space-y-1`}
                >
                  <div
                    className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap ${
                      isUser
                        ? 'bg-[#0E6B38] text-white'
                        : 'bg-[#F3F6F3] dark:bg-[#223528] text-[#14231B] dark:text-[#EAF2EC] border border-[#DCE5DC] dark:border-[#2A3D30]'
                    }`}
                  >
                    {msg.text}

                    {msg.personalSummary && (
                      <div className="mt-2.5 pt-2 border-t border-[#DCE5DC] dark:border-[#2A3D30] grid grid-cols-2 gap-1.5 text-[11px]">
                        <div>
                          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Savings: </span>
                          <strong className="font-mono-num">
                            {formatKes(msg.personalSummary.individualSavingsBalanceKes)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Loans Owed: </span>
                          <strong className="font-mono-num">
                            {formatKes(msg.personalSummary.outstandingLoanKes)}
                          </strong>
                        </div>
                      </div>
                    )}

                    {msg.offerPdfStatement && (
                      <div className="mt-2.5">
                        <button
                          type="button"
                          disabled={pdfBusyId === msg.id}
                          onClick={() =>
                            void handleDownloadOwnStatementPdf(msg.id, msg.personalSummary)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                        >
                          <Download className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {pdfBusyId === msg.id
                              ? 'Generating PDF...'
                              : 'Download My Statement PDF'}
                          </span>
                        </button>
                      </div>
                    )}

                    {msg.offerUserManualPdf && (
                      <div className="mt-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            void exportUserManualPdf({ roleLabel: userAccount.role })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5 shrink-0" />
                          <span>Download User Manual PDF</span>
                        </button>
                      </div>
                    )}

                    {msg.offerCheckInAction && (
                      <div className="mt-2.5">
                        <button
                          type="button"
                          disabled={checkInBusyId === msg.id}
                          onClick={() =>
                            void handleSelfCheckInFromSava(msg.id, msg.offerCheckInAction!)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                        >
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {checkInBusyId === msg.id
                              ? 'Recording Check-In...'
                              : msg.offerCheckInAction.label}
                          </span>
                        </button>
                      </div>
                    )}

                    {msg.workflowTrigger === 'import_historical_minutes' && isSecretary && (
                      <div className="mt-2.5">
                        <button
                          type="button"
                          disabled={histBusy}
                          onClick={() => void handleRunHistoricalImport()}
                          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                        >
                          <ClipboardList className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {histBusy
                              ? 'Importing Oct–Nov 2026...'
                              : 'Import Oct–Nov 2026 Archive'}
                          </span>
                        </button>
                      </div>
                    )}

                    {msg.matchingReceipts && msg.matchingReceipts.length > 0 && (
                      <div className="mt-2.5 space-y-1.5">
                        {msg.matchingReceipts.map((r) => (
                          <div
                            key={r.receiptNumber}
                            className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] p-2 text-[11px] flex flex-wrap items-center justify-between gap-2"
                          >
                            <div>
                              <div className="font-semibold font-mono-num">
                                {r.receiptNumber} · {formatKes(r.amountKes)}
                              </div>
                              <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                                {r.memberName} · {r.receiptDate}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void exportReceiptPdf(r)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0E6B38] text-white font-semibold cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                <span>PDF</span>
                              </button>
                              <a
                                href={getWhatsAppShareUrl(
                                  `Success Allies Receipt ${r.receiptNumber} | Member: ${r.memberName} | Amount: ${formatKes(r.amountKes)} | Date: ${r.receiptDate}`
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold"
                              >
                                <Share2 className="w-3 h-3" />
                                <span>WhatsApp</span>
                              </a>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {msg.navigationActions && msg.navigationActions.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {msg.navigationActions.map((navTarget) => (
                          <button
                            key={`${navTarget.nav}_${navTarget.subTab || 'root'}_${navTarget.label}`}
                            type="button"
                            onClick={() => onNavigate(navTarget)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#0E6B38]/40 bg-white dark:bg-[#142219] text-[#0E6B38] dark:text-[#6EE7A0] text-[11px] font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                          >
                            <span>{navTarget.label}</span>
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {!isUser && msg.citedSources && msg.citedSources.length > 0 && (
                    <div className="max-w-[92%] text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] flex items-start gap-1.5 px-1">
                      <FileText className="w-3 h-3 shrink-0 mt-0.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                      <span>Source: {msg.citedSources.join(' · ')}</span>
                    </div>
                  )}

                  {!isUser && msg.contacts && msg.contacts.length > 0 && (
                    <div className="w-[92%] space-y-1.5 pt-0.5">
                      {msg.contacts.map((contact) => (
                        <SupportContactCard key={contact.key} contact={contact} />
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-2.5 px-1 text-[10px] text-[#4B5E52] dark:text-[#9DB0A2] tabular-nums">
                    <span>{msg.timestamp}</span>
                    {!isUser && msg.id !== 'sava_welcome' && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={Boolean(msg.feedback)}
                          onClick={() => void handleFeedback(msg.id, 'helpful')}
                          aria-label="Mark answer helpful"
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded cursor-pointer ${
                            msg.feedback === 'helpful'
                              ? 'text-[#0E6B38] dark:text-[#6EE7A0] font-semibold'
                              : 'hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
                          }`}
                        >
                          <ThumbsUp className="w-3 h-3" />
                          <span>{msg.feedback === 'helpful' ? 'Helpful' : ''}</span>
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(msg.feedback)}
                          onClick={() => void handleFeedback(msg.id, 'not_helpful')}
                          aria-label="Mark answer not helpful"
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded cursor-pointer ${
                            msg.feedback === 'not_helpful'
                              ? 'text-amber-700 dark:text-amber-300 font-semibold'
                              : 'hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
                          }`}
                        >
                          <ThumbsDown className="w-3 h-3" />
                          <span>{msg.feedback === 'not_helpful' ? 'Noted' : ''}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {chatBusy && (
              <div role="status" className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] px-2">
                SAVA is thinking…
              </div>
            )}

            {chatError && (
              <div role="alert" className="text-[11px] text-red-700 dark:text-red-300 px-2">
                {chatError}
              </div>
            )}

            {actionNotice && (
              <div className="text-[11px] text-[#0E6B38] dark:text-[#6EE7A0] px-2">
                {actionNotice}
              </div>
            )}

            {/* Role-Tailored Quick Actions & Suggested Questions */}
            <div className="space-y-1.5 pt-1">
              <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                Role Quick Actions ({userAccount.role.toUpperCase()})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {suggestedQuestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => handleSend(q)}
                    className="text-left px-2.5 py-1.5 min-h-[32px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] hover:bg-[#F3F6F3] dark:hover:bg-[#223528] text-[11px] font-medium text-[#14231B] dark:text-[#EAF2EC] transition-colors cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>

            <div ref={scrollEndRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend(input);
            }}
            className="p-2.5 border-t border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] flex items-center gap-2 shrink-0"
          >
            <input
              ref={inputRef}
              type="text"
              value={input}
              maxLength={500}
              onChange={(e) => setInput(e.target.value)}
              placeholder={`Ask SAVA as ${userAccount.role}...`}
              aria-label="Ask SAVA a question"
              className="flex-1 min-w-0 px-3 py-2.5 min-h-[42px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs sm:text-sm text-[#14231B] dark:text-[#EAF2EC] placeholder:text-[#4B5E52]/70 focus:outline-none focus:ring-2 focus:ring-[#0E6B38]"
            />
            <button
              type="submit"
              disabled={chatBusy || !input.trim()}
              aria-label="Send message to SAVA"
              className="px-3.5 py-2.5 min-h-[42px] min-w-[44px] rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white flex items-center justify-center cursor-pointer transition-colors shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </>
      )}
    </section>
  );
}
