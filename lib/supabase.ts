
import { createClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!url || url === 'https://your-project.supabase.co') {
  throw new Error('[Supabase] EXPO_PUBLIC_SUPABASE_URL is not set. Check your .env file.');
}
if (!key || key === 'your-anon-key') {
  throw new Error('[Supabase] EXPO_PUBLIC_SUPABASE_ANON_KEY is not set. Check your .env file.');
}

// This project uses custom database-backed customer sessions, not Supabase Auth.
export const supabase = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

// ── Types ────────────────────────────────────────────────────────────────────

export interface AppUser {
  id: string;
  email: string;
  phone: string | null;
  role: string;
  first_name: string | null;
  last_name: string | null;
  id_number: string | null;
  kyc_status: string;
  is_active: boolean;
  credit_limit: number;
  language: string;
  appearance: string;
  notifications_enabled: boolean;
  created_at: string;
  employee_number: string | null;
  monthly_salary: number | null; // cents
  pay_day: number | null;
  employer_industry: string | null;
  date_of_birth: string | null;
  employer_id: string | null;
  employer: string | null;
  employment_status: string | null;
  employer_verified_at: string | null;
}

interface StoredAuthSession {
  access_token: string;
  refresh_token: string;
  access_expires_at: number;
}

interface AuthRpcResponse {
  success?: boolean;
  error?: string;
  user?: AppUser;
  access_token?: string;
  refresh_token?: string;
  access_expires_in?: number;
}

const SESSION_KEY = 'zari_customer_session';

async function saveSession(session: StoredAuthSession): Promise<void> {
  const value = JSON.stringify(session);

  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') {
      throw new Error('Browser storage is unavailable.');
    }

    // Web fallback only. For production web, prefer server-set HttpOnly cookies.
    window.sessionStorage.setItem(SESSION_KEY, value);
  } else {
    await SecureStore.setItemAsync(SESSION_KEY, value);
  }
}

async function loadSession(): Promise<StoredAuthSession | null> {
  let value: string | null;

  if (Platform.OS === 'web') {
    value = typeof window === 'undefined'
      ? null
      : window.sessionStorage.getItem(SESSION_KEY);
  } else {
    value = await SecureStore.getItemAsync(SESSION_KEY);
  }

  if (!value) return null;

  try {
    const parsed = JSON.parse(value) as StoredAuthSession;

    if (
      !parsed.access_token ||
      !parsed.refresh_token ||
      !Number.isFinite(parsed.access_expires_at)
    ) {
      await clearSession();
      return null;
    }

    return parsed;
  } catch {
    await clearSession();
    return null;
  }
}

async function clearSession(): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(SESSION_KEY);
    }
  } else {
    await SecureStore.deleteItemAsync(SESSION_KEY);
  }
}

let refreshPromise: Promise<StoredAuthSession> | null = null;

function rpcError(data: any, fallback: string): string | null {
  if (!data) return fallback;
  if (data.success === false || data.error) {
    return String(data.error ?? fallback);
  }
  return null;
}

async function rotateSession(): Promise<StoredAuthSession> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    const current = await loadSession();

    if (!current?.refresh_token) {
      throw new Error('Your session has expired. Please sign in again.');
    }

    const { data, error } = await supabase.rpc('refresh_customer_session', {
      p_refresh_token: current.refresh_token,
    });

    if (error) throw new Error(error.message);

    const result = data as AuthRpcResponse;
    const failure = rpcError(
      result,
      'Your session has expired. Please sign in again.',
    );

    if (failure) throw new Error(failure);

    if (!result?.access_token || !result.refresh_token) {
      throw new Error('The server returned an invalid session. Please sign in again.');
    }

    const next: StoredAuthSession = {
      access_token: result.access_token,
      refresh_token: result.refresh_token,
      access_expires_at:
        Date.now() + (Number(result.access_expires_in) || 600) * 1000,
    };

    await saveSession(next);
    return next;
  })();

  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

export async function getValidAccessToken(): Promise<string> {
  const session = await loadSession();

  if (!session) throw new Error('You are not signed in.');

  if (session.access_expires_at <= Date.now() + 60_000) {
    return (await rotateSession()).access_token;
  }

  return session.access_token;
}

// ── Registration ─────────────────────────────────────────────────────────────

export async function registerCustomer(params: {
  email: string;
  phone: string;
  password: string;
  firstName: string;
  lastName: string;
  idNumber: string;
}): Promise<string> {
  const { data, error } = await supabase.rpc('register_customer', {
    p_email: params.email,
    p_phone: params.phone,
    p_password: params.password,
    p_first_name: params.firstName,
    p_last_name: params.lastName,
    p_id_number: params.idNumber,
  });

  if (error) {
    if (error.message.includes('EMAIL_EXISTS')) {
      throw new Error('An account with this email address already exists.');
    }

    if (error.message.includes('ID_EXISTS')) {
      throw new Error('An account with this ID number already exists.');
    }

    throw new Error(error.message);
  }

  return data as string;
}

// ── Authentication ───────────────────────────────────────────────────────────

export async function signIn(
  email: string,
  password: string,
): Promise<AppUser> {
  const { data, error } = await supabase.rpc('login_customer', {
    p_email: email.trim().toLowerCase(),
    p_password: password,
  });

  if (error) throw new Error(error.message);

  // login_customer currently returns a flat JSON object: user columns and
  // token fields are at the same level. Accept that format, while remaining
  // compatible with a nested { user, access_token, refresh_token } response.
  const result = data as (AuthRpcResponse & Partial<AppUser>);
  const failure = rpcError(
    result,
    'Incorrect email or password. Please try again.',
  );

  if (failure) {
    throw new Error(
      failure.toUpperCase().includes('INVALID_CREDENTIALS')
        ? 'Incorrect email or password. Please try again.'
        : failure,
    );
  }

  if (!result?.access_token || !result.refresh_token) {
    throw new Error(
      'Sign in failed: the server returned an incomplete session.',
    );
  }

  const {
    access_token,
    refresh_token,
    access_expires_in,
    user: nestedUser,
    ...flatUser
  } = result;

  const user = (nestedUser ?? flatUser) as AppUser;

  if (!user?.id || !user?.email) {
    throw new Error(
      'Sign in failed: the server returned an incomplete customer profile.',
    );
  }

  await saveSession({
    access_token,
    refresh_token,
    access_expires_at:
      Date.now() + (Number(access_expires_in) || 600) * 1000,
  });

  return user;
}

// ── Password Reset ───────────────────────────────────────────────────────────

export async function requestPasswordReset(
  email: string,
): Promise<string> {
  const normalizedEmail = email.trim().toLowerCase();

  if (!normalizedEmail) {
    throw new Error('Please enter your email address.');
  }

  const { data, error } = await supabase.functions.invoke(
    'request-password-reset',
    {
      body: { email: normalizedEmail },
    },
  );

  if (error) {
    console.error('Password reset request failed:', error.message);
    throw new Error(
      'Unable to request a password reset. Please try again.',
    );
  }

  if (
    data?.success !== true ||
    typeof data?.requestId !== 'string' ||
    !data.requestId
  ) {
    throw new Error(
      data?.error ?? 'Unable to request a password reset.',
    );
  }

  return data.requestId;
}

export async function verifyPasswordResetOtp(
  requestId: string,
  otp: string,
): Promise<string> {
  if (!requestId.trim()) {
    throw new Error('Invalid password reset request.');
  }

  const normalizedOtp = otp.trim();

  if (!/^\d{6}$/.test(normalizedOtp)) {
    throw new Error('Please enter a valid six-digit verification code.');
  }

  const { data, error } = await supabase.functions.invoke(
    'verify-password-reset',
    {
      body: {
        requestId: requestId.trim(),
        otp: normalizedOtp,
      },
    },
  );

  if (error) {
    console.error('OTP verification failed:', error.message);
    throw new Error('Unable to verify your code. Please try again.');
  }

  if (
    data?.success !== true ||
    typeof data?.resetToken !== 'string' ||
    !data.resetToken
  ) {
    throw new Error(
      data?.error ?? 'Invalid or expired verification code.',
    );
  }

  return data.resetToken;
}

export async function completePasswordReset(
  requestId: string,
  resetToken: string,
  newPassword: string,
): Promise<void> {
  if (!requestId.trim() || !resetToken.trim()) {
    throw new Error('Invalid or expired password reset request.');
  }

  if (newPassword.length < 8 || newPassword.length > 128) {
    throw new Error('Password must be between 8 and 128 characters.');
  }

  const { data, error } = await supabase.functions.invoke(
    'complete-password-reset',
    {
      body: {
        requestId: requestId.trim(),
        resetToken: resetToken.trim(),
        newPassword,
      },
    },
  );

  if (error) {
    console.error('Password reset completion failed:', error.message);
    throw new Error('Unable to reset your password. Please try again.');
  }

  if (data?.success !== true) {
    throw new Error(
      data?.error ?? 'Unable to reset your password.',
    );
  }
}

export async function restoreCustomerSession(): Promise<AppUser | null> {
  const existing = await loadSession();

  if (!existing) return null;

  try {
    const refreshed = await rotateSession();

    const { data, error } = await supabase.rpc('get_customer_profile', {
      p_access_token: refreshed.access_token,
    });

    if (error) throw new Error(error.message);

    const result = data as any;
    const failure = rpcError(
      result,
      'Your session is no longer valid.',
    );

    if (failure) throw new Error(failure);

    const user = (result?.user ?? result) as AppUser;

    if (!user?.id || !user?.email) {
      throw new Error(
        'The server returned an invalid customer profile.',
      );
    }

    return user;
  } catch (err: any) {
    const message = String(err?.message ?? '').toLowerCase();

    const invalidSession = [
      'invalid',
      'expired',
      'revoked',
      'session_not_found',
      'not signed in',
    ].some(term => message.includes(term));

    // Preserve tokens on transient network/server failures.
    if (invalidSession) await clearSession();

    throw err;
  }
}

export async function updateCustomerProfile(
  updates: Partial<
    Pick<AppUser, 'first_name' | 'last_name' | 'email' | 'phone'>
  >,
): Promise<AppUser> {
  const accessToken = await getValidAccessToken();

  // The current database function accepts exactly these five parameters.
  // Language, appearance and notification preferences will be wired up
  // separately once the database supports persisting them.
  const { data, error } = await supabase.rpc('update_customer_profile', {
    p_access_token: accessToken,
    p_first_name: updates.first_name ?? null,
    p_last_name: updates.last_name ?? null,
    p_email: updates.email ?? null,
    p_phone: updates.phone ?? null,
  });

  if (error) throw new Error(error.message);

  const result = data as any;
  const failure = rpcError(
    result,
    'Your profile could not be updated.',
  );

  if (failure) throw new Error(failure);

  const user = (result?.user ?? result) as AppUser;

  if (!user?.id) {
    throw new Error('The server returned an invalid profile.');
  }

  return user;
}

export async function signOut(): Promise<void> {
  try {
    const session = await loadSession();

    if (session?.refresh_token) {
      await supabase.rpc('logout_customer', {
        p_refresh_token: session.refresh_token,
      });
    }
  } finally {
    await clearSession();
  }
}

// ── Dashboard Data ───────────────────────────────────────────────────────────

export interface LoanRecord {
  id: string;
  status: string;
  requested_amount: number;
  approved_amount: number | null;
  outstanding_balance: number;
  due_date: string | null;
  submitted_at: string | null;
  created_at: string;
  total_repayable: number | null;
}

export interface DashboardData {
  availableCredit: number;
  outstanding: number;
  outstandingAmount: number;
  nextDueDate: string | null;
  status: string;
  recentLoans: LoanRecord[];
  loans: LoanRecord[];
}

const OWING_LOAN_STATUSES = [
  'approved',
  'disbursed',
  'active',
  'overdue',
];

function getDashboardStatus(
  loans: LoanRecord[],
  outstandingCount: number,
): string {
  if (outstandingCount > 0) return 'Outstanding';

  if (
    loans.some(loan =>
      ['pending', 'flagged'].includes(loan.status?.toLowerCase()),
    )
  ) {
    return 'Pending';
  }

  if (
    loans.some(loan => loan.status?.toLowerCase() === 'approved')
  ) {
    return 'Approved';
  }

  if (
    loans.some(loan =>
      ['paid', 'closed'].includes(loan.status?.toLowerCase()),
    )
  ) {
    return 'Paid';
  }

  if (
    loans.some(loan => loan.status?.toLowerCase() === 'rejected')
  ) {
    return 'Rejected';
  }

  return 'Clear';
}

export async function fetchDashboardData(
  userId: string,
  creditLimitCents: number,
): Promise<DashboardData> {
  // SECURITY TODO: this legacy RPC trusts a client-supplied user ID.
  // Replace it with a token-validating RPC before production.
  const { data, error } = await supabase.rpc('fetch_user_loans', {
    p_user_id: userId,
  });

  if (error) throw new Error(error.message);

  const loans: LoanRecord[] = (data ?? []).map(
    (loan: LoanRecord) => ({
      ...loan,
      requested_amount: Number(loan.requested_amount ?? 0),
      approved_amount:
        loan.approved_amount == null
          ? null
          : Number(loan.approved_amount),
      outstanding_balance: Number(
        loan.outstanding_balance ?? 0,
      ),
      total_repayable:
        loan.total_repayable == null
          ? null
          : Number(loan.total_repayable),
    }),
  );

  // Only disbursed loans with a positive balance are amounts the customer currently owes.
  // Pending and approved-but-not-disbursed applications are not outstanding loans.
  const outstandingLoans = loans.filter(
    loan =>
      OWING_LOAN_STATUSES.includes(loan.status?.toLowerCase()) &&
      loan.outstanding_balance > 0,
  );

  const outstandingCount = outstandingLoans.length;

  const totalOutstandingCents = outstandingLoans.reduce(
    (total, loan) => total + loan.outstanding_balance,
    0,
  );

  const availableCreditCents = Math.max(
    0,
    Number(creditLimitCents ?? 0) - totalOutstandingCents,
  );

  // Keep date-only values as local calendar dates to avoid timezone shifts.
  const today = new Date();

  const todayKey = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0'),
  ].join('-');

  const upcomingDates = outstandingLoans
    .map(loan => loan.due_date)
    .filter(
      (date): date is string =>
        Boolean(date) && date! >= todayKey,
    )
    .sort((a, b) => a.localeCompare(b));

  const nextDueDateRaw = upcomingDates[0] ?? null;

  const nextDueDate = nextDueDateRaw
    ? new Date(`${nextDueDateRaw}T00:00:00`).toLocaleDateString(
        'en-ZA',
        {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        },
      )
    : null;

  return {
    availableCredit: availableCreditCents / 100,
    outstanding: outstandingCount,
    outstandingAmount: totalOutstandingCents / 100,
    nextDueDate,
    status: getDashboardStatus(loans, outstandingCount),
    recentLoans: loans.slice(0, 5),
    loans,
  };
}

// ── Admin Dashboard ──────────────────────────────────────────────────────────

export interface AdminDashboardStats {
  customers: {
    total: number;
    active: number;
    new_last_30_days: number;
  };
  loans: {
    total: number;
    pending: number;
    flagged: number;
    approved: number;
    disbursed: number;
    active: number;
    overdue: number;
    paid: number;
    rejected: number;
    requested_amount: number;
    approved_amount: number;
    outstanding_balance: number;
  };
  transactions: {
    total: number;
    completed_disbursements: number;
    completed_repayments: number;
    total_disbursed: number;
    total_repaid: number;
  };
  employers: {
    total: number;
    active: number;
  };
  recent_activity: {
    id: string;
    action: string;
    entity_type: string | null;
    entity_id: string | null;
    created_at: string;
  }[];
}

export async function fetchAdminDashboardStats(): Promise<AdminDashboardStats> {
  const accessToken = await getValidAccessToken();

  const { data, error } = await supabase.rpc(
    'get_admin_dashboard_stats',
    { p_access_token: accessToken },
  );

  if (error) throw new Error(error.message);

  const result = data as AdminDashboardStats & { error?: string };

  if (result?.error) {
    throw new Error(
      result.error === 'UNAUTHORIZED_ADMIN_ACCESS'
        ? 'Your account is not authorised to view the admin dashboard.'
        : 'Your session is invalid or has expired.',
    );
  }

  if (
    !result?.customers ||
    !result?.loans ||
    !result?.transactions
  ) {
    throw new Error(
      'Incomplete dashboard statistics returned by server.',
    );
  }

  return result;
}

export interface AdminCustomerLoan {
  id: string;
  status: string;
  requested_amount: number;
  approved_amount: number | null;
  disbursed_amount: number | null;
  outstanding_balance: number;
  total_repayable: number | null;
  due_date: string | null;
  created_at: string;
  submitted_at: string | null;
}

export interface AdminCustomer {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string;
  phone: string | null;
  id_number: string | null;
  employee_number: string | null;
  monthly_salary: number | null;
  pay_day: number | null;
  kyc_status: string;
  is_active: boolean;
  credit_limit: number;
  created_at: string;
  employer_name: string | null;
  employer_is_active: boolean | null;
  loan_count: number;
  loans: AdminCustomerLoan[];
}

export async function fetchAdminCustomers(
  search = '',
): Promise<AdminCustomer[]> {
  const accessToken = await getValidAccessToken();

  const { data, error } = await supabase.rpc(
    'get_admin_customers',
    {
      p_access_token: accessToken,
      p_search: search.trim() || null,
    },
  );

  if (error) {
    throw new Error(`Could not load customers: ${error.message}`);
  }

  const result = data as {
    error?: string;
    customers?: AdminCustomer[];
  } | null;

  if (!result) {
    throw new Error(
      'The server returned an empty customer response.',
    );
  }

  if (result.error) {
    throw new Error(result.error);
  }

  return result.customers ?? [];
}

// ── Admin loan application review ────────────────────────────────────────────

export type AdminLoanReviewFilter = 'pending' | 'flagged' | 'all';
export type AdminLoanReviewAction = 'approve' | 'reject' | 'flag';

export interface AdminReviewCustomer {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  id_number: string | null;
  employee_number: string | null;
  monthly_salary: number | null;
  pay_day: number | null;
  kyc_status: string | null;
  credit_limit: number | null;
}

export interface AdminReviewEmployer {
  id: string;
  name: string;
  is_active: boolean;
}

export interface AdminReviewDocument {
  id: string;
  document_type: string;
  file_name: string | null;
  file_url: string | null;
  mime_type: string | null;
  status: string;
  review_note: string | null;
  is_required: boolean;
}

export interface AdminReviewConsent {
  id: string;
  consent_type: string;
  consent_version: string | null;
  consent_text: string | null;
  accepted: boolean;
  accepted_at: string | null;
  signer_name: string | null;
}

export interface AdminReviewApplication {
  id: string;
  user_id: string;
  employer_id: string | null;
  requested_amount: number;
  approved_amount: number | null;
  disbursed_amount: number | null;
  outstanding_balance: number;
  total_repayable: number | null;
  interest_rate_bps: number;
  term_days: number;
  due_date: string | null;
  employee_number: string | null;
  monthly_salary: number | null;
  pay_day: number | null;
  purpose: string | null;
  status: string;
  risk_level: string | null;
  credit_score: number | null;
  consent_given: boolean | null;
  consent_timestamp: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
  admin_notes: string | null;
  submitted_at: string | null;
  created_at: string;
  customer: AdminReviewCustomer | null;
  employer: AdminReviewEmployer | null;
  documents: AdminReviewDocument[];
  consents: AdminReviewConsent[];
}

interface AdminLoanReviewQueueResponse {
  error?: string;
  applications?: AdminReviewApplication[] | null;
}

interface AdminLoanReviewResponse {
  success?: boolean;
  error?: string;
  loan_id?: string;
  status?: string;
  action?: AdminLoanReviewAction;
  reviewed_by?: string;
  current_status?: string;
}

/** Loads already-submitted loan applications and their document/consent records. */
export async function fetchAdminLoanReviewQueue(
  status: AdminLoanReviewFilter = 'pending',
): Promise<AdminReviewApplication[]> {
  const accessToken = await getValidAccessToken();

  const { data, error } = await supabase.rpc('get_admin_loan_review_queue', {
    p_access_token: accessToken,
    p_status: status,
  });

  if (error) {
    throw new Error(`Could not load loan review queue: ${error.message}`);
  }

  const result = data as AdminLoanReviewQueueResponse | null;
  if (!result) {
    throw new Error('The server returned an empty loan review response.');
  }
  if (result.error) {
    const messages: Record<string, string> = {
      INVALID_SESSION: 'Your session is invalid or has expired. Please sign in again.',
      UNAUTHORIZED_ADMIN_ACCESS: 'Your account is not authorised to review loan applications.',
      INVALID_STATUS_FILTER: 'The selected loan review filter is invalid.',
    };
    throw new Error(messages[result.error] ?? result.error);
  }

  return (result.applications ?? []).map(application => ({
    ...application,
    customer: application.customer ?? null,
    employer: application.employer ?? null,
    documents: Array.isArray(application.documents) ? application.documents : [],
    consents: Array.isArray(application.consents) ? application.consents : [],
  }));
}

/** Applies an admin decision to an existing submitted loan; it never creates a loan. */
export async function reviewAdminLoan(params: {
  loanId: string;
  action: AdminLoanReviewAction;
  /** Approved amount in cents. */
  approvedAmount?: number;
  rejectionReason?: string;
  adminNotes?: string;
}): Promise<void> {
  if (!params.loanId) throw new Error('A loan application must be selected.');
  if (!['approve', 'reject', 'flag'].includes(params.action)) {
    throw new Error('Invalid loan review action.');
  }
  if (
    params.action === 'approve' &&
    (!Number.isInteger(params.approvedAmount) || (params.approvedAmount ?? 0) <= 0)
  ) {
    throw new Error('Enter a valid approved amount.');
  }
  if (params.action === 'reject' && !params.rejectionReason?.trim()) {
    throw new Error('A rejection reason is required.');
  }

  const accessToken = await getValidAccessToken();
  const { data, error } = await supabase.rpc('review_admin_loan', {
    p_access_token: accessToken,
    p_loan_id: params.loanId,
    p_action: params.action,
    p_approved_amount: params.action === 'approve' ? params.approvedAmount : null,
    p_rejection_reason: params.action === 'reject' ? params.rejectionReason?.trim() : null,
    p_admin_notes: params.adminNotes?.trim() || null,
  });

  if (error) {
    throw new Error(`Could not save loan review decision: ${error.message}`);
  }

  const result = data as AdminLoanReviewResponse | null;
  if (!result) throw new Error('The server returned an empty review decision response.');
  if (result.error) {
    const messages: Record<string, string> = {
      INVALID_SESSION: 'Your session is invalid or has expired. Please sign in again.',
      UNAUTHORIZED_ADMIN_ACCESS: 'Your account is not authorised to review loan applications.',
      INVALID_ACTION: 'The selected review action is invalid.',
      LOAN_NOT_FOUND: 'This loan application could not be found.',
      LOAN_NOT_REVIEWABLE: `This application can no longer be reviewed (current status: ${result.current_status ?? 'unknown'}).`,
      INVALID_APPROVED_AMOUNT: 'The approved amount must be greater than zero and cannot exceed the requested amount.',
      REJECTION_REASON_REQUIRED: 'A rejection reason is required.',
    };
    throw new Error(messages[result.error] ?? result.error);
  }
  if (result.success !== true) {
    throw new Error('The server did not confirm that the review decision was saved.');
  }
}

// ── Employers / Loan Application ─────────────────────────────────────────────

export interface Employer {
  id: string;
  name: string;
  industry: string;
}

export async function fetchEmployers(): Promise<Employer[]> {
  const { data, error } = await supabase
    .from('employers')
    .select('id, name, industry')
    .eq('is_active', true)
    .order('name');

  if (error) throw new Error(error.message);

  return (data ?? []) as Employer[];
}

export interface EmploymentRequestResult {
  success?: boolean;
  error?: string;
  message?: string;
  request_id?: string;
  status?: string;
  roster_match?: boolean;
  employee_confirmation_required?: boolean;
}

export interface EmploymentConfirmationResult {
  success?: boolean;
  error?: string;
  message?: string;
  request_id?: string;
  status?: string;
  employee_confirmed?: boolean;
  employer_representatives_notified?: boolean;
  platform_review_required?: boolean;
}

/** Submit the selected employer and employee number using the existing customer session. */
export async function submitEmploymentRequest(
  employerId: string,
  employeeNumber: string,
): Promise<EmploymentRequestResult> {
  const accessToken = await getValidAccessToken();

  const { data, error } = await supabase.rpc(
    'submit_employment_request',
    {
      p_access_token: accessToken,
      p_employer_id: employerId,
      p_employee_number: employeeNumber.trim() || null,
    },
  );

  if (error) throw new Error(error.message);

  const result = data as EmploymentRequestResult;

  if (!result?.success || !result.request_id) {
    throw new Error(
      result?.error ??
      result?.message ??
      'Could not submit employment details.',
    );
  }

  return result;
}

/** Confirm the employee's submitted details. Employer verification remains a separate step. */
export async function confirmEmploymentRequest(
  requestId: string,
): Promise<EmploymentConfirmationResult> {
  const accessToken = await getValidAccessToken();

  const { data, error } = await supabase.rpc(
    'confirm_employment_request',
    {
      p_access_token: accessToken,
      p_request_id: requestId,
    },
  );

  if (error) throw new Error(error.message);

  const result = data as EmploymentConfirmationResult;

  if (!result?.success) {
    throw new Error(
      result?.error ??
      result?.message ??
      'Could not confirm employment details.',
    );
  }

  return result;
}

// ── Loan Documents and Application ───────────────────────────────────────────

export type DocumentType =
  | 'sa_id'
  | 'proof_of_residence'
  | 'payslip'
  | 'bank_statement'
  | 'employment_letter'
  | 'selfie'
  | 'other';

export interface StagedDocument {
  documentType: DocumentType;
  fileUri: string;
  fileName: string;
  mimeType: string;
}

export interface ConsentRecord {
  type: string;
  version: string;
  text: string;
}

interface UploadedLoanDocument {
  file_url: string;
  file_name: string;
  mime_type: string;
  document_type: string;
  storage_path: string;
}

export async function uploadStagedDocument(params: {
  userId: string;
  doc: StagedDocument;
}): Promise<UploadedLoanDocument> {
  const bucket = 'zaris-documents';

  const storagePath =
    `${params.userId}/loans/${params.doc.documentType}_${Date.now()}_${params.doc.fileName}`;

  let uploadData: Uint8Array | Blob;

  if (Platform.OS === 'web') {
    const response = await fetch(params.doc.fileUri);

    if (!response.ok) {
      throw new Error('Could not read the selected document.');
    }

    uploadData = await response.blob();
  } else {
    const FileSystem = await import('expo-file-system/legacy');

    const base64 = await FileSystem.readAsStringAsync(
      params.doc.fileUri,
      {
        encoding: FileSystem.EncodingType.Base64,
      },
    );

    uploadData = Buffer.from(base64, 'base64');
  }

  const { error: storageError } = await supabase.storage
    .from(bucket)
    .upload(storagePath, uploadData, {
      contentType: params.doc.mimeType,
      upsert: true,
    });

  if (storageError) {
    throw new Error(`Upload failed: ${storageError.message}`);
  }

  const { data: signedData, error: signedError } = await supabase.storage
    .from(bucket)
    .createSignedUrl(storagePath, 60 * 60 * 24 * 365 * 10);

  if (signedError || !signedData?.signedUrl) {
    // Remove the uploaded object if URL creation fails.
    await supabase.storage
      .from(bucket)
      .remove([storagePath]);

    throw new Error(
      `Could not generate file URL: ${signedError?.message}`,
    );
  }

  return {
    file_url: signedData.signedUrl,
    file_name: params.doc.fileName,
    mime_type: params.doc.mimeType,
    document_type: params.doc.documentType,
    storage_path: storagePath,
  };
}

export async function submitLoanApplication(params: {
  userId: string;
  requestedAmount: number;
  totalRepayable: number;
  interestRateBps: number;
  termDays: number;
  dueDate: string;
  purpose: string;
  isGreenLoan: boolean;
  employeeNumber: string;
  monthlySalary: number; // cents
  payDay: number;
  signature: string;
  consents: ConsentRecord[];
  stagedDocs: StagedDocument[];
  onProgress?: (msg: string) => void;
}): Promise<{ loanId: string; loanReference: string }> {
  const employeeNumber = params.employeeNumber.trim();
  const monthlySalary = Number(params.monthlySalary);
  const payDay = Number(params.payDay);

  if (!employeeNumber) {
    throw new Error('Please enter your employee number.');
  }

  if (!Number.isFinite(monthlySalary) || monthlySalary <= 0) {
    throw new Error('Please enter a valid monthly salary.');
  }

  if (
    !Number.isInteger(payDay) ||
    payDay < 1 ||
    payDay > 31
  ) {
    throw new Error('Please enter a valid payday.');
  }

  const uploadedDocs: {
    file_url: string;
    file_name: string;
    mime_type: string;
    document_type: string;
  }[] = [];

  const uploadedPaths: string[] = [];

  try {
    params.onProgress?.('Uploading documents…');

    for (const doc of params.stagedDocs) {
      const result = await uploadStagedDocument({
        userId: params.userId,
        doc,
      });

      // Keep the exact storage path for cleanup if submission fails.
      uploadedPaths.push(result.storage_path);

      // Do not send the internal storage path to the database RPC.
      const { storage_path, ...documentForDatabase } = result;

      uploadedDocs.push(documentForDatabase);
    }

    params.onProgress?.('Saving application…');

    const accessToken = await getValidAccessToken();

    // The database validates the custom session token and derives the
    // customer and employer from that authenticated session.
    // Employee details are submitted from the loan application form.
    const { data, error } = await supabase.rpc(
      'submit_loan_application_with_reference',
      {
        p_access_token: accessToken,
        p_requested_amount: params.requestedAmount,
        p_total_repayable: params.totalRepayable,
        p_interest_rate_bps: params.interestRateBps,
        p_term_days: params.termDays,
        p_due_date: params.dueDate,
        p_purpose: params.purpose,
        p_is_green_loan: params.isGreenLoan,
        p_employee_number: employeeNumber,
        p_monthly_salary: monthlySalary,
        p_pay_day: payDay,
        p_signature: params.signature,
        p_consents: params.consents,
        p_documents: uploadedDocs,
      },
    );

    if (error) {
      if (error.message.includes('DUPLICATE_SUBMISSION')) {
        throw new Error(
          'A submission is already in progress. Please wait a moment and try again.',
        );
      }

      throw new Error(error.message);
    }

    const result = data as {
      loan_id?: string;
      loan_reference?: string;
    } | null;

    if (
      !result ||
      typeof result.loan_id !== 'string' ||
      !result.loan_id ||
      typeof result.loan_reference !== 'string' ||
      !/^Z\d{7}$/.test(result.loan_reference)
    ) {
      throw new Error(
        'The server did not return a valid loan ID and reference number.',
      );
    }

    return {
      loanId: result.loan_id,
      loanReference: result.loan_reference,
    };
  } catch (err) {
    // Remove all documents uploaded for this failed application.
    if (uploadedPaths.length > 0) {
      await supabase.storage
        .from('zaris-documents')
        .remove(uploadedPaths);
    }

    throw err;
  }
}

// ── Document Upload ──────────────────────────────────────────────────────────

export async function uploadDocument(params: {
  userId: string;
  documentType: DocumentType;
  fileUri: string;
  fileName: string;
  mimeType: string;
  isRequired: boolean;
}): Promise<string> {
  const bucket = 'zaris-documents';

  const storagePath =
    `${params.userId}/${params.documentType}_${Date.now()}_${params.fileName}`;

  let uploadData: Uint8Array | Blob;

  if (Platform.OS === 'web') {
    const response = await fetch(params.fileUri);

    if (!response.ok) {
      throw new Error('Could not read the selected document.');
    }

    uploadData = await response.blob();
  } else {
    const FileSystem = await import('expo-file-system/legacy');

    const base64 = await FileSystem.readAsStringAsync(
      params.fileUri,
      {
        encoding: FileSystem.EncodingType.Base64,
      },
    );

    uploadData = Buffer.from(base64, 'base64');
  }

  const { error: storageError } = await supabase.storage
    .from(bucket)
    .upload(storagePath, uploadData, {
      contentType: params.mimeType,
      upsert: true,
    });

  if (storageError) {
    throw new Error(`Upload failed: ${storageError.message}`);
  }

  const { data: signedData, error: signedError } = await supabase.storage
    .from(bucket)
    .createSignedUrl(storagePath, 60 * 60 * 24 * 365 * 10);

  if (signedError || !signedData?.signedUrl) {
    throw new Error(
      `Could not generate file URL: ${signedError?.message}`,
    );
  }

  const { data: docId, error: dbError } = await supabase.rpc(
    'insert_fica_document',
    {
      p_user_id: params.userId,
      p_document_type: params.documentType,
      p_file_name: params.fileName,
      p_file_url: signedData.signedUrl,
      p_mime_type: params.mimeType,
      p_is_required: params.isRequired,
    },
  );

  if (dbError) {
    throw new Error(`Document record failed: ${dbError.message}`);
  }

  return docId as string;
}
