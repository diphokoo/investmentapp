import { getValidAccessToken, supabase } from './supabase';

export type PayrollProofFile = {
  uri: string;
  name: string;
  mimeType: string;
};

export type PayrollItem = {
  payroll_item_id: string;
  repayment_id: string;
  loan_id: string;
  user_id: string;
  employee_name: string;
  employee_number: string | null;
  email: string;
  scheduled_for: string | null;
  repayment_status: string;
  amount: number;
  allocated_amount: number;
};

export type PayrollReconciliation = {
  id: string;
  amount_received: number;
  received_on: string;
  bank_reference: string | null;
  notes: string | null;
  verified_by: string;
  verified_at: string;
};

export type AdminPayrollBatch = {
  id: string;
  batch_reference: string;
  employer_id: string;
  employer_name: string;
  payroll_period_start: string;
  payroll_period_end: string;
  total_deductions: number;
  remitted_amount: number | null;
  verified_amount: number;
  payment_reference: string | null;
  payment_date: string | null;
  proof_file_path: string | null;
  notes: string | null;
  status: string;
  rejection_reason: string | null;
  submitted_at: string | null;
  reconciled_at: string | null;
  items: PayrollItem[];
  reconciliations: PayrollReconciliation[];
  unapplied_credit: number;
};

async function token() {
  const value = await getValidAccessToken();
  if (!value) throw new Error('Your session has expired. Please sign in again.');
  return value;
}

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const accessToken = await token();
  const { data, error } = await supabase.rpc(name, {
    p_access_token: accessToken,
    ...args,
  });
  if (error) throw new Error(error.message || 'Unable to complete the request.');
  if (data?.success === false) throw new Error(data.message || data.error || 'The request was unsuccessful.');
  return data as T;
}

export async function uploadEmployerPayrollProof(batchId: string, file: PayrollProofFile, paymentDate: string) {
  if (!batchId) throw new Error('Payroll batch ID is required.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) throw new Error('Enter the payment date as YYYY-MM-DD.');
  const accessToken = await token();
  const form = new FormData();
  form.append('action', 'upload');
  form.append('access_token', accessToken);
  form.append('batch_id', batchId);

  if (typeof document !== 'undefined') {
    const response = await fetch(file.uri);
    if (!response.ok) throw new Error('Could not read the selected proof file.');
    const blob = await response.blob();
    form.append('file', blob, file.name);
  } else {
    form.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as any);
  }

  const { data, error } = await supabase.functions.invoke('employer-payroll-proof', { body: form });
  if (error) throw new Error(error.message || 'Payment proof upload failed.');
  if (!data?.success || !data.path) throw new Error(data?.error || 'Payment proof upload failed.');

  const { error: attachError } = await supabase.rpc('attach_employer_payroll_proof', {
    p_access_token: accessToken,
    p_batch_id: batchId,
    p_proof_file_path: data.path,
    p_payment_date: paymentDate,
  });
  if (attachError) throw new Error(attachError.message || 'Could not attach payment proof to the batch.');
  return data.path as string;
}

export async function submitEmployerPayrollBatchWithProof(params: {
  batchId: string;
  remittedAmount: number; // integer cents
  paymentReference: string;
  paymentDate: string;
  proofFilePath: string;
  notes?: string;
}) {
  if (!Number.isSafeInteger(params.remittedAmount) || params.remittedAmount <= 0) {
    throw new Error('Enter a valid remitted amount greater than zero.');
  }
  if (!params.paymentReference.trim()) throw new Error('Enter the bank payment reference.');
  if (!params.proofFilePath) throw new Error('Upload the payment proof before submitting.');
  return rpc('submit_employer_payroll_batch_with_proof', {
    p_batch_id: params.batchId,
    p_remitted_amount: params.remittedAmount,
    p_payment_reference: params.paymentReference.trim(),
    p_payment_date: params.paymentDate,
    p_proof_file_path: params.proofFilePath,
    p_notes: params.notes?.trim() || null,
  });
}

export async function getAdminEmployerPayrollBatches(): Promise<AdminPayrollBatch[]> {
  const result = await rpc<{ success: boolean; batches: AdminPayrollBatch[] }>('get_admin_employer_payroll_batches');
  return result.batches ?? [];
}

export async function reconcileEmployerPayrollBatch(params: {
  batchId: string;
  amountReceived: number; // integer cents
  receivedOn: string;
  bankReference?: string;
  notes?: string;
}) {
  if (!Number.isSafeInteger(params.amountReceived) || params.amountReceived <= 0) {
    throw new Error('Enter a valid amount received greater than zero.');
  }
  return rpc('reconcile_employer_payroll_batch', {
    p_batch_id: params.batchId,
    p_amount_received: params.amountReceived,
    p_received_on: params.receivedOn,
    p_bank_reference: params.bankReference?.trim() || null,
    p_notes: params.notes?.trim() || null,
  });
}

export async function rejectEmployerPayrollBatch(batchId: string, reason: string) {
  if (!reason.trim()) throw new Error('Enter a reason for rejecting this batch.');
  return rpc('reject_employer_payroll_batch', {
    p_batch_id: batchId,
    p_rejection_reason: reason.trim(),
  });
}

export async function getEmployerPayrollProofUrl(batchId: string): Promise<string> {
  const accessToken = await token();
  const { data, error } = await supabase.functions.invoke('employer-payroll-proof', {
    body: { action: 'download', access_token: accessToken, batch_id: batchId },
  });
  if (error) throw new Error(error.message || 'Could not open payment proof.');
  if (!data?.success || !data.signed_url) throw new Error(data?.error || 'Could not open payment proof.');
  return data.signed_url as string;
}
