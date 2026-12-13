import type { Timestamp } from 'firebase/firestore';

export type UserRole =
  | 'pending'
  | 'member'
  | 'secretary'
  | 'treasurer'
  | 'assistant_treasurer'
  | 'chairperson'
  | 'admin';
export type AccountStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export interface UserAccount {
  uid: string;
  displayName: string;
  mpesaName?: string;
  role: UserRole;
  status: AccountStatus;
  memberCode: string;
  joinedDate: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserPrivateProfile {
  uid: string;
  email: string;
  phone: string;
  nextOfKin: string;
  mpesaName?: string;
  updatedAt?: Timestamp;
}

export interface DirectoryMember {
  id?: string;
  uid: string;
  displayName: string;
  mpesaName?: string;
  aliases?: string[];
  role: Exclude<UserRole, 'pending'>;
  status: Exclude<AccountStatus, 'pending' | 'rejected'>;
  memberCode: string;
  joinedDate: string;
  updatedAt?: Timestamp;
}

export interface GroupConfig {
  weeklyContributionKes: number;
  growthPercentage: number;
  savingsPercentage: number;
  loanEligibilityMonths: number;
  absencePenaltyKes: number;
  latePenaltyKes: number;
  meetingDay: string;
  meetingTime: string;
  mshwariNote: string;
  loanInterestConfigured: boolean;
  loanInterestRatePercent: number;
  loanInterestPolicyNote: string;
  groupStartDate: string;
  provisionalLoanSavingsMultiplier?: number;
  formallyApprovedLoanCeilingKes?: number;
  loanCalculationMethod?: string;
  updatedByUid: string;
  updatedByName: string;
  updatedAt?: Timestamp;
}

export interface OfficialContactsSupportDoc {
  chairpersonName: string;
  chairpersonPhone: string;
  secretaryName: string;
  secretaryPhone: string;
  treasurerName: string;
  treasurerPhone: string;
  treasurerWhatsappEnabled: boolean;
  technicalEmail: string;
  note: string;
  updatedByUid: string;
  updatedByName: string;
  updatedAt?: Timestamp;
}

export type MeetingStatus = 'scheduled' | 'completed' | 'archived';

export interface MeetingRecord {
  id?: string;
  meetingNumber: string;
  title: string;
  date: string;
  time: string;
  venue: string;
  status: MeetingStatus;
  chairpersonName: string;
  secretaryName: string;
  openingPrayerBy: string;
  closingPrayerBy: string;
  agenda: string;
  attendeesCount: number;
  apologiesNote: string;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type MinutesStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'archived';

export interface MinutesRecord {
  id?: string;
  meetingId: string;
  meetingNumber: string;
  meetingTitle: string;
  meetingDate: string;
  meetingTime: string;
  venue: string;
  attendeesList: string;
  apologiesList: string;
  openingPrayerBy: string;
  agendaItems: string;
  discussionNotes: string;
  resolutions: string;
  aob: string;
  closingNote: string;
  closingPrayerBy: string;
  formattedDocument: string;
  status: MinutesStatus;
  rejectionReason: string;
  authoredByUid: string;
  authoredByName: string;
  approvedByUid: string;
  approvedByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ContributionRecord {
  id?: string;
  memberUid: string;
  memberName: string;
  weekDate: string;
  totalAmountKes: number;
  growthAllocationKes: number;
  savingsAllocationKes: number;
  storageAccountLabel: string;
  referenceCode: string;
  receiptNumber: string;
  status: 'posted' | 'reversed';
  reversalOfId: string;
  recordedByUid: string;
  recordedByName: string;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type TransactionType =
  | 'contribution_savings'
  | 'contribution_growth'
  | 'mshwari_deposit'
  | 'withdrawal'
  | 'group_expense'
  | 'loan_disbursement'
  | 'loan_repayment'
  | 'loan_interest'
  | 'fine'
  | 'penalty_absence'
  | 'penalty_late'
  | 'reversal'
  | 'adjustment';

export type TransactionDirection = 'credit' | 'debit';

export type FundCategory =
  | 'individual_savings'
  | 'group_growth'
  | 'mshwari_holding'
  | 'loan_receivable'
  | 'penalty_income'
  | 'interest_income'
  | 'expense';

export interface LedgerTransaction {
  id?: string;
  memberUid: string;
  memberName: string;
  transactionDate: string;
  type: TransactionType;
  direction: TransactionDirection;
  fundCategory: FundCategory;
  amountKes: number;
  referenceNumber: string;
  receiptNumber: string;
  description: string;
  manualEntryNotice: string;
  status: 'posted' | 'reversed';
  reversalOfId: string;
  actorUid: string;
  actorName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DigitalReceipt {
  id?: string;
  receiptNumber: string;
  transactionId: string;
  memberUid: string;
  memberName: string;
  category: string;
  amountKes: number;
  growthSplitKes: number;
  savingsSplitKes: number;
  storageAccountLabel: string;
  manualEntryNotice: string;
  issuedByUid: string;
  issuedByName: string;
  receiptDate: string;
  status: 'valid' | 'voided';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type LoanStatus =
  | 'pending_review'
  | 'pending_treasurer_review'
  | 'clarification_requested'
  | 'pending_chairperson_review'
  | 'approved'
  | 'disbursed'
  | 'overdue'
  | 'repaid'
  | 'repaid_clearance_pending'
  | 'cleared'
  | 'rejected';

export type RepaymentIncomeSource =
  | 'Family support'
  | 'HELB upkeep'
  | 'Small business income'
  | 'Casual work'
  | 'Other';

export type RepaymentFrequency = 'weekly' | 'biweekly' | 'monthly';

export type TreasurerLoanRecommendation =
  | ''
  | 'recommend_approve'
  | 'clarification_requested'
  | 'recommend_reject';

export type LoanRecoveryStatus =
  | ''
  | 'none'
  | 'requested_by_treasurer'
  | 'requested_by_chairperson'
  | 'executed';

export interface LoanRecord {
  id?: string;
  memberUid: string;
  memberName: string;
  principalKes: number;
  interestRatePercent: number;
  purpose: string;
  eligibilityNote: string;
  status: LoanStatus;
  reviewedByUid: string;
  reviewedByName: string;
  dueDate: string;
  repaymentSourceCategory?: string;
  declaredMonthlyCapacityKes?: number;
  repaymentFrequency?: RepaymentFrequency;
  proposedInstallmentKes?: number;
  proposedDurationMonths?: number;
  calculationMethod?: string;
  affordabilityFlag?: 'affordable' | 'tight' | 'unaffordable_review_required';
  savaRatingScore?: number;
  savaRatingSummary?: string;
  recommendedCeilingKes?: number;
  treasurerRecommendation?: TreasurerLoanRecommendation;
  treasurerNote?: string;
  treasurerReviewedByUid?: string;
  treasurerReviewedByName?: string;
  treasurerReviewedAtIso?: string;
  chairNote?: string;
  disbursedDate?: string;
  disbursedAmountKes?: number;
  disbursementRef?: string;
  disbursementReceiptNumber?: string;
  disbursedByUid?: string;
  disbursedByName?: string;
  nextDueDate?: string;
  nextInstallmentKes?: number;
  followUpDecision?: string;
  followUpUpdatedByName?: string;
  recoveryStatus?: LoanRecoveryStatus;
  recoveryAmountKes?: number;
  recoveryRequestedByUid?: string;
  recoveryRequestedByName?: string;
  recoveryApprovedByUid?: string;
  recoveryApprovedByName?: string;
  recoveryNote?: string;
  clearanceCertificateId?: string;
  clearanceDate?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LoanClearanceCertificateRecord {
  id?: string;
  certificateNumber: string;
  loanId: string;
  memberUid: string;
  memberName: string;
  memberCode: string;
  originalPrincipalKes: number;
  totalInterestPaidKes: number;
  totalAmountRepaidKes: number;
  disbursementDate: string;
  finalRepaymentDate: string;
  clearanceDate: string;
  authorizedByUid: string;
  authorizedByName: string;
  authorizedByRole: string;
  isReissue: boolean;
  reissueReason: string;
  createdAt?: Timestamp;
}

export type NotificationCategory =
  | 'loan_application'
  | 'loan_review'
  | 'loan_decision'
  | 'loan_disbursement'
  | 'loan_repayment'
  | 'loan_reminder'
  | 'loan_overdue'
  | 'loan_clearance'
  | 'fraud_alert'
  | 'compliance_alert'
  | 'system';

export interface InAppNotificationRecord {
  id?: string;
  targetUid: string;
  targetRole: UserRole | 'all';
  senderUid: string;
  senderName: string;
  category: NotificationCategory;
  title: string;
  message: string;
  relatedEntityType: string;
  relatedEntityId: string;
  dedupeKey: string;
  read: boolean;
  createdAt?: Timestamp;
}

export type FraudAlertStatus = 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED' | 'FALSE_POSITIVE';
export type FraudAlertSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface FraudAlertRecord {
  id?: string;
  alertCode: string;
  relatedEntityType:
    | 'mpesa_sms'
    | 'contribution'
    | 'loan'
    | 'repayment'
    | 'receipt'
    | 'user'
    | 'access';
  relatedEntityId: string;
  memberUid: string;
  memberName: string;
  anomalyType: string;
  severity: FraudAlertSeverity;
  title: string;
  explanation: string;
  recommendedAction: string;
  status: FraudAlertStatus;
  resolutionNote: string;
  detectedByUid: string;
  detectedByName: string;
  resolvedByUid: string;
  resolvedByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface RepaymentRecord {
  id?: string;
  loanId: string;
  memberUid: string;
  memberName: string;
  amountKes: number;
  principalPortionKes: number;
  interestPortionKes: number;
  receiptNumber: string;
  repaymentDate: string;
  recordedByUid: string;
  recordedByName: string;
  notes: string;
  createdAt?: Timestamp;
}

export type AnnouncementCategory = 'general' | 'finance' | 'meeting' | 'policy';
export type NoticeAudience = 'all_approved' | 'officers_only' | 'members_only';
export type NoticeStatus = 'active' | 'archived';

export interface AnnouncementRecord {
  id?: string;
  title: string;
  body: string;
  category: AnnouncementCategory;
  pinned: boolean;
  authorUid: string;
  authorName: string;
  authorRole: string;
  intendedAudience?: NoticeAudience;
  recipientUids?: string[];
  publishedAtIso?: string;
  publishedAtEatLabel?: string;
  status?: NoticeStatus;
  archivedAtIso?: string;
  archivedByUid?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface NoticeReceiptRecord {
  id?: string;
  noticeId: string;
  uid: string;
  readerName: string;
  acknowledgedAtIso: string;
  acknowledgedAt?: Timestamp;
}

export type MembershipApplicationStatus =
  | 'pending_review'
  | 'clarification_requested'
  | 'approved_for_onboarding'
  | 'rejected';

export type MembershipApplicationReferrerStatus = 'pending' | 'verified' | 'unconfirmed';
export type MembershipApplicationInterviewStatus = 'not_scheduled' | 'scheduled' | 'completed';

export interface MembershipApplicationRecord {
  id?: string;
  fullName: string;
  phone: string;
  email: string;
  reason: string;
  referrerName: string;
  referrerPhone: string;
  occupationOrStatus: string;
  monthlySavingsCommitmentKes: number;
  acceptedRules: boolean;
  confirmedTruthfulness: boolean;
  acceptedPrivacyDraft: boolean;
  acknowledgedLoanTenureRule: boolean;
  status: MembershipApplicationStatus;
  referrerVerificationStatus: MembershipApplicationReferrerStatus;
  interviewStatus: MembershipApplicationInterviewStatus;
  interviewNotes: string;
  decisionReason: string;
  reviewedByUid: string;
  reviewedByName: string;
  reviewedAtIso: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type AttendanceCheckInStatus = 'present' | 'late' | 'absent_cutoff' | 'absent_apology';
export type AttendanceChairDecision =
  | 'pending'
  | 'confirmed_present'
  | 'penalty_accepted'
  | 'waived';

export type AttendanceFineStatus = 'unpaid' | 'paid' | 'waived';

export interface AttendanceCheckInRecord {
  id?: string;
  weekDate: string;
  memberUid: string;
  memberName: string;
  status: AttendanceCheckInStatus;
  penaltyKes: number;
  proposedPenaltyKes?: number;
  penaltyTxId: string;
  chairDecision?: AttendanceChairDecision;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewNote?: string;
  recordedByUid: string;
  notes: string;
  finePaid?: boolean;
  paid?: boolean;
  fineStatus?: AttendanceFineStatus;
  paidReceiptNumber?: string;
  paidReferenceCode?: string;
  paidAt?: Timestamp | string | null;
  checkedInAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AuditLogRecord {
  id?: string;
  action: string;
  entityType:
    | 'user'
    | 'directory'
    | 'groupConfig'
    | 'meeting'
    | 'minutes'
    | 'contribution'
    | 'transaction'
    | 'receipt'
    | 'loan'
    | 'repayment'
    | 'loanClearance'
    | 'fraudAlert'
    | 'notification'
    | 'announcement'
    | 'noticeReceipt'
    | 'membershipApplication'
    | 'attendance'
    | 'kbDocument'
    | 'officialContacts'
    | 'paymentRequest'
    | 'treasurerSubmission'
    | 'meetingResponse';
  entityId: string;
  summary: string;
  actorUid: string;
  actorName: string;
  actorRole: string;
  createdAt?: Timestamp;
}

export type KbVisibility = 'public' | 'member_approved' | 'restricted';
export type KbApprovalStatus = 'draft' | 'approved' | 'archived';
export type KbCategory =
  | 'general'
  | 'governance'
  | 'contributions'
  | 'loans'
  | 'meetings'
  | 'portal_guide'
  | 'faq';
export type KbSourceType = 'text' | 'pdf';

export interface KbDocumentRecord {
  id?: string;
  title: string;
  category: KbCategory;
  approvalStatus: KbApprovalStatus;
  dateApproved: string;
  version: number;
  visibility: KbVisibility;
  sourceType: KbSourceType;
  fileName: string;
  summary: string;
  rawText: string;
  chunkCount: number;
  createdByUid: string;
  createdByName: string;
  approvedByUid: string;
  approvedByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface KbChunkRecord {
  id?: string;
  docId: string;
  docTitle: string;
  sectionTitle: string;
  category: KbCategory;
  visibility: KbVisibility;
  approvalStatus: KbApprovalStatus;
  version: number;
  chunkIndex: number;
  content: string;
  keywords: string;
  updatedAt?: Timestamp;
}

export interface SavaFeedbackRecord {
  id?: string;
  rating: 'helpful' | 'not_helpful';
  questionSummary: string;
  responseExcerpt: string;
  citedDocs: string;
  routedContact: string;
  callerRole: string;
  callerUid: string;
  resolvedByOfficial: boolean;
  createdAt?: Timestamp;
}

export const SCHEMA_LIMITS = {
  DISPLAY_NAME_MIN: 2,
  DISPLAY_NAME_MAX: 80,
  MEMBER_CODE_MAX: 24,
  DATE_MAX: 20,
  EMAIL_MAX: 160,
  PHONE_MAX: 32,
  NEXT_OF_KIN_MAX: 120,
  TITLE_MIN: 3,
  TITLE_MAX: 140,
  VENUE_MAX: 140,
  AGENDA_MAX: 2000,
  DISCUSSION_MAX: 4000,
  RESOLUTIONS_MAX: 2000,
  AOB_MAX: 1500,
  FORMATTED_DOC_MAX: 8000,
  NOTE_MAX: 300,
  REF_MAX: 64,
  RECEIPT_MAX: 40,
  BODY_MAX: 2000,
  AUDIT_SUMMARY_MAX: 400,
  KB_FILE_NAME_MAX: 160,
  KB_SUMMARY_MAX: 400,
  KB_RAW_TEXT_MAX: 24000,
  KB_SECTION_MAX: 140,
  KB_CHUNK_CONTENT_MAX: 1500,
  KB_KEYWORDS_MAX: 500,
  FEEDBACK_QUESTION_MAX: 300,
  FEEDBACK_RESPONSE_MAX: 400,
  PAYMENT_NOTES_MAX: 300,
  PAYMENT_REJECTION_MAX: 300,
  MPESA_CODE_MAX: 40,
  RAW_SUMMARY_MAX: 300,
  APOLOGY_REASON_MAX: 300,
} as const;

export type PaymentCategory = 'contribution' | 'fine' | 'loan_repayment' | 'other';
export type PaymentCategoryId =
  | 'WEEKLY_CONTRIBUTION'
  | 'MEETING_PENALTY'
  | 'LOAN_REPAYMENT'
  | 'OTHER_GROUP_PAYMENT';
export type UssdSessionStatus =
  | 'not_started'
  | 'ussd_triggered'
  | 'member_confirmed'
  | 'cancelled';
export type ReconciliationStatus =
  | 'pending'
  | 'sms_detected'
  | 'matched_needs_review'
  | 'verified_posted'
  | 'rejected'
  | 'expired';
export type PaymentRequestSource = 'website' | 'ally_member';
export type PaymentRequestStatus =
  | 'initiated'
  | 'awaiting_verification'
  | 'under_review'
  | 'verified'
  | 'rejected'
  | 'cancelled';
export type PaymentSimSlot = 0 | 1 | 2;

export interface PaymentRequestRecord {
  id?: string;
  memberUid: string;
  memberName: string;
  memberCode: string;
  category: PaymentCategory;
  categoryId?: PaymentCategoryId;
  categoryName?: string;
  amountKes: number;
  currency?: string;
  memberMpesaName?: string;
  targetAccount?: string;
  expiresAtIso?: string;
  schemaVersion?: string;
  ussdStatus?: UssdSessionStatus;
  reconciliationStatus?: ReconciliationStatus;
  notes: string;
  relatedEntityType: '' | 'loan' | 'attendance' | 'contribution';
  relatedEntityId: string;
  treasurerName: string;
  treasurerPhone: string;
  source: PaymentRequestSource;
  selectedSimSlot: PaymentSimSlot;
  status: PaymentRequestStatus;
  mpesaCode: string;
  rejectionReason: string;
  submittedAt?: Timestamp | null;
  verifiedByUid: string;
  verifiedByName: string;
  verifiedAt?: Timestamp | null;
  postedEntityType: string;
  postedEntityId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type TreasurerMatchingResult =
  | 'exact_match'
  | 'ambiguous_review'
  | 'unmatched'
  | 'duplicate_reference'
  | 'mismatch';

export type TreasurerProcessingStatus =
  | 'pending_review'
  | 'auto_eligible'
  | 'verified'
  | 'rejected'
  | 'duplicate_blocked';

export type TreasurerSubmissionSource = 'allies_treasurer' | 'website_sms_import';

export type TreasurerAllocationAccount =
  | 'contribution'
  | 'penalty_late'
  | 'penalty_absence'
  | 'loan_repayment'
  | 'group_growth'
  | 'individual_savings';

export type TreasurerAutoCategory =
  | 'contribution'
  | 'penalty_late'
  | 'penalty_absence'
  | 'unclassified_partial';

export interface TreasurerSubmissionRecord {
  id?: string;
  mpesaCode: string;
  senderName: string;
  senderPhone: string;
  amountKes: number;
  recipientPhone: string;
  recipientName: string;
  txDate: string;
  txTime: string;
  smsReceivedAtIso: string;
  rawSummary: string;
  autoCategory?: TreasurerAutoCategory;
  allocatedCategory?: TreasurerAllocationAccount;
  matchedRequestId: string;
  matchedMemberUid: string;
  matchedMemberName: string;
  matchingResult: TreasurerMatchingResult;
  matchingConfidence: number;
  matchingExplanation: string;
  candidateRequestIds: string[];
  processingStatus: TreasurerProcessingStatus;
  sourceApp: TreasurerSubmissionSource;
  sourceDeviceId: string;
  rejectionReason: string;
  verifiedByUid: string;
  verifiedByName: string;
  verifiedAt?: Timestamp | null;
  postedEntityType: string;
  postedEntityId: string;
  receiptNumber: string;
  submittedByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type MeetingRsvpStatus = 'attending' | 'apology' | 'tentative';

export interface MeetingResponseRecord {
  id?: string;
  meetingId: string;
  meetingNumber: string;
  meetingDate: string;
  memberUid: string;
  memberName: string;
  memberCode: string;
  responseStatus: MeetingRsvpStatus;
  apologyReason: string;
  source: PaymentRequestSource;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LoanAssessmentRecord {
  id?: string;
  userId: string;
  consentGranted: boolean;
  cashflowStabilityScore: number;
  declaredIncomeBand?: string;
  monthlyObligationsKes?: number;
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export const DEFAULT_GROUP_CONFIG: Omit<GroupConfig, 'updatedByUid' | 'updatedByName' | 'updatedAt'> = {
  weeklyContributionKes: 200,
  growthPercentage: 25,
  savingsPercentage: 75,
  loanEligibilityMonths: 12,
  absencePenaltyKes: 100,
  latePenaltyKes: 50,
  meetingDay: 'Monday',
  meetingTime: '9:10 PM EAT',
  mshwariNote:
    'M-Shwari serves as the temporary savings-storage account. Balances shown are manually recorded by the Treasurer and reconciled separately from member entitlement ledgers.',
  loanInterestConfigured: true,
  loanInterestRatePercent: 3,
  loanInterestPolicyNote:
    'DRAFT / Operational Default (Pending Formal Approval): 3% per month simple reducing balance on remaining principal. Approved Oct 26, 2026 policy directs loan interest to Group Growth.',
  groupStartDate: '2026-10-26',
  provisionalLoanSavingsMultiplier: 1,
  formallyApprovedLoanCeilingKes: 0,
  loanCalculationMethod: '3% per month simple reducing balance (draft operational default)',
};
