import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Bell,
  BookMarked,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
  Download,
  Landmark,
  LogOut,
  Menu,
  Moon,
  ShieldCheck,
  Sun,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  AUTO_CUTOFF_ACTIVE_FROM_MONDAY,
  getNairobiClockState,
  getNormalizedChairDecision,
} from '../lib/attendanceSchedule';
import {
  acknowledgeNoticeRead,
  applyMissedCutoffPenalties,
  archiveCompletedNoticesForOfficer,
  archiveNoticeManually,
  emitDeduplicatedRepaymentReminders,
  markNotificationRead,
  submitSelfAttendanceCheckIn,
} from '../lib/portalService';
import { normalizeEffectiveGroupConfig } from '../lib/accounting';
import {
  DEFAULT_GROUP_CONFIG,
  type AnnouncementRecord,
  type AttendanceCheckInRecord,
  type AuditLogRecord,
  type ContributionRecord,
  type DigitalReceipt,
  type DirectoryMember,
  type FraudAlertRecord,
  type GroupConfig,
  type InAppNotificationRecord,
  type KbChunkRecord,
  type LedgerTransaction,
  type LoanClearanceCertificateRecord,
  type LoanRecord,
  type MeetingRecord,
  type MeetingResponseRecord,
  type MembershipApplicationRecord,
  type MinutesRecord,
  type NoticeReceiptRecord,
  type OfficialContactsSupportDoc,
  type PaymentRequestRecord,
  type RepaymentRecord,
  type TreasurerSubmissionRecord,
  type UserAccount,
} from '../types/portal';
import type { SavaNavigationTarget } from '../lib/savaLocalEngine';
import { exportUserManualPdf } from '../lib/pdfExport';
import { lazyWithRetry } from '../lib/moduleLoader';
import { BrandLogo } from './BrandLogo';
import { PWAInstallButton } from './PWAControls';

const MemberWorkspace = lazyWithRetry(() =>
  import('./MemberWorkspace').then((m) => ({ default: m.MemberWorkspace }))
);
const SecretaryWorkspace = lazyWithRetry(() =>
  import('./SecretaryWorkspace').then((m) => ({ default: m.SecretaryWorkspace }))
);
const TreasurerWorkspace = lazyWithRetry(() =>
  import('./TreasurerWorkspace').then((m) => ({ default: m.TreasurerWorkspace }))
);
const ChairpersonWorkspace = lazyWithRetry(() =>
  import('./ChairpersonWorkspace').then((m) => ({ default: m.ChairpersonWorkspace }))
);
const SetupChecklistView = lazyWithRetry(() =>
  import('./SetupChecklistView').then((m) => ({ default: m.SetupChecklistView }))
);
const AnnouncementsAndCalendarView = lazyWithRetry(() =>
  import('./SharedViews').then((m) => ({ default: m.AnnouncementsAndCalendarView }))
);
const MemberDirectoryView = lazyWithRetry(() =>
  import('./SharedViews').then((m) => ({ default: m.MemberDirectoryView }))
);
const ProfileSettingsView = lazyWithRetry(() =>
  import('./SharedViews').then((m) => ({ default: m.ProfileSettingsView }))
);
const SavaKnowledgeManager = lazyWithRetry(() =>
  import('./SavaKnowledgeManager').then((m) => ({ default: m.SavaKnowledgeManager }))
);
const SavaChatbot = lazyWithRetry(() =>
  import('./SavaChatbot').then((m) => ({ default: m.SavaChatbot }))
);

type PortalNavKey =
  | 'member'
  | 'secretary'
  | 'treasurer'
  | 'chairperson'
  | 'knowledge'
  | 'announcements'
  | 'directory'
  | 'profile'
  | 'checklist';

interface AuthenticatedPortalProps {
  firebaseUser: User;
  initialUserAccount: UserAccount;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onRefreshUserDoc: () => Promise<void>;
  onLockSession: (reason: string) => void;
  onExplicitSignOut?: () => Promise<void> | void;
  forceProfileNavTick?: number;
  pendingSharedMpesaText?: string;
  onClearSharedMpesaText?: () => void;
  isOnline?: boolean;
}

function WorkspaceLoadingFallback() {
  return (
    <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-8 flex items-center justify-center gap-3 text-sm text-[#4B5E52] dark:text-[#9DB0A2]">
      <div className="w-4 h-4 rounded-full border-2 border-[#0E6B38] border-t-transparent animate-spin" />
      <span>Loading workspace...</span>
    </div>
  );
}

function getDefaultNavForRole(role: UserAccount['role']): PortalNavKey {
  if (role === 'secretary') return 'secretary';
  if (role === 'treasurer' || role === 'assistant_treasurer') return 'treasurer';
  if (role === 'chairperson' || role === 'admin') return 'chairperson';
  return 'member';
}

export function AuthenticatedPortal({
  firebaseUser,
  initialUserAccount,
  darkMode,
  onToggleDarkMode,
  onRefreshUserDoc,
  onLockSession,
  onExplicitSignOut,
  forceProfileNavTick = 0,
  pendingSharedMpesaText = '',
  onClearSharedMpesaText,
  isOnline = true,
}: AuthenticatedPortalProps) {
  const [userAccount, setUserAccount] = useState<UserAccount>(initialUserAccount);
  const [activeNav, setActiveNav] = useState<PortalNavKey>(() =>
    getDefaultNavForRole(initialUserAccount.role)
  );
  const [memberSubTab, setMemberSubTab] = useState<
    'overview' | 'statement' | 'receipts' | 'loans' | 'minutes'
  >('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [nairobiNowMs, setNairobiNowMs] = useState<number>(() => Date.now());
  const [alertsEnabled, setAlertsEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('sa-monday-alerts') === 'true';
    } catch {
      return false;
    }
  });
  const [bannerDismissedWeek, setBannerDismissedWeek] = useState<string>('');
  const [cutoffBannerNotice, setCutoffBannerNotice] = useState<string>('');
  const cutoffAttemptedRef = useRef<Set<string>>(new Set());

  const [groupConfig, setGroupConfig] = useState<GroupConfig>({
    ...DEFAULT_GROUP_CONFIG,
    updatedByUid: '',
    updatedByName: 'System Default',
  });
  const [directory, setDirectory] = useState<DirectoryMember[]>([]);
  const [allUsers, setAllUsers] = useState<UserAccount[]>([]);
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [minutes, setMinutes] = useState<MinutesRecord[]>([]);
  const [contributions, setContributions] = useState<ContributionRecord[]>([]);
  const [transactions, setTransactions] = useState<LedgerTransaction[]>([]);
  const [receipts, setReceipts] = useState<DigitalReceipt[]>([]);
  const [loans, setLoans] = useState<LoanRecord[]>([]);
  const [repayments, setRepayments] = useState<RepaymentRecord[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceCheckInRecord[]>([]);
  const [officialContacts, setOfficialContacts] = useState<OfficialContactsSupportDoc | null>(null);
  const [approvedKbChunks, setApprovedKbChunks] = useState<KbChunkRecord[]>([]);
  const [notifications, setNotifications] = useState<InAppNotificationRecord[]>([]);
  const [clearanceCertificates, setClearanceCertificates] = useState<LoanClearanceCertificateRecord[]>([]);
  const [fraudAlerts, setFraudAlerts] = useState<FraudAlertRecord[]>([]);
  const [noticeReceipts, setNoticeReceipts] = useState<NoticeReceiptRecord[]>([]);
  const [membershipApplications, setMembershipApplications] = useState<
    MembershipApplicationRecord[]
  >([]);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequestRecord[]>([]);
  const [treasurerSubmissions, setTreasurerSubmissions] = useState<TreasurerSubmissionRecord[]>([]);
  const [meetingResponses, setMeetingResponses] = useState<MeetingResponseRecord[]>([]);
  const [sharedRoleNotice, setSharedRoleNotice] = useState('');
  const [rulesSyncWarning, setRulesSyncWarning] = useState('');
  const [noticeBannerDismissed, setNoticeBannerDismissed] = useState(false);
  const archiveAttemptedRef = useRef<Set<string>>(new Set());
  const [notifOpen, setNotifOpen] = useState(false);
  const [attendanceLoaded, setAttendanceLoaded] = useState(false);
  const [focusChairAttendanceTick, setFocusChairAttendanceTick] = useState(0);
  const reminderCheckKeyRef = useRef<string>('');
  const [secFocusSubTab, setSecFocusSubTab] = useState<{
    tab: 'minutes' | 'meetings';
    tick: number;
  }>({ tab: 'minutes', tick: 0 });
  const [treasFocusSubTab, setTreasFocusSubTab] = useState<{
    tab: 'contribute' | 'members' | 'ledger' | 'loans' | 'reports' | 'alerts';
    tick: number;
  }>({ tab: 'contribute', tick: 0 });
  const [chairFocusSubTab, setChairFocusSubTab] = useState<{
    tab:
      | 'approvals'
      | 'attendance'
      | 'minutes'
      | 'loans'
      | 'policy'
      | 'alerts'
      | 'audit'
      | 'treasurer_oversight'
      | 'secretary_oversight';
    tick: number;
  }>({ tab: 'approvals', tick: 0 });
  const [directoryLoaded, setDirectoryLoaded] = useState(false);

  const effectiveGroupConfig = useMemo(
    () => normalizeEffectiveGroupConfig(groupConfig, minutes),
    [groupConfig, minutes]
  );

  useEffect(() => {
    setUserAccount(initialUserAccount);
  }, [initialUserAccount]);

  useEffect(() => {
    if (forceProfileNavTick > 0) {
      setActiveNav('profile');
    }
  }, [forceProfileNavTick]);

  useEffect(() => {
    const cleanShared = pendingSharedMpesaText.trim();
    if (!cleanShared) return;
    if (['treasurer', 'assistant_treasurer', 'admin'].includes(userAccount.role)) {
      setActiveNav('treasurer');
      setTreasFocusSubTab((prev) => ({ tab: 'contribute', tick: prev.tick + 1 }));
      setSharedRoleNotice('');
    } else {
      onClearSharedMpesaText?.();
      setSharedRoleNotice(
        'Share-to-PWA M-Pesa intake is restricted to the Treasurer or Portal Administrator. The shared message was cleared from temporary memory.'
      );
    }
  }, [pendingSharedMpesaText, userAccount.role, onClearSharedMpesaText]);

  useEffect(() => {
    let locked = false;
    const triggerLock = () => {
      if (locked) return;
      locked = true;
      onLockSession(
        'Your dashboard was automatically locked for security when you left the page. Please sign in again.'
      );
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        triggerLock();
      }
    };

    const handlePageHide = () => {
      triggerLock();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [onLockSession]);

  const clockState = useMemo(() => getNairobiClockState(nairobiNowMs), [nairobiNowMs]);

  useEffect(() => {
    const inHighPrecisionWindow =
      clockState.isMonday &&
      clockState.secondsOfDay >= 18 * 3600 + 55 * 60 &&
      clockState.secondsOfDay <= 21 * 3600 + 20 * 60;
    const intervalMs = inHighPrecisionWindow ? 1000 : 15000;
    const id = window.setInterval(() => {
      setNairobiNowMs(Date.now());
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [clockState.isMonday, clockState.secondsOfDay]);

  useEffect(() => {
    const unsubs: Array<() => void> = [];
    const role = userAccount.role;
    const isFinanceOfficer = ['treasurer', 'assistant_treasurer', 'chairperson', 'admin'].includes(role);
    const isMinutesOfficer = ['secretary', 'chairperson', 'admin'].includes(role);
    const isAnyOfficer = ['secretary', 'treasurer', 'assistant_treasurer', 'chairperson', 'admin'].includes(role);
    setRulesSyncWarning('');

    const handleListenerError = (
      err: unknown,
      op: OperationType,
      path: string,
      onDenied?: () => void
    ) => {
      const code = (err as { code?: string })?.code;
      if (code === 'permission-denied') {
        onDenied?.();
        console.warn(`Firestore listener permission-denied for ${path}:`, err);
        setRulesSyncWarning(
          'Some portal collections returned a permissions error. Please deploy the latest firestore.rules to success-allies-2026-za or ask the Chairperson to verify your account approval.'
        );
        return;
      }
      handleFirestoreError(err, op, path);
    };

    // 1. Live user account status
    unsubs.push(
      onSnapshot(
        doc(db, 'users', firebaseUser.uid),
        (snap) => {
          if (snap.exists()) setUserAccount(snap.data() as UserAccount);
        },
        (err) => handleListenerError(err, OperationType.GET, `users/${firebaseUser.uid}`)
      )
    );

    // 2. Group Config
    unsubs.push(
      onSnapshot(
        doc(db, 'groupConfig', 'settings'),
        (snap) => {
          if (snap.exists()) setGroupConfig(snap.data() as GroupConfig);
        },
        (err) => handleListenerError(err, OperationType.GET, 'groupConfig/settings')
      )
    );

    // 3. Directory (approved non-PII)
    const directoryQuery = isAnyOfficer
      ? query(collection(db, 'directory'), where('status', 'in', ['approved', 'suspended']))
      : query(collection(db, 'directory'), where('status', '==', 'approved'));
    unsubs.push(
      onSnapshot(
        directoryQuery,
        (snap) => {
          setDirectory(snap.docs.map((d) => ({ id: d.id, ...(d.data() as DirectoryMember) })));
          setDirectoryLoaded(true);
        },
        (err) =>
          handleListenerError(err, OperationType.LIST, 'directory', () => {
            setDirectory([]);
            setDirectoryLoaded(false);
          })
      )
    );

    // 4. Meetings
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'meetings'),
          where('status', 'in', ['scheduled', 'completed', 'archived'])
        ),
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as MeetingRecord) }));
          list.sort((a, b) => b.date.localeCompare(a.date));
          setMeetings(list);
        },
        (err) => handleListenerError(err, OperationType.LIST, 'meetings', () => setMeetings([]))
      )
    );

    // 5. Minutes
    const minutesQuery = isMinutesOfficer
      ? collection(db, 'minutes')
      : query(collection(db, 'minutes'), where('status', 'in', ['approved', 'archived']));
    unsubs.push(
      onSnapshot(
        minutesQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as MinutesRecord) }));
          list.sort((a, b) => b.meetingDate.localeCompare(a.meetingDate));
          setMinutes(list);
        },
        (err) => handleListenerError(err, OperationType.LIST, 'minutes', () => setMinutes([]))
      )
    );

    // 6. Financial Collections (Finance Officers see all; Members strictly scoped to own UID)
    const scopeMemberQuery = (colName: string) =>
      isFinanceOfficer
        ? collection(db, colName)
        : query(collection(db, colName), where('memberUid', '==', firebaseUser.uid));

    unsubs.push(
      onSnapshot(
        scopeMemberQuery('contributions'),
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as ContributionRecord) }));
          list.sort((a, b) => b.weekDate.localeCompare(a.weekDate));
          setContributions(list);
        },
        (err) =>
          handleListenerError(err, OperationType.LIST, 'contributions', () => setContributions([]))
      )
    );

    unsubs.push(
      onSnapshot(
        scopeMemberQuery('transactions'),
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as LedgerTransaction) }));
          list.sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
          setTransactions(list);
        },
        (err) =>
          handleListenerError(err, OperationType.LIST, 'transactions', () => setTransactions([]))
      )
    );

    unsubs.push(
      onSnapshot(
        scopeMemberQuery('receipts'),
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as DigitalReceipt) }));
          list.sort((a, b) => b.receiptDate.localeCompare(a.receiptDate));
          setReceipts(list);
        },
        (err) => handleListenerError(err, OperationType.LIST, 'receipts', () => setReceipts([]))
      )
    );

    unsubs.push(
      onSnapshot(
        scopeMemberQuery('loans'),
        (snap) => {
          setLoans(snap.docs.map((d) => ({ id: d.id, ...(d.data() as LoanRecord) })));
        },
        (err) => handleListenerError(err, OperationType.LIST, 'loans', () => setLoans([]))
      )
    );

    unsubs.push(
      onSnapshot(
        scopeMemberQuery('repayments'),
        (snap) => {
          setRepayments(snap.docs.map((d) => ({ id: d.id, ...(d.data() as RepaymentRecord) })));
        },
        (err) => handleListenerError(err, OperationType.LIST, 'repayments', () => setRepayments([]))
      )
    );

    // 7. Announcements (Officers see all; approved members query non-officer audiences to match Firestore Rules)
    const announcementsQuery = isAnyOfficer
      ? query(
          collection(db, 'announcements'),
          where('category', 'in', ['general', 'finance', 'meeting', 'policy'])
        )
      : query(
          collection(db, 'announcements'),
          where('intendedAudience', 'in', ['all_approved', 'members_only'])
        );
    unsubs.push(
      onSnapshot(
        announcementsQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as AnnouncementRecord) }));
          list.sort((a, b) => Number(b.pinned) - Number(a.pinned));
          setAnnouncements(list);
        },
        (err) =>
          handleListenerError(err, OperationType.LIST, 'announcements', () => setAnnouncements([]))
      )
    );

    // 8. Monday Attendance Check-Ins
    const attendanceQuery = isAnyOfficer
      ? collection(db, 'attendance')
      : query(collection(db, 'attendance'), where('memberUid', '==', firebaseUser.uid));
    unsubs.push(
      onSnapshot(
        attendanceQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as AttendanceCheckInRecord),
          }));
          list.sort((a, b) => b.weekDate.localeCompare(a.weekDate));
          setAttendanceRecords(list);
          setAttendanceLoaded(true);
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setAttendanceLoaded(false);
            console.warn('Attendance listener skipped due to permissions.');
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'attendance');
        }
      )
    );

    // 9. Officers-only Users & Audit Logs
    if (isAnyOfficer) {
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'users'),
            where('role', 'in', ['pending', 'member', 'secretary', 'treasurer', 'assistant_treasurer', 'chairperson', 'admin'])
          ),
          (snap) => {
            setAllUsers(snap.docs.map((d) => d.data() as UserAccount));
          },
          (err) => handleListenerError(err, OperationType.LIST, 'users', () => setAllUsers([]))
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(250)),
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as AuditLogRecord) }));
            list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
            setAuditLogs(list);
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              setAuditLogs([]);
              console.warn('Audit logs listener skipped due to permissions.');
              return;
            }
            handleFirestoreError(err, OperationType.LIST, 'auditLogs');
          }
        )
      );
    }

    // 10. Protected Official Contacts (Approved Verified Users Only)
    unsubs.push(
      onSnapshot(
        doc(db, 'officialContacts', 'support'),
        (snap) => {
          if (snap.exists()) {
            setOfficialContacts(snap.data() as OfficialContactsSupportDoc);
          } else {
            setOfficialContacts(null);
          }
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setOfficialContacts(null);
            return;
          }
          handleFirestoreError(err, OperationType.GET, 'officialContacts/support');
        }
      )
    );

    // 11. Approved Knowledge Base Chunks for SAVA Local Retrieval
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'kbChunks'),
          where('approvalStatus', '==', 'approved'),
          where('visibility', 'in', ['public', 'member_approved'])
        ),
        (snap) => {
          setApprovedKbChunks(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as KbChunkRecord) }))
          );
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setApprovedKbChunks([]);
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'kbChunks');
        }
      )
    );

    // 12. In-App Notifications (Targeted to signed-in user)
    unsubs.push(
      onSnapshot(
        query(collection(db, 'notifications'), where('targetUid', '==', firebaseUser.uid)),
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as InAppNotificationRecord),
          }));
          list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
          setNotifications(list);
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setNotifications([]);
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'notifications');
        }
      )
    );

    // 13. Loan Clearance Certificates (Finance officers see all; member sees own)
    const certsQuery = isFinanceOfficer
      ? collection(db, 'loanClearanceCertificates')
      : query(collection(db, 'loanClearanceCertificates'), where('memberUid', '==', firebaseUser.uid));
    unsubs.push(
      onSnapshot(
        certsQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as LoanClearanceCertificateRecord),
          }));
          list.sort((a, b) => b.clearanceDate.localeCompare(a.clearanceDate));
          setClearanceCertificates(list);
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setClearanceCertificates([]);
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'loanClearanceCertificates');
        }
      )
    );

    // 14. Fraud & Anomaly Alerts (Finance Officers Only)
    if (isFinanceOfficer) {
      unsubs.push(
        onSnapshot(
          collection(db, 'fraudAlerts'),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as FraudAlertRecord),
            }));
            list.sort((a, b) => {
              const rank = (s: FraudAlertRecord['status']) =>
                s === 'OPEN' ? 0 : s === 'UNDER_REVIEW' ? 1 : 2;
              const diff = rank(a.status) - rank(b.status);
              if (diff !== 0) return diff;
              return (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0);
            });
            setFraudAlerts(list);
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              setFraudAlerts([]);
              return;
            }
            handleFirestoreError(err, OperationType.LIST, 'fraudAlerts');
          }
        )
      );
    } else {
      setFraudAlerts([]);
    }

    // 15. Notice Read Receipts (Officers see all for read tracking; members see own UID)
    const receiptsQuery = isAnyOfficer
      ? collection(db, 'noticeReceipts')
      : query(collection(db, 'noticeReceipts'), where('uid', '==', firebaseUser.uid));
    unsubs.push(
      onSnapshot(
        receiptsQuery,
        (snap) => {
          setNoticeReceipts(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as NoticeReceiptRecord) }))
          );
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setNoticeReceipts([]);
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'noticeReceipts');
        }
      )
    );

    // 16. Prospective Membership Applications (Chairperson & Admin Only)
    if (['chairperson', 'admin'].includes(role)) {
      unsubs.push(
        onSnapshot(
          collection(db, 'membershipApplications'),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as MembershipApplicationRecord),
            }));
            list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
            setMembershipApplications(list);
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              setMembershipApplications([]);
              return;
            }
            handleFirestoreError(err, OperationType.LIST, 'membershipApplications');
          }
        )
      );
    } else {
      setMembershipApplications([]);
    }

    // 17. Member Payment Requests (Finance Officers see all; Members see own)
    const payReqQuery = isFinanceOfficer
      ? collection(db, 'paymentRequests')
      : query(collection(db, 'paymentRequests'), where('memberUid', '==', firebaseUser.uid));
    unsubs.push(
      onSnapshot(
        payReqQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as PaymentRequestRecord),
          }));
          list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
          setPaymentRequests(list);
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setPaymentRequests([]);
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'paymentRequests');
        }
      )
    );

    // 18. Allies Treasurer M-Pesa Submissions (Finance Officers Read; Treasurer & Admin Action)
    if (isFinanceOfficer) {
      unsubs.push(
        onSnapshot(
          collection(db, 'treasurerSubmissions'),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as TreasurerSubmissionRecord),
            }));
            list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
            setTreasurerSubmissions(list);
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              setTreasurerSubmissions([]);
              return;
            }
            handleFirestoreError(err, OperationType.LIST, 'treasurerSubmissions');
          }
        )
      );
    } else {
      setTreasurerSubmissions([]);
    }

    // 19. Meeting RSVPs & Apologies (Officers see all; approved members see own)
    const meetingRespQuery = isAnyOfficer
      ? collection(db, 'meetingResponses')
      : query(collection(db, 'meetingResponses'), where('memberUid', '==', firebaseUser.uid));
    unsubs.push(
      onSnapshot(
        meetingRespQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as MeetingResponseRecord),
          }));
          list.sort((a, b) => (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0));
          setMeetingResponses(list);
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setMeetingResponses([]);
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'meetingResponses');
        }
      )
    );

    return () => {
      for (const u of unsubs) u();
    };
  }, [firebaseUser.uid, userAccount.role]);

  const handleToggleAlerts = useCallback(async () => {
    if (alertsEnabled) {
      setAlertsEnabled(false);
      try {
        window.localStorage.setItem('sa-monday-alerts', 'false');
      } catch {
        // Ignore storage error
      }
      return;
    }

    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        // Ignore permission request failure
      }
    }
    setAlertsEnabled(true);
    try {
      window.localStorage.setItem('sa-monday-alerts', 'true');
    } catch {
      // Ignore storage error
    }
  }, [alertsEnabled]);

  const myCurrentAttendance = useMemo(
    () =>
      attendanceRecords.find(
        (a) => a.weekDate === clockState.mondayIso && a.memberUid === userAccount.uid
      ) || null,
    [attendanceRecords, clockState.mondayIso, userAccount.uid]
  );

  const pendingChairAttendanceCount = useMemo(
    () => attendanceRecords.filter((rec) => getNormalizedChairDecision(rec) === 'pending').length,
    [attendanceRecords]
  );

  useEffect(() => {
    if (!clockState.isReminderActive || myCurrentAttendance) return;
    if (!alertsEnabled || typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return;
    }
    try {
      const lastSent = window.localStorage.getItem('sa-last-notif-week');
      if (lastSent === clockState.mondayIso) return;
      window.localStorage.setItem('sa-last-notif-week', clockState.mondayIso);
      new Notification('Success Allies Meeting Tonight at 9:10 PM EAT', {
        body: 'Log into the portal and register as Present before 9:10 PM EAT to avoid a late fee or the KSh 100 cutoff penalty after 9:15 PM EAT.',
        icon: '/success-allies-logo.jpg',
        tag: `sa-monday-${clockState.mondayIso}`,
      });
    } catch {
      // Ignore browser notification errors in restricted contexts
    }
  }, [alertsEnabled, clockState.isReminderActive, clockState.mondayIso, myCurrentAttendance]);

  useEffect(() => {
    if (!attendanceLoaded) return;
    const weekDate = clockState.mondayIso;
    if (weekDate < AUTO_CUTOFF_ACTIVE_FROM_MONDAY) return;
    const pastCutoffWindow = !clockState.isMonday || clockState.phase === 'past_cutoff';
    if (!pastCutoffWindow) return;

    const canSweepAll = ['secretary', 'chairperson', 'admin'].includes(userAccount.role);

    if (canSweepAll && directoryLoaded) {
      const checkedInUids = new Set(
        attendanceRecords.filter((a) => a.weekDate === weekDate).map((a) => a.memberUid)
      );
      const missingMembers = directory
        .filter(
          (m) =>
            m.status === 'approved' &&
            !checkedInUids.has(m.uid) &&
            !cutoffAttemptedRef.current.has(`${weekDate}:${m.uid}`)
        )
        .map((m) => ({ uid: m.uid, displayName: m.displayName }));

      if (missingMembers.length > 0) {
        for (const m of missingMembers) {
          cutoffAttemptedRef.current.add(`${weekDate}:${m.uid}`);
        }
        void applyMissedCutoffPenalties({
          weekDate,
          missingMembers,
          absencePenaltyKes: effectiveGroupConfig.absencePenaltyKes,
          meetingResponses,
          actor: userAccount,
        })
          .then((count) => {
            if (count > 0) {
              setCutoffBannerNotice(
                `Flagged ${count} unchecked member(s) after 9:15 PM EAT (${weekDate}) for Chairperson penalty confirmation (proposed KSh ${effectiveGroupConfig.absencePenaltyKes}).`
              );
            }
          })
          .catch(() => {
            // Avoid tight retry loop
          });
      }
      return;
    }

    const selfKey = `${weekDate}:${userAccount.uid}`;
    if (!myCurrentAttendance && !cutoffAttemptedRef.current.has(selfKey)) {
      cutoffAttemptedRef.current.add(selfKey);
      void submitSelfAttendanceCheckIn({
        member: userAccount,
        weekDate,
        status: 'absent_cutoff',
        proposedPenaltyKes: effectiveGroupConfig.absencePenaltyKes,
        notes: 'Missed Monday 9:15 PM EAT check-in cutoff (awaiting Chairperson confirmation).',
      })
        .then(() => {
          setCutoffBannerNotice(
            `You missed the Monday 9:15 PM EAT check-in cutoff (${weekDate}). Sent to Chairperson to confirm KSh ${effectiveGroupConfig.absencePenaltyKes} penalty.`
          );
        })
        .catch(() => {
          // Avoid retry loop
        });
    }
  }, [
    attendanceLoaded,
    attendanceRecords,
    clockState.isMonday,
    clockState.mondayIso,
    clockState.phase,
    directory,
    directoryLoaded,
    effectiveGroupConfig.absencePenaltyKes,
    meetingResponses,
    myCurrentAttendance,
    userAccount,
  ]);

  // Deduplicated In-App Loan Repayment & Overdue Reminder Emitter (runs once per Nairobi day per session)
  useEffect(() => {
    if (loans.length === 0 || userAccount.status !== 'approved') return;
    const key = `${userAccount.uid}:${clockState.isoDate}:${loans.length}:${repayments.length}`;
    if (reminderCheckKeyRef.current === key) return;
    reminderCheckKeyRef.current = key;
    void emitDeduplicatedRepaymentReminders({
      loans,
      repayments,
      userAccount,
      directory,
    });
  }, [clockState.isoDate, directory, loans, repayments, userAccount]);

  const role = userAccount.role;
  const isAdmin = role === 'admin';
  const canSecretary = ['secretary', 'admin'].includes(role);
  const canTreasurer = ['treasurer', 'assistant_treasurer', 'admin'].includes(role);
  const canChairperson = ['chairperson', 'admin'].includes(role);
  const canViewChecklist = canSecretary || canTreasurer || canChairperson;

  const myAcknowledgedNoticeIds = useMemo(() => {
    const set = new Set<string>();
    for (const r of noticeReceipts) {
      if (r.uid === userAccount.uid && r.noticeId) {
        set.add(r.noticeId);
      }
    }
    return set;
  }, [noticeReceipts, userAccount.uid]);

  const activeNoticesForUser = useMemo(() => {
    return announcements.filter((a) => {
      const id = a.id || '';
      if (a.status === 'archived') return false;
      if (id && myAcknowledgedNoticeIds.has(id)) return false;
      if (canViewChecklist) return true;
      if (a.recipientUids && a.recipientUids.length > 0) {
        return a.recipientUids.includes(userAccount.uid);
      }
      if (a.intendedAudience === 'officers_only') return false;
      if (a.intendedAudience === 'members_only') return userAccount.role === 'member';
      return true;
    });
  }, [announcements, canViewChecklist, myAcknowledgedNoticeIds, userAccount.role, userAccount.uid]);

  // Officer client idempotent archival when all snapshotted recipients have acknowledged
  useEffect(() => {
    if (!canViewChecklist || !isOnline || announcements.length === 0) return;
    const unattemptedReady = announcements.filter(
      (a) => a.id && a.status !== 'archived' && !archiveAttemptedRef.current.has(a.id)
    );
    if (unattemptedReady.length === 0) return;
    for (const a of unattemptedReady) {
      if (a.id && a.recipientUids && a.recipientUids.length > 0) {
        const readSet = new Set(
          noticeReceipts.filter((r) => r.noticeId === a.id).map((r) => r.uid)
        );
        if (a.recipientUids.every((uid) => readSet.has(uid))) {
          archiveAttemptedRef.current.add(a.id);
        }
      }
    }
    void archiveCompletedNoticesForOfficer({
      notices: unattemptedReady,
      receipts: noticeReceipts,
      actor: userAccount,
    });
  }, [announcements, canViewChecklist, isOnline, noticeReceipts, userAccount]);

  const navItems: Array<{ key: PortalNavKey; label: string; icon: typeof Wallet; visible: boolean }> = [
    { key: 'member', label: 'My Member Account', icon: Wallet, visible: true },
    { key: 'secretary', label: 'Secretary Desk', icon: BookOpen, visible: canSecretary },
    { key: 'treasurer', label: 'Treasurer Finance', icon: Landmark, visible: canTreasurer },
    { key: 'chairperson', label: 'Chairperson Oversight', icon: ShieldCheck, visible: canChairperson },
    { key: 'knowledge', label: 'SAVA Knowledge (Admin)', icon: BookMarked, visible: isAdmin },
    {
      key: 'announcements',
      label:
        activeNoticesForUser.length > 0
          ? `Announcements & Calendar (${activeNoticesForUser.length})`
          : 'Announcements & Calendar',
      icon: Bell,
      visible: true,
    },
    { key: 'directory', label: 'Member Directory', icon: Users, visible: true },
    { key: 'profile', label: 'Profile & Security', icon: UserCheck, visible: true },
    { key: 'checklist', label: 'Setup & Test Checklist', icon: ClipboardCheck, visible: canViewChecklist },
  ];

  const handleSavaNavigate = useCallback((target: SavaNavigationTarget) => {
    setActiveNav(target.nav);
    setMobileMenuOpen(false);
    if (target.nav === 'member' && target.subTab) {
      if (
        target.subTab === 'overview' ||
        target.subTab === 'statement' ||
        target.subTab === 'receipts' ||
        target.subTab === 'loans' ||
        target.subTab === 'minutes'
      ) {
        setMemberSubTab(target.subTab);
      }
    } else if (target.nav === 'secretary') {
      const tab = target.subTab === 'meetings' ? 'meetings' : 'minutes';
      setSecFocusSubTab((prev) => ({ tab, tick: prev.tick + 1 }));
    } else if (target.nav === 'treasurer') {
      const validTabs = ['contribute', 'members', 'ledger', 'loans', 'reports', 'alerts'] as const;
      const tab = validTabs.includes(target.subTab as (typeof validTabs)[number])
        ? (target.subTab as (typeof validTabs)[number])
        : 'contribute';
      setTreasFocusSubTab((prev) => ({ tab, tick: prev.tick + 1 }));
    } else if (target.nav === 'chairperson') {
      const validTabs = [
        'approvals',
        'attendance',
        'minutes',
        'loans',
        'policy',
        'alerts',
        'audit',
        'treasurer_oversight',
        'secretary_oversight',
      ] as const;
      const tab = validTabs.includes(target.subTab as (typeof validTabs)[number])
        ? (target.subTab as (typeof validTabs)[number])
        : 'approvals';
      setChairFocusSubTab((prev) => ({ tab, tick: prev.tick + 1 }));
    }
  }, []);

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const handleNotificationNavigate = useCallback(
    async (notif: InAppNotificationRecord) => {
      if (notif.id && !notif.read) {
        void markNotificationRead(notif.id);
      }
      setNotifOpen(false);
      if (notif.category === 'fraud_alert') {
        if (canTreasurer) {
          handleSavaNavigate({ nav: 'treasurer', subTab: 'alerts', label: 'Alerts' });
        } else if (canChairperson) {
          handleSavaNavigate({ nav: 'chairperson', subTab: 'alerts', label: 'Alerts' });
        }
        return;
      }
      if (
        notif.category === 'loan_application' &&
        canTreasurer &&
        notif.senderUid !== userAccount.uid
      ) {
        handleSavaNavigate({ nav: 'treasurer', subTab: 'loans', label: 'Loans' });
        return;
      }
      if (notif.category === 'loan_review' && canChairperson) {
        handleSavaNavigate({ nav: 'chairperson', subTab: 'loans', label: 'Loans' });
        return;
      }
      if (notif.category === 'loan_overdue' && canTreasurer) {
        handleSavaNavigate({ nav: 'treasurer', subTab: 'loans', label: 'Loans' });
        return;
      }
      handleSavaNavigate({ nav: 'member', subTab: 'loans', label: 'My Loans' });
    },
    [canChairperson, canTreasurer, handleSavaNavigate, userAccount.uid]
  );

  const visibleNav = navItems.filter((n) => n.visible);

  if (activeNav === 'checklist' && canViewChecklist) {
    return (
      <Suspense fallback={<WorkspaceLoadingFallback />}>
        <SetupChecklistView onBack={() => setActiveNav('member')} />
      </Suspense>
    );
  }

  const mobilePrimaryNav = visibleNav.slice(0, 5);

  return (
    <div className="min-h-screen bg-[#FAFAF8] dark:bg-[#0F1A13] text-[#14231B] dark:text-[#EAF2EC] flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white dark:bg-[#18271D] border-r border-[#DCE5DC] dark:border-[#2A3D30] min-h-screen sticky top-0">
        <div className="h-16 px-5 border-b border-[#DCE5DC] dark:border-[#2A3D30] flex items-center gap-3">
          <BrandLogo size="sm" />
          <div className="min-w-0">
            <div className="font-display font-bold text-sm truncate">Success Allies</div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] truncate capitalize">
              {userAccount.role} · {userAccount.memberCode}
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveNav(item.key)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 min-h-[42px] rounded-lg text-xs font-semibold text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0E6B38] text-white'
                    : 'text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#F3F6F3] dark:hover:bg-[#223528] hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#DCE5DC] dark:border-[#2A3D30] space-y-2.5">
          <div className="text-xs">
            <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC] truncate">{userAccount.displayName}</div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] truncate">{firebaseUser.email}</div>
          </div>
          <button
            type="button"
            onClick={() => {
              setActiveNav('member');
              setMemberSubTab('overview');
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer"
          >
            <CreditCard className="w-3.5 h-3.5 shrink-0" />
            Make a Payment
          </button>
          <button
            type="button"
            onClick={() => void exportUserManualPdf({ roleLabel: userAccount.role })}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-[#F3F6F3] dark:hover:bg-[#223528] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            User Manual (PDF)
          </button>
          <button
            type="button"
            onClick={() => void (onExplicitSignOut ? onExplicitSignOut() : signOut(auth))}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2] hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header */}
        <header className="sticky top-0 z-20 h-14 sm:h-16 bg-white/95 dark:bg-[#18271D]/95 backdrop-blur-md border-b border-[#DCE5DC] dark:border-[#2A3D30] px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label="Toggle navigation menu"
              className="lg:hidden p-2 min-h-[40px] min-w-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] flex items-center justify-center cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <div className="text-xs sm:text-sm text-[#4B5E52] dark:text-[#9DB0A2] truncate">
              Success Allies <span aria-hidden="true">/</span>{' '}
              <strong className="text-[#14231B] dark:text-[#EAF2EC]">
                {visibleNav.find((n) => n.key === activeNav)?.label}
              </strong>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 text-xs relative">
            <span className="hidden sm:inline text-[#4B5E52] dark:text-[#9DB0A2] capitalize">
              {userAccount.role} View · Africa/Nairobi
            </span>
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={() => setNotifOpen((prev) => !prev)}
              aria-label={`Notifications (${unreadNotificationsCount} unread)`}
              className="relative p-2 min-h-[38px] min-w-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] flex items-center justify-center text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC] cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[#C88A14] text-white text-[10px] font-bold flex items-center justify-center font-mono-num">
                  {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div
                role="dialog"
                aria-label="In-app notifications"
                className="absolute right-0 top-12 w-[calc(100vw-2rem)] sm:w-96 max-h-[420px] bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl shadow-xl z-50 flex flex-col overflow-hidden"
              >
                <div className="px-4 py-3 border-b border-[#DCE5DC] dark:border-[#2A3D30] flex items-center justify-between gap-2 bg-[#FAFAF8] dark:bg-[#132018]">
                  <span className="font-display font-bold text-xs text-[#14231B] dark:text-[#EAF2EC]">
                    Portal Notifications ({unreadNotificationsCount} unread)
                  </span>
                  <button
                    type="button"
                    onClick={() => setNotifOpen(false)}
                    aria-label="Close notifications"
                    className="p-1 text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                  {notifications.length === 0 ? (
                    <div className="p-5 text-center text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                      No in-app notifications yet. Loan updates, due reminders, and clearance alerts appear here.
                    </div>
                  ) : (
                    notifications.slice(0, 20).map((n) => (
                      <div
                        key={n.id}
                        className={`p-3.5 space-y-1.5 text-xs ${
                          n.read
                            ? 'bg-white dark:bg-[#18271D]'
                            : 'bg-emerald-50/70 dark:bg-emerald-950/30'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            {n.title}
                          </span>
                          {!n.read && (
                            <span className="text-[10px] font-bold text-[#0E6B38] dark:text-[#6EE7A0] shrink-0">
                              NEW
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                          {n.message}
                        </p>
                        <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => void handleNotificationNavigate(n)}
                            className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline cursor-pointer"
                          >
                            Open Workspace →
                          </button>
                          {!n.read && n.id && (
                            <button
                              type="button"
                              onClick={() => void markNotificationRead(n.id!)}
                              className="text-[#4B5E52] dark:text-[#9DB0A2] hover:underline cursor-pointer"
                            >
                              Mark Read
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2 min-h-[38px] min-w-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] flex items-center justify-center text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC] cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void (onExplicitSignOut ? onExplicitSignOut() : signOut(auth))}
              className="lg:hidden px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </header>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden bg-white dark:bg-[#18271D] border-b border-[#DCE5DC] dark:border-[#2A3D30] p-3 space-y-1">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setActiveNav(item.key);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 min-h-[44px] rounded-lg text-xs font-semibold text-left cursor-pointer ${
                    activeNav === item.key ? 'bg-[#0E6B38] text-white' : 'text-[#14231B] dark:text-[#EAF2EC]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setActiveNav('member');
                setMemberSubTab('overview');
                setMobileMenuOpen(false);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold text-left cursor-pointer mt-2"
            >
              <CreditCard className="w-4 h-4 shrink-0" />
              <span>Make a Payment</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                void exportUserManualPdf({ roleLabel: userAccount.role });
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-left text-[#0E6B38] dark:text-[#6EE7A0] cursor-pointer mt-2"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>Download User Manual (PDF)</span>
            </button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-6 max-w-6xl w-full mx-auto space-y-5">
          {clockState.isReminderActive &&
            !myCurrentAttendance &&
            bannerDismissedWeek !== clockState.mondayIso && (
              <div
                role="status"
                className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  clockState.phase === 'open_on_time'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-[#14231B] dark:text-[#EAF2EC]'
                    : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-[#14231B] dark:text-[#EAF2EC]'
                }`}
              >
                <div className="flex items-start gap-3">
                  {clockState.phase === 'open_on_time' ? (
                    <Clock className="w-5 h-5 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 text-[#A56D0A] dark:text-[#FBBF24] shrink-0 mt-0.5" />
                  )}
                  <div className="text-xs space-y-0.5">
                    <div className="font-semibold text-sm">
                      {clockState.phase === 'open_on_time'
                        ? 'Monday 7:00 PM EAT Meeting Alert — Meeting Starts at 9:10 PM EAT'
                        : clockState.phase === 'late_window'
                          ? 'Late Check-In Window (9:10 PM – 9:15 PM EAT)'
                          : 'Past 9:15 PM EAT Cutoff'}
                    </div>
                    <p className="text-[#4B5E52] dark:text-[#9DB0A2]">
                      {clockState.countdownLabel} Current time:{' '}
                      <strong className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                        {clockState.timeFormatted}
                      </strong>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveNav('member');
                      setMemberSubTab('overview');
                    }}
                    className="px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Go to Check-In
                  </button>
                  <button
                    type="button"
                    onClick={() => setBannerDismissedWeek(clockState.mondayIso)}
                    aria-label="Dismiss meeting reminder banner"
                    className="p-2 min-h-[40px] min-w-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] cursor-pointer flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

          {canChairperson && pendingChairAttendanceCount > 0 && (
            <div
              role="status"
              className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="space-y-0.5 text-[#14231B] dark:text-[#EAF2EC]">
                <div className="font-semibold flex items-center gap-2 text-[#A56D0A] dark:text-[#FBBF24]">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    Chairperson Verification Needed: {pendingChairAttendanceCount} Attendance / Penalty Record(s)
                  </span>
                </div>
                <p className="text-[#4B5E52] dark:text-[#9DB0A2]">
                  Confirm whether members who checked in on the portal actually attended the meeting,
                  and verify whether to accept or waive proposed late/absence penalty fees.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveNav('chairperson');
                  setFocusChairAttendanceTick((t) => t + 1);
                }}
                className="px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold shrink-0 cursor-pointer"
              >
                Verify &amp; Confirm
              </button>
            </div>
          )}

          {rulesSyncWarning && (
            <div
              role="status"
              className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <AlertTriangle className="w-4 h-4 text-[#A56D0A] dark:text-[#FBBF24] shrink-0" />
                <span>{rulesSyncWarning}</span>
              </div>
              <button
                type="button"
                onClick={() => setRulesSyncWarning('')}
                className="text-[#4B5E52] dark:text-[#9DB0A2] hover:underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {sharedRoleNotice && (
            <div
              role="status"
              className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <AlertTriangle className="w-4 h-4 text-[#A56D0A] dark:text-[#FBBF24] shrink-0" />
                <span>{sharedRoleNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setSharedRoleNotice('')}
                className="text-[#4B5E52] dark:text-[#9DB0A2] hover:underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {activeNoticesForUser.length > 0 &&
            !noticeBannerDismissed &&
            activeNav !== 'announcements' && (
              <div
                role="status"
                className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 text-[#14231B] dark:text-[#EAF2EC]">
                  <Bell className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />
                  <span>
                    <strong>
                      {activeNoticesForUser.length} Active Group Notice
                      {activeNoticesForUser.length === 1 ? '' : 's'}
                    </strong>{' '}
                    ({activeNoticesForUser[0].title}). Open Announcements to view &amp; clear.
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setActiveNav('announcements')}
                    className="px-3.5 py-1.5 min-h-[36px] rounded-lg bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D] cursor-pointer"
                  >
                    View &amp; Acknowledge
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoticeBannerDismissed(true)}
                    className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] cursor-pointer"
                  >
                    Later
                  </button>
                </div>
              </div>
            )}

          {cutoffBannerNotice && (
            <div
              role="status"
              className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-3.5 text-xs flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <CheckCircle2 className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />
                <span>{cutoffBannerNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setCutoffBannerNotice('')}
                className="text-[#4B5E52] dark:text-[#9DB0A2] hover:underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          <Suspense fallback={<WorkspaceLoadingFallback />}>
            {activeNav === 'member' && (
              <MemberWorkspace
                currentUser={userAccount}
                groupConfig={effectiveGroupConfig}
                contributions={contributions}
                transactions={transactions}
                receipts={receipts}
                loans={loans}
                repayments={repayments}
                clearanceCertificates={clearanceCertificates}
                directory={directory}
                approvedMinutes={minutes.filter(
                  (m) => m.status === 'approved' || m.status === 'archived'
                )}
                meetings={meetings}
                announcements={announcements}
                attendanceRecords={attendanceRecords}
                officialContacts={officialContacts}
                paymentRequests={paymentRequests}
                meetingResponses={meetingResponses}
                clockState={clockState}
                alertsEnabled={alertsEnabled}
                onToggleAlerts={handleToggleAlerts}
                activeSubTab={memberSubTab}
                onChangeSubTab={setMemberSubTab}
                onOpenProfile={() => setActiveNav('profile')}
              />
            )}

            {activeNav === 'secretary' && canSecretary && (
              <SecretaryWorkspace
                currentUser={userAccount}
                groupConfig={effectiveGroupConfig}
                directory={directory}
                meetings={meetings}
                minutes={minutes}
                attendanceRecords={attendanceRecords}
                meetingResponses={meetingResponses}
                clockState={clockState}
                focusSubTab={secFocusSubTab}
              />
            )}

            {activeNav === 'treasurer' && canTreasurer && (
              <TreasurerWorkspace
                currentUser={userAccount}
                allUsers={allUsers}
                groupConfig={effectiveGroupConfig}
                directory={directory}
                contributions={contributions}
                transactions={transactions}
                receipts={receipts}
                loans={loans}
                repayments={repayments}
                minutes={minutes}
                attendanceRecords={attendanceRecords}
                clearanceCertificates={clearanceCertificates}
                fraudAlerts={fraudAlerts}
                paymentRequests={paymentRequests}
                treasurerSubmissions={treasurerSubmissions}
                officialContacts={officialContacts}
                focusSubTab={treasFocusSubTab}
                pendingSharedMpesaText={pendingSharedMpesaText}
                onClearSharedMpesaText={onClearSharedMpesaText}
                isOnline={isOnline}
              />
            )}

            {activeNav === 'chairperson' && canChairperson && (
              <ChairpersonWorkspace
                currentUser={userAccount}
                allUsers={allUsers}
                directory={directory}
                minutes={minutes}
                contributions={contributions}
                loans={loans}
                transactions={transactions}
                repayments={repayments}
                clearanceCertificates={clearanceCertificates}
                fraudAlerts={fraudAlerts}
                membershipApplications={membershipApplications}
                paymentRequests={paymentRequests}
                treasurerSubmissions={treasurerSubmissions}
                isOnline={isOnline}
                groupConfig={effectiveGroupConfig}
                auditLogs={auditLogs}
                attendanceRecords={attendanceRecords}
                meetingResponses={meetingResponses}
                meetings={meetings}
                clockState={clockState}
                officialContacts={officialContacts}
                focusAttendanceTick={focusChairAttendanceTick}
                focusSubTab={chairFocusSubTab}
              />
            )}

            {activeNav === 'knowledge' && isAdmin && (
              <SavaKnowledgeManager currentUser={userAccount} />
            )}

            {activeNav === 'announcements' && (
              <AnnouncementsAndCalendarView
                currentUser={userAccount}
                announcements={announcements}
                meetings={meetings}
                groupConfig={effectiveGroupConfig}
                directory={directory}
                noticeReceipts={noticeReceipts}
                onAcknowledgeNotice={(notice) =>
                  acknowledgeNoticeRead({ notice, actor: userAccount })
                }
                onArchiveNotice={(noticeId) =>
                  archiveNoticeManually({ noticeId, actor: userAccount })
                }
                isOnline={isOnline}
              />
            )}

            {activeNav === 'directory' && <MemberDirectoryView directory={directory} />}

            {activeNav === 'profile' && (
              <ProfileSettingsView
                currentUser={userAccount}
                onProfileUpdated={onRefreshUserDoc}
              />
            )}
          </Suspense>
        </main>

        {/* Android-Friendly Fixed Bottom Tab Bar */}
        <nav
          aria-label="Mobile quick navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-[#18271D]/95 backdrop-blur-md border-t border-[#DCE5DC] dark:border-[#2A3D30] pb-[env(safe-area-inset-bottom,0px)]"
        >
          <div className="grid grid-flow-col auto-cols-fr items-center h-16">
            {mobilePrimaryNav.map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.key;
              const shortLabel =
                item.key === 'member'
                  ? 'Home'
                  : item.key === 'secretary'
                    ? 'Secretary'
                    : item.key === 'treasurer'
                      ? 'Treasury'
                      : item.key === 'chairperson'
                        ? 'Chair'
                        : item.key === 'announcements'
                          ? 'Notice'
                          : item.key === 'directory'
                            ? 'Members'
                            : 'Account';
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setActiveNav(item.key);
                    setMobileMenuOpen(false);
                  }}
                  className={`flex flex-col items-center justify-center min-h-[44px] px-1 text-[10px] font-semibold tracking-tight transition-colors cursor-pointer ${
                    active
                      ? 'text-[#0E6B38] dark:text-[#4FBF7A]'
                      : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                  }`}
                >
                  <Icon className="w-5 h-5 mb-0.5 shrink-0" />
                  <span className="truncate max-w-[68px]">{shortLabel}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* Private Authenticated-Only SAVA Operational Assistant */}
      {userAccount.status === 'approved' && userAccount.role !== 'pending' && (
        <Suspense fallback={null}>
          <SavaChatbot
            userAccount={userAccount}
            allUsers={allUsers}
            directory={directory}
            groupConfig={effectiveGroupConfig}
            meetings={meetings}
            minutes={minutes}
            contributions={contributions}
            transactions={transactions}
            receipts={receipts}
            loans={loans}
            repayments={repayments}
            announcements={announcements}
            attendanceRecords={attendanceRecords}
            auditLogs={auditLogs}
            clockState={clockState}
            officialContacts={officialContacts}
            approvedKbChunks={approvedKbChunks}
            fraudAlerts={fraudAlerts}
            clearanceCertificates={clearanceCertificates}
            notifications={notifications}
            noticeReceipts={noticeReceipts}
            onNavigate={handleSavaNavigate}
            defaultOpen={false}
          />
        </Suspense>
      )}
    </div>
  );
}
