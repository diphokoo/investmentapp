
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import {
  fetchUserBankAccountStatus,
  submitUserBankAccount,
  uploadBankAccountProof,
} from '../../lib/supabase';

import type {
  BankAccountType,
  StagedLoanBankAccount,
  UserBankAccountStatus,
} from '../../lib/supabase';

import SubScreenShell from './shared/SubScreenShell';

interface Props {
  onBack: () => void;
  onNext?: (bankAccount: StagedLoanBankAccount) => void;
}

const TYPES: { label: string; value: BankAccountType }[] = [
  { label: 'Cheque', value: 'cheque' },
  { label: 'Current', value: 'current' },
  { label: 'Savings', value: 'savings' },
];

const STATUS: Record<
  string,
  { label: string; bg: string; color: string }
> = {
  pending: {
    label: 'Pending review',
    bg: '#fffbeb',
    color: '#b45309',
  },
  verified: {
    label: 'Verified',
    bg: '#f0fdf4',
    color: '#15803d',
  },
  rejected: {
    label: 'Rejected',
    bg: '#fef2f2',
    color: '#b91c1c',
  },
};

const REUSABLE_STATUSES = ['pending', 'verified'];

export default function BankAccountScreen({
  onBack,
  onNext,
}: Props) {
  const [current, setCurrent] =
    useState<UserBankAccountStatus | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [bank, setBank] = useState('');
  const [holder, setHolder] = useState('');
  const [number, setNumber] = useState('');
  const [type, setType] =
    useState<BankAccountType>('cheque');
  const [branch, setBranch] = useState('');

  const [proof, setProof] = useState<{
    uri: string;
    name: string;
    mimeType: string;
  } | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  // Load previously saved bank account details.
  const load = useCallback(async () => {
    try {
      setLoading(true);

      const row = await fetchUserBankAccountStatus();

      setCurrent(row);

      if (row) {
        setBank(row.bank_name ?? '');
        setHolder(row.account_holder_name ?? '');
        setType(row.account_type ?? 'cheque');
        setBranch(row.branch_code ?? '');
      }
    } catch (err: any) {
      setError(err?.message ?? 'Could not load bank details.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Allow the user to upload bank account proof.
  const chooseProof = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          'application/pdf',
          'image/jpeg',
          'image/png',
        ],
        copyToCacheDirectory: true,
      });

      if (result.canceled || !result.assets?.[0]) {
        return;
      }

      const asset = result.assets[0];

      if (asset.size && asset.size > 5 * 1024 * 1024) {
        setError('Maximum file size is 5 MB.');
        return;
      }

      const mimeType = asset.mimeType ?? '';

      if (
        ![
          'application/pdf',
          'image/jpeg',
          'image/png',
        ].includes(mimeType)
      ) {
        setError('Choose a PDF, JPG or PNG document.');
        return;
      }

      setProof({
        uri: asset.uri,
        name: asset.name,
        mimeType,
      });
    } catch (err: any) {
      setError(err?.message ?? 'Could not select document.');
    }
  };

  // Reuse an existing pending or verified bank account.
  const continueWithExisting = () => {
    setError(null);
    if (
      !current?.id ||
      !REUSABLE_STATUSES.includes(
        current.verification_status ?? '',
      )
    ) {
      setError('Bank account unavailable. Please submit updated bank details.');
      return;
    }

    onNext?.({
      mode: 'existing',
      accountId: current.id,
      verificationStatus:
        current.verification_status as 'pending' | 'verified',
      bankName: current.bank_name ?? '',
      accountHolderName:
        current.account_holder_name ?? '',
      maskedAccountNumber:
        current.masked_account_number ?? 'Hidden',
      accountType: current.account_type ?? 'cheque',
      branchCode: current.branch_code ?? '',
    });
  };

  // Validate and stage new bank account details.
  const stageNewDetails = () => {
    setError(null);
    setTouched(true);
    if (
      !bank.trim() ||
      !holder.trim() ||
      !number.trim() ||
      !branch.trim()
    ) {
      setError('Complete all bank account fields.');
      return;
    }

    if (!/^\d{6,20}$/.test(number.trim())) {
      setError('Enter an account number containing 6 to 20 digits.');
      return;
    }

    if (!/^\d{4,10}$/.test(branch.trim())) {
      setError('Enter a numeric branch code.');
      return;
    }

    if (!proof) {
      setError('Upload proof of bank account.');
      return;
    }

    const staged: StagedLoanBankAccount = {
      mode: 'new',
      bankName: bank.trim(),
      accountHolderName: holder.trim(),
      accountNumber: number.trim(),
      accountType: type,
      branchCode: branch.trim(),
      proof,
    };

    // Loan applications only stage details here.
    // The final loan submission handles persistence.
    if (onNext) {
      onNext(staged);
      return;
    }

    // Standalone Settings retains immediate-save behaviour.
    void (async () => {
      try {
        setSaving(true);

        const uploaded = await uploadBankAccountProof(
          staged.proof,
        );

        await submitUserBankAccount({
          bankName: staged.bankName,
          accountHolderName: staged.accountHolderName,
          accountNumber: staged.accountNumber,
          accountType: staged.accountType,
          branchCode: staged.branchCode,
          proofStoragePath: uploaded.path,
        });

        setNumber('');
        setProof(null);
        setError(null);

        await load();
      } catch (err: any) {
        setError(err?.message ?? 'Submission failed. Please try again.');
      } finally {
        setSaving(false);
      }
    })();
  };

  const loanFlow = typeof onNext === 'function';

  const errorBanner = error ? (
    <View style={s.errorBanner}>
      <Ionicons name="alert-circle-outline" size={16} color="#b91c1c" />
      <Text style={s.errorText}>{error}</Text>
    </View>
  ) : null;

  const reusable =
    loanFlow &&
    !!current?.id &&
    REUSABLE_STATUSES.includes(
      current.verification_status ?? '',
    );

  const badge = current?.verification_status
    ? STATUS[current.verification_status]
    : null;

  // In loan flow: render inline without SubScreenShell's full-screen layout.
  // In settings: render as a standalone sub-screen with SubScreenShell.
  const content = loading ? (
    <View style={s.loading}>
      <ActivityIndicator size="large" />
      <Text style={s.muted}>Loading your bank details...</Text>
    </View>
  ) : (
    <>
          {errorBanner}
          {/* Previously saved bank account */}
          {current && (
            <View style={s.card}>
              <View style={s.row}>
                <Ionicons
                  name="card-outline"
                  size={22}
                  color="#15803d"
                />

                <View style={{ flex: 1 }}>
                  <Text style={s.heading}>
                    Saved bank details
                  </Text>

                  <Text style={s.muted}>
                    {current.bank_name}
                  </Text>
                </View>

                {badge && (
                  <Text
                    style={{
                      color: badge.color,
                      backgroundColor: badge.bg,
                      padding: 7,
                      borderRadius: 12,
                      fontSize: 11,
                      fontWeight: '700',
                    }}
                  >
                    {badge.label}
                  </Text>
                )}
              </View>

              <Info
                label="Bank name"
                value={current.bank_name}
              />

              <Info
                label="Account holder"
                value={current.account_holder_name}
              />

              <Info
                label="Account number"
                value={
                  current.masked_account_number ?? 'Hidden'
                }
              />

              <Info
                label="Account type"
                value={current.account_type}
              />

              <Info
                label="Branch code"
                value={current.branch_code}
              />

              {!!current.rejection_reason && (
                <View style={s.rejectInfo}>
                  <Text
                    style={{
                      fontWeight: '800',
                      color: '#991b1b',
                    }}
                  >
                    Administrator feedback
                  </Text>

                  <Text style={{ color: '#7f1d1d' }}>
                    {current.rejection_reason}
                  </Text>
                </View>
              )}

              {current.verification_status === 'pending' && (
                <Text style={s.pendingText}>
                  Your bank details are awaiting administrator
                  verification. You can still use this account
                  to submit your loan application.
                </Text>
              )}

              {current.verification_status === 'verified' && (
                <Text style={s.verifiedText}>
                  Your bank account has been verified and is
                  available for eligible loan disbursements.
                </Text>
              )}

              {current.verification_status === 'rejected' && (
                <Text style={s.rejectedText}>
                  Your previous bank details were rejected.
                  Please update your details and upload new proof.
                </Text>
              )}
            </View>
          )}

          {/* Reuse an existing account */}
          {reusable ? (
            <>
              <View style={s.info}>
                <Ionicons
                  name="information-circle-outline"
                  size={20}
                  color="#2563eb"
                />

                <Text style={s.infoText}>
                  We found your saved bank account. The details
                  displayed above will be linked to this loan
                  application, so you do not need to enter them
                  again. Your account number is masked for security.
                </Text>
              </View>

              <TouchableOpacity
                style={s.submit}
                onPress={continueWithExisting}
              >
                <Text style={s.submitText}>
                  Continue with saved account
                </Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <View style={s.info}>
                <Ionicons
                  name="information-circle-outline"
                  size={20}
                  color="#2563eb"
                />

                <Text style={s.infoText}>
                  {loanFlow
                    ? 'Enter an account in your own name and upload recent proof. Your details will be submitted for administrator verification when you submit your loan application on the final review screen.'
                    : 'Submit an account in your own name and upload recent proof. Changed details must be verified by an administrator before use.'}
                </Text>
              </View>

              {/* New or updated bank account form */}
              <View style={s.card}>
                <Text style={s.heading}>
                  {current?.verification_status === 'rejected'
                    ? 'Update rejected bank details'
                    : 'Add bank details'}
                </Text>

                <Field
                  label="Bank name"
                  value={bank}
                  change={setBank}
                  placeholder="e.g. FNB, Standard Bank, Capitec"
                  invalid={touched && !bank.trim()}
                />

                <Field
                  label="Account holder name"
                  value={holder}
                  change={setHolder}
                  placeholder="Name registered with bank"
                  invalid={touched && !holder.trim()}
                />

                <Field
                  label="Account number"
                  value={number}
                  change={v => setNumber(v.replace(/\D/g, ''))}
                  placeholder="Account number"
                  keyboardType="number-pad"
                  invalid={touched && !number.trim()}
                />

                <Text style={s.label}>
                  Account type
                </Text>

                <View style={s.row}>
                  {TYPES.map(option => (
                    <TouchableOpacity
                      key={option.value}
                      onPress={() => setType(option.value)}
                      style={[
                        s.type,
                        type === option.value &&
                          s.typeSelected,
                      ]}
                    >
                      <Text
                        style={{
                          color:
                            type === option.value
                              ? '#15803d'
                              : '#64748b',
                          fontWeight: '700',
                          fontSize: 12,
                        }}
                      >
                        {option.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Field
                  label="Branch code"
                  value={branch}
                  change={setBranch}
                  placeholder="Branch code"
                  keyboardType="number-pad"
                  invalid={touched && !branch.trim()}
                />

                <Text style={s.label}>
                  Proof of bank account
                </Text>

                <TouchableOpacity
                  style={[s.upload, touched && !proof && s.uploadInvalid]}
                  onPress={chooseProof}
                >
                  <Ionicons
                    name="cloud-upload-outline"
                    size={22}
                    color="#15803d"
                  />

                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        color: '#166534',
                        fontWeight: '700',
                      }}
                    >
                      {proof?.name ?? 'Choose proof document'}
                    </Text>

                    <Text style={s.muted}>
                      PDF, JPG or PNG · Maximum 5 MB
                    </Text>
                  </View>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    s.submit,
                    saving && { opacity: 0.6 },
                  ]}
                  onPress={stageNewDetails}
                  disabled={saving}
                >
                  {saving ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={s.submitText}>
                      {loanFlow
                        ? 'Continue to Review'
                        : 'Submit for verification'}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </>
          )}
      </>
  );

  if (loanFlow) {
    return (
      <ScrollView
        style={s.loanFlowScroll}
        contentContainerStyle={s.loanFlowContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {content}
      </ScrollView>
    );
  }

  return (
    <SubScreenShell title="Bank Account Details" onBack={onBack}>
      {content}
    </SubScreenShell>
  );
}

function Field(p: {
  label: string;
  value: string;
  change: (v: string) => void;
  placeholder: string;
  keyboardType?: 'default' | 'number-pad';
  invalid?: boolean;
}) {
  return (
    <>
      <Text style={s.label}>{p.label}</Text>

      <TextInput
        value={p.value}
        onChangeText={p.change}
        placeholder={p.placeholder}
        placeholderTextColor="#94a3b8"
        keyboardType={p.keyboardType}
        style={[s.input, p.invalid && s.inputInvalid]}
      />
    </>
  );
}

function Info(p: {
  label: string;
  value?: string | null;
}) {
  return (
    <View style={s.infoRow}>
      <Text style={s.muted}>{p.label}</Text>

      <Text style={s.value}>
        {p.value ?? '—'}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  loading: {
    padding: 40,
    alignItems: 'center',
    gap: 10,
  },

  muted: {
    color: '#64748b',
    fontSize: 12,
  },

  card: {
    backgroundColor: '#fff',
    borderRadius: 15,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },

  heading: {
    color: '#0f172a',
    fontSize: 15,
    fontWeight: '800',
  },

  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    paddingTop: 9,
  },

  value: {
    color: '#1e293b',
    fontWeight: '700',
    fontSize: 12,
    flexShrink: 1,
    textAlign: 'right',
  },

  rejectInfo: {
    backgroundColor: '#fef2f2',
    padding: 12,
    borderRadius: 10,
    gap: 5,
  },

  pendingText: {
    color: '#b45309',
    fontSize: 12,
    lineHeight: 18,
  },

  verifiedText: {
    color: '#15803d',
    fontSize: 12,
    lineHeight: 18,
  },

  rejectedText: {
    color: '#b91c1c',
    fontSize: 12,
    lineHeight: 18,
  },

  info: {
    flexDirection: 'row',
    gap: 9,
    backgroundColor: '#eff6ff',
    padding: 13,
    borderRadius: 12,
  },

  infoText: {
    flex: 1,
    color: '#1e40af',
    fontSize: 12,
    lineHeight: 18,
  },

  label: {
    color: '#475569',
    fontWeight: '700',
    fontSize: 12,
    marginTop: 4,
  },

  input: {
    minHeight: 45,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 12,
    color: '#0f172a',
  },

  inputInvalid: {
    borderColor: '#f87171',
    backgroundColor: '#fff5f5',
  },

  type: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 9,
    padding: 12,
    alignItems: 'center',
  },

  typeSelected: {
    borderColor: '#16a34a',
    backgroundColor: '#f0fdf4',
  },

  upload: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 13,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#86efac',
    borderRadius: 11,
    backgroundColor: '#f0fdf4',
  },

  uploadInvalid: {
    borderColor: '#f87171',
    backgroundColor: '#fff5f5',
  },

  submit: {
    minHeight: 48,
    backgroundColor: '#16a34a',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },

  submitText: {
    color: '#fff',
    fontWeight: '800',
  },

  loanFlowScroll: {
    flex: 1,
  },

  loanFlowContent: {
    paddingHorizontal: 20,
    paddingBottom: 32,
    gap: 16,
  },

  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 10,
    padding: 12,
  },

  errorText: {
    flex: 1,
    color: '#b91c1c',
    fontSize: 13,
    fontWeight: '600',
  },
});