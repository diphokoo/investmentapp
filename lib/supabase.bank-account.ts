// Merge this block into the existing lib/supabase.ts.
// It expects the existing `supabase` client and `getValidAccessToken()` helper.

export type BankAccountType = 'cheque' | 'current' | 'savings';
export type BankVerificationStatus = 'pending' | 'verified' | 'rejected';

export interface UserBankAccountStatus {
  id: string | null;
  bank_name: string | null;
  account_holder_name: string | null;
  masked_account_number: string | null;
  account_type: BankAccountType | null;
  branch_code: string | null;
  verification_status: BankVerificationStatus | null;
  rejection_reason: string | null;
  submitted_at: string | null;
  verified_at: string | null;
}
export interface AdminBankAccountQueueItem {
  id: string; user_id: string; first_name: string | null; last_name: string | null;
  email: string | null; bank_name: string; account_holder_name: string;
  masked_account_number: string; account_type: BankAccountType; branch_code: string;
  verification_status: BankVerificationStatus; submitted_at: string;
}
export interface AdminBankAccountDetail extends AdminBankAccountQueueItem {
  account_number: string; proof_storage_path: string; rejection_reason: string | null;
}
type BankResult = {
  success?: boolean; error?: string; message?: string; account?: any;
  record?: any; accounts?: any[]; status?: any; [key: string]: any;
};
function bankFailure(result: BankResult | null, fallback: string) {
  if (!result) return fallback;
  if (result.error) return result.error;
  if (result.success === false) return result.message ?? fallback;
  return null;
}
function unwrapBank(value: any) {
  return value?.account ?? value?.record ?? value?.status ?? value;
}

export async function fetchUserBankAccountStatus(): Promise<UserBankAccountStatus | null> {
  const token = await getValidAccessToken();
  const { data, error } = await supabase.rpc('get_user_bank_account_status', { p_access_token: token });
  if (error) throw new Error(error.message);
  const result = data as BankResult | null;
  const failure = bankFailure(result, 'Could not load bank account details.');
  if (failure) throw new Error(failure);
  const row = unwrapBank(result);
  if (!row || row.exists === false || row.has_account === false) return null;
  return {
    id: row.id ?? null, bank_name: row.bank_name ?? null,
    account_holder_name: row.account_holder_name ?? null,
    masked_account_number: row.masked_account_number ?? row.account_number_masked ?? row.masked_account ?? null,
    account_type: row.account_type ?? null, branch_code: row.branch_code ?? null,
    verification_status: row.verification_status ?? null,
    rejection_reason: row.rejection_reason ?? null,
    submitted_at: row.submitted_at ?? null, verified_at: row.verified_at ?? null,
  };
}

export async function uploadBankAccountProof(file: {
  uri: string; name: string; mimeType?: string | null; size?: number | null;
}): Promise<{ path: string }> {
  const token = await getValidAccessToken();
  const response = await fetch(file.uri);
  if (!response.ok) throw new Error('Could not read selected proof document.');
  const blob = await response.blob();
  if (!blob.size || blob.size > 5 * 1024 * 1024) throw new Error('Proof document must be no larger than 5 MB.');
  const mime = file.mimeType || blob.type;
  if (!['application/pdf', 'image/jpeg', 'image/png'].includes(mime)) {
    throw new Error('Only PDF, JPG and PNG files are accepted.');
  }
  const form = new FormData();
  form.append('action', 'upload');
  form.append('access_token', token);
  form.append('file', blob, file.name || 'bank-proof');
  const { data, error } = await supabase.functions.invoke('bank-account-proof', { body: form });
  if (error) throw new Error(error.message);
  if (data?.success !== true || !data?.path) throw new Error(data?.error ?? 'Could not upload proof document.');
  return { path: data.path as string };
}

export async function submitUserBankAccount(params: {
  bankName: string; accountHolderName: string; accountNumber: string;
  accountType: BankAccountType; branchCode: string; proofStoragePath: string;
}): Promise<void> {
  if (!params.bankName.trim() || !params.accountHolderName.trim() ||
      !params.accountNumber.trim() || !params.branchCode.trim() ||
      !params.proofStoragePath.trim()) throw new Error('Complete all bank details and upload proof.');
  const token = await getValidAccessToken();
  const { data, error } = await supabase.rpc('submit_user_bank_account', {
    p_access_token: token, p_bank_name: params.bankName.trim(),
    p_account_holder_name: params.accountHolderName.trim(),
    p_account_number: params.accountNumber.trim(), p_account_type: params.accountType,
    p_branch_code: params.branchCode.trim(), p_proof_storage_path: params.proofStoragePath,
  });
  if (error) throw new Error(error.message);
  const failure = bankFailure(data as BankResult | null, 'Could not submit bank details.');
  if (failure) throw new Error(failure);
}

export async function fetchAdminBankAccountQueue(): Promise<AdminBankAccountQueueItem[]> {
  const token = await getValidAccessToken();
  const { data, error } = await supabase.rpc('get_admin_bank_account_review_queue', { p_access_token: token });
  if (error) throw new Error(error.message);
  const result = data as BankResult | null;
  const failure = bankFailure(result, 'Could not load bank verification queue.');
  if (failure) throw new Error(failure);
  const rows = Array.isArray(result?.accounts) ? result.accounts
    : Array.isArray(result?.records) ? result.records
    : Array.isArray(result?.queue) ? result.queue
    : Array.isArray(result) ? result : [];
  return rows as AdminBankAccountQueueItem[];
}

export async function fetchAdminBankAccountDetail(id: string): Promise<AdminBankAccountDetail> {
  const token = await getValidAccessToken();
  const { data, error } = await supabase.rpc('get_admin_bank_account_detail', {
    p_access_token: token, p_account_id: id,
  });
  if (error) throw new Error(error.message);
  const result = data as BankResult | null;
  const failure = bankFailure(result, 'Could not load selected bank account.');
  if (failure) throw new Error(failure);
  const row = unwrapBank(result);
  if (!row?.id || !row?.account_number) throw new Error('Server returned incomplete bank account details.');
  return row as AdminBankAccountDetail;
}

export async function getAdminBankAccountProof(id: string): Promise<string> {
  const token = await getValidAccessToken();
  const { data, error } = await supabase.functions.invoke('bank-account-proof', {
    body: { action: 'download', access_token: token, account_id: id },
  });
  if (error) throw new Error(error.message);
  if (data?.success !== true || !data?.signed_url) throw new Error(data?.error ?? 'Could not open proof document.');
  return data.signed_url as string;
}

export async function reviewUserBankAccount(params: {
  accountId: string; action: 'approve' | 'reject'; rejectionReason?: string;
}): Promise<void> {
  if (!params.accountId) throw new Error('Select a bank account.');
  if (params.action === 'reject' && !params.rejectionReason?.trim()) throw new Error('A rejection reason is required.');
  const token = await getValidAccessToken();
  const { data, error } = await supabase.rpc('review_user_bank_account', {
    p_access_token: token, p_account_id: params.accountId, p_action: params.action,
    p_rejection_reason: params.action === 'reject' ? params.rejectionReason!.trim() : null,
  });
  if (error) throw new Error(error.message);
  const failure = bankFailure(data as BankResult | null, 'Could not save verification decision.');
  if (failure) throw new Error(failure);
}
