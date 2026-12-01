
import { getValidAccessToken, supabase } from './supabase';

// --------------------------------------------------
// TYPES
// --------------------------------------------------

export type EmployerOption = {
  id: string;
  name: string;
};

export type EmployerDashboardData = {
  is_global_admin: boolean;

  employers: EmployerOption[];

  employer: {
    id: string;
    name: string;
    payroll_cycle_day: number | null;
  };

  summary: {
    employee_count: number;
    pending_verifications: number;
    active_loans: number;
    outstanding_balance: number;
    due_this_period: number;
    submitted_batches: number;
  };

  employees: {
    id: string;
    first_name: string | null;
    last_name: string | null;
    email: string;
    employee_number: string | null;
    monthly_salary: number | null;
    employment_status: string;
    created_at: string;
  }[];

  requests: {
    id: string;
    user_id: string;
    first_name: string | null;
    last_name: string | null;
    email: string;
    id_number: string;
    employee_number: string | null;
    status: string;
    employee_confirmed_at: string | null;
    created_at: string;
  }[];

  loans: {
    id: string;
    user_id: string;
    employee_name: string;
    employee_number: string | null;
    outstanding_balance: number;
    total_repayable: number | null;
    due_date: string | null;
    status: string;
    pay_day: number | null;
  }[];

  batches: {
    id: string;
    payroll_period_start: string;
    payroll_period_end: string;
    total_deductions: number;
    remitted_amount: number | null;
    status: string;
    payment_reference: string | null;
    created_at: string;
  }[];
};


export type EmployerPortfolioSummary = {
  total_employers: number; employee_count: number; pending_verifications: number;
  new_loan_applications: number; approved_applications: number; active_loans: number;
  total_outstanding: number; overdue_balance: number; overdue_repayments: number;
};
export type EmployerPortfolioEmployer = {
  id: string; name: string; employee_count: number; pending_verifications: number;
  new_loan_applications: number; approved_applications: number; active_loans: number;
  outstanding_balance: number; overdue_balance: number; overdue_repayments: number;
};
export type EmployerPortfolioNotification = {
  id: string; type: 'employment' | 'loan' | 'overdue'; employer_id: string;
  employer_name: string; title: string; message: string; created_at: string;
};
export type EmployerPortfolioData = {
  success: boolean; is_global_admin: true; portfolio: EmployerPortfolioSummary;
  employer_summaries: EmployerPortfolioEmployer[]; notifications: EmployerPortfolioNotification[];
};

export type PayrollBatchResult = {
  success: boolean;
  batch_id: string;
  employer_id?: string;
  total_deductions: number;
  item_count: number;
};

export type PayrollSubmissionResult = {
  success: boolean;
  batch_id: string;
  employer_id?: string;
  status: string;
  remitted_amount: number;
  message?: string;
};

// --------------------------------------------------
// AUTHENTICATION AND RPC HELPER
// --------------------------------------------------

async function getAccessToken(): Promise<string> {
  const accessToken = await getValidAccessToken();

  if (!accessToken) {
    throw new Error('Your session has expired. Please sign in again.');
  }

  return accessToken;
}

async function rpc<T>(
  functionName: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  const accessToken = await getAccessToken();

  const { data, error } = await supabase.rpc(functionName, {
    p_access_token: accessToken,
    ...args,
  });

  if (error) {
    console.error(`RPC error (${functionName}):`, error);
    throw new Error(error.message || 'Unable to complete the request.');
  }

  if (data?.success === false) {
    throw new Error(
      data.message || data.error || 'The request was unsuccessful.'
    );
  }

  return data as T;
}

// --------------------------------------------------
// EMPLOYER DASHBOARD
// --------------------------------------------------

/**
 * Loads dashboard information for a company.
 *
 * Ordinary employers:
 * - Can only load their own company.
 *
 * Global employer administrators:
 * - Can load any active company by passing its ID.
 * - Can load the default company when no ID is supplied.
 */
export async function getEmployerDashboard(
  employerId?: string
): Promise<EmployerDashboardData> {
  return rpc<EmployerDashboardData>('get_employer_dashboard', {
    p_employer_id: employerId || null,
  });
}

/** Loads cross-company totals. Backend requires an active global access grant. */
export async function getEmployerPortfolio(): Promise<EmployerPortfolioData> {
  return rpc<EmployerPortfolioData>('get_employer_portfolio');
}

// --------------------------------------------------
// EMPLOYMENT VERIFICATION
// --------------------------------------------------

export type EmploymentReviewAction = 'approve' | 'reject' | 'flag';

/**
 * Reviews an employee's employment verification request.
 *
 * The backend must verify that the logged-in employer:
 * - Owns the request's company, OR
 * - Has active cross-company access.
 */
export async function reviewEmploymentRequest(
  requestId: string,
  action: EmploymentReviewAction,
  rejectionReason?: string,
  employerNotes?: string
): Promise<unknown> {
  if (!requestId) {
    throw new Error('Employment request ID is required.');
  }

  if (!['approve', 'reject', 'flag'].includes(action)) {
    throw new Error('Invalid employment review action.');
  }

  if (action === 'reject' && !rejectionReason?.trim()) {
    throw new Error('Please provide a reason for rejecting this request.');
  }

  return rpc('review_employment_request', {
    p_request_id: requestId,
    p_action: action,
    p_rejection_reason: rejectionReason?.trim() || null,
    p_employer_notes: employerNotes?.trim() || null,
  });
}

// --------------------------------------------------
// PAYROLL BATCH CREATION
// --------------------------------------------------

/**
 * Creates a payroll batch for a selected company.
 *
 * For Obi:
 * - employerId must be the selected company's ID.
 *
 * For ordinary employers:
 * - The backend restricts the operation to their own company.
 */
export async function createEmployerPayrollBatch(
  start: string,
  end: string,
  employerId?: string
): Promise<PayrollBatchResult> {
  if (!start || !end) {
    throw new Error('Please select a payroll period.');
  }

  if (end < start) {
    throw new Error('The payroll period end date cannot be before the start date.');
  }

  return rpc<PayrollBatchResult>('create_employer_payroll_batch', {
    p_period_start: start,
    p_period_end: end,
    p_employer_id: employerId || null,
  });
}

// --------------------------------------------------
// PAYROLL REMITTANCE SUBMISSION
// --------------------------------------------------

/**
 * Submits a company's payroll remittance.
 *
 * This records the remittance submission only.
 * It does not mark loan repayments as completed.
 */
export async function submitEmployerPayrollBatch(
  batchId: string,
  remittedAmount: number,
  reference: string,
  notes?: string
): Promise<PayrollSubmissionResult> {
  if (!batchId) {
    throw new Error('Payroll batch ID is required.');
  }

  if (!Number.isFinite(remittedAmount) || remittedAmount <= 0) {
    throw new Error('Enter a valid remittance amount greater than zero.');
  }

  if (!reference?.trim()) {
    throw new Error('Please enter the payment reference.');
  }

  return rpc<PayrollSubmissionResult>('submit_employer_payroll_batch', {
    p_batch_id: batchId,
    p_remitted_amount: remittedAmount,
    p_payment_reference: reference.trim(),
    p_notes: notes?.trim() || null,
  });
}
