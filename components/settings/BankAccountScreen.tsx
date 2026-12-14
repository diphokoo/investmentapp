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
  BankAccountType,
  StagedLoanBankAccount,
  UserBankAccountStatus,
  fetchUserBankAccountStatus,
  submitUserBankAccount,
  uploadBankAccountProof,
} from '../../lib/supabase';
import SubScreenShell from './shared/SubScreenShell';

interface Props {
  onBack: () => void;
  onNext?: (bankAccount: StagedLoanBankAccount) => void;
}

const TYPES: { label: string; value: BankAccountType }[] = [
  { label: 'Cheque',  value: 'cheque'  },
  { label: 'Current', value: 'current' },
  { label: 'Savings', value: 'savings' },
];

const STATUS_META: Record<string, { label: string; bg: string; color: string }> = {
  pending:  { label: 'Pending review', bg: '#fffbeb', color: '#b45309' },
  verified: { label: 'Verified',       bg: '#f0fdf4', color: '#15803d' },
  rejected: { label: 'Rejected',       bg: '#fef2f2', color: '#b91c1c' },
};

const REUSABLE = ['pending', 'verified'];

export default function BankAccountScreen({ onBack, onNext }: Props) {
  const loanFlow = typeof onNext === 'function';

  const [current,  setCurrent]  = useState<UserBankAccountStatus | null>(null);
  const [loading,  setLoading]  = useState(true);
  const [saving,   setSaving]   = useState(false);
  const [error,    setError]    = useState<string | null>(null);
  const [touched,  setTouched]  = useState(false);

  const [bank,   setBank]   = useState('');
  const [holder, setHolder] = useState('');
  const [number, setNumber] = useState('');
  const [type,   setType]   = useState<BankAccountType>('cheque');
  const [branch, setBranch] = useState('');
  const [proof,  setProof]  = useState<{ uri: string; name: string; mimeType: string } | null>(null);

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

  useEffect(() => { void load(); }, [load]);

  const chooseProof = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/jpeg', 'image/png'],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      if (asset.size && asset.size > 5 * 1024 * 1024) {
        setError('Maximum file size is 5 MB.');
        return;
      }
      const mimeType = asset.mimeType ?? '';
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(mimeType)) {
        setError('Choose a PDF, JPG or PNG document.');
        return;
      }
      setProof({ uri: asset.uri, name: asset.name, mimeType });
      setError(null);
    } catch (err: any) {
      setError(err?.message ?? 'Could not select document.');
    }
  };

  const continueWithExisting = () => {
    setError(null);
    if (!current?.id || !REUSABLE.includes(current.verification_status ?? '')) {
      setError('Bank account unavailable. Please submit updated bank details.');
      return;
    }
    onNext?.({
      mode: 'existing',
      accountId: current.id,
      verificationStatus: current.verification_status as 'pending' | 'verified',
      bankName: current.bank_name ?? '',
      accountHolderName: current.account_holder_name ?? '',
      maskedAccountNumber: current.masked_account_number ?? 'Hidden',
      accountType: current.account_type ?? 'cheque',
      branchCode: current.branch_code ?? '',
    });
  };

  const stageNewDetails = () => {
    setError(null);
    setTouched(true);
    if (!bank.trim() || !holder.trim() || !number.trim() || !branch.trim()) {
      setError('Complete all bank account fields.');
      return;
    }
    if (!/^\d{6,20}$/.test(number.trim())) {
      setError('Account number must be 6–20 digits.');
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

    if (loanFlow) {
      onNext!(staged);
      return;
    }

    // Standalone settings path — upload + save immediately
    void (async () => {
      try {
        setSaving(true);
        const uploaded = await uploadBankAccountProof(staged.proof);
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
        setTouched(false);
        await load();
      } catch (err: any) {
        setError(err?.message ?? 'Submission failed. Please try again.');
      } finally {
        setSaving(false);
      }
    })();
  };

  const reusable = loanFlow && !!current?.id && REUSABLE.includes(current.verification_status ?? '');
  const badge    = current?.verification_status ? STATUS_META[current.verification_status] : null;

  const errorBanner = error ? (
    <View style={s.errorBanner}>
      <Ionicons name="alert-circle-outline" size={16} color="#b91c1c" />
      <Text style={s.errorText}>{error}</Text>
    </View>
  ) : null;

  const content = loading ? (
    <View style={s.loading}>
      <ActivityIndicator size="large" />
      <Text style={s.muted}>Loading bank details…</Text>
    </View>
  ) : (
    <>
      {errorBanner}

      {/* Existing account card */}
      {current && (
        <View style={s.card}>
          <View style={s.row}>
            <Ionicons name="card-outline" size={22} color="#15803d" />
            <View style={{ flex: 1 }}>
              <Text style={s.heading}>Saved bank details</Text>
              <Text style={s.muted}>{current.bank_name}</Text>
            </View>
            {badge && (
              <Text style={{ color: badge.color, backgroundColor: badge.bg, padding: 7, borderRadius: 12, fontSize: 11, fontWeight: '700' }}>
                {badge.label}
              </Text>
            )}
          </View>
          <InfoRow label="Bank name"       value={current.bank_name} />
          <InfoRow label="Account holder"  value={current.account_holder_name} />
          <InfoRow label="Account number"  value={current.masked_account_number ?? 'Hidden'} />
          <InfoRow label="Account type"    value={current.account_type} />
          <InfoRow label="Branch code"     value={current.branch_code} />
          {!!current.rejection_reason && (
            <View style={s.rejectInfo}>
              <Text style={{ fontWeight: '800', color: '#991b1b' }}>Administrator feedback</Text>
              <Text style={{ color: '#7f1d1d' }}>{current.rejection_reason}</Text>
            </View>
          )}
          {current.verification_status === 'pending'  && <Text style={s.pendingText}>Awaiting administrator verification. You can still use this account to submit your loan application.</Text>}
          {current.verification_status === 'verified' && <Text style={s.verifiedText}>Your bank account has been verified.</Text>}
          {current.verification_status === 'rejected' && <Text style={s.rejectedText}>Your previous bank details were rejected. Please update your details and upload new proof.</Text>}
        </View>
      )}

      {reusable ? (
        <>
          <View style={s.info}>
            <Ionicons name="information-circle-outline" size={20} color="#2563eb" />
            <Text style={s.infoText}>
              Your saved bank account will be linked to this loan application. You do not need to enter the details again.
            </Text>
          </View>
          <TouchableOpacity style={s.submit} onPress={continueWithExisting}>
            <Text style={s.submitText}>Continue with saved account</Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          <View style={s.info}>
            <Ionicons name="information-circle-outline" size={20} color="#2563eb" />
            <Text style={s.infoText}>
              {loanFlow
                ? 'Enter an account in your own name and upload recent proof. Details are submitted when you complete the final review.'
                : 'Submit an account in your own name and upload recent proof. Changed details must be verified by an administrator before use.'}
            </Text>
          </View>

          <View style={s.card}>
            <Text style={s.heading}>
              {current?.verification_status === 'rejected' ? 'Update rejected bank details' : 'Add bank details'}
            </Text>

            <Field label="Bank name"           value={bank}   change={setBank}   placeholder="e.g. FNB, Standard Bank, Capitec" invalid={touched && !bank.trim()} />
            <Field label="Account holder name" value={holder} change={setHolder} placeholder="Name registered with bank"         invalid={touched && !holder.trim()} />

            <Text style={s.label}>Account number</Text>
            <TextInput
              value={number}
              onChangeText={v => setNumber(v.replace(/\D/g, ''))}
              placeholder="Account number"
              placeholderTextColor="#94a3b8"
              keyboardType="number-pad"
              style={[s.input, touched && !number.trim() && s.inputInvalid]}
            />

            <Text style={s.label}>Account type</Text>
            <View style={s.row}>
              {TYPES.map(opt => (
                <TouchableOpacity
                  key={opt.value}
                  onPress={() => setType(opt.value)}
                  style={[s.typeBtn, type === opt.value && s.typeBtnSelected]}
                >
                  <Text style={{ color: type === opt.value ? '#15803d' : '#64748b', fontWeight: '700', fontSize: 12 }}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Field label="Branch code" value={branch} change={setBranch} placeholder="Branch code" keyboardType="number-pad" invalid={touched && !branch.trim()} />

            <Text style={s.label}>Proof of bank account</Text>
            <TouchableOpacity style={[s.upload, touched && !proof && s.uploadInvalid]} onPress={chooseProof}>
              <Ionicons name="cloud-upload-outline" size={22} color="#15803d" />
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#166534', fontWeight: '700' }}>{proof?.name ?? 'Choose proof document'}</Text>
                <Text style={s.muted}>PDF, JPG or PNG · Maximum 5 MB</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={[s.submit, saving && { opacity: 0.6 }]}
              onPress={stageNewDetails}
              disabled={saving}
            >
              {saving
                ? <ActivityIndicator color="#fff" />
                : <Text style={s.submitText}>{loanFlow ? 'Continue to Review' : 'Submit for verification'}</Text>}
            </TouchableOpacity>
          </View>
        </>
      )}
    </>
  );

  if (loanFlow) {
    return (
      <ScrollView style={s.loanScroll} contentContainerStyle={s.loanContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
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

function Field(p: { label: string; value: string; change: (v: string) => void; placeholder: string; keyboardType?: 'default' | 'number-pad'; invalid?: boolean }) {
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

function InfoRow(p: { label: string; value?: string | null }) {
  return (
    <View style={s.infoRow}>
      <Text style={s.muted}>{p.label}</Text>
      <Text style={s.infoVal}>{p.value ?? '—'}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  loanScroll:  { flex: 1 },
  loanContent: { paddingHorizontal: 20, paddingBottom: 32, gap: 16 },
  loading:     { padding: 40, alignItems: 'center', gap: 10 },
  muted:       { color: '#64748b', fontSize: 12 },
  card:        { backgroundColor: '#fff', borderRadius: 15, padding: 16, gap: 12, borderWidth: 1, borderColor: '#e2e8f0' },
  row:         { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heading:     { color: '#0f172a', fontSize: 15, fontWeight: '800' },
  infoRow:     { flexDirection: 'row', justifyContent: 'space-between', gap: 10, borderTopWidth: 1, borderTopColor: '#f1f5f9', paddingTop: 9 },
  infoVal:     { color: '#1e293b', fontWeight: '700', fontSize: 12, flexShrink: 1, textAlign: 'right' },
  rejectInfo:  { backgroundColor: '#fef2f2', padding: 12, borderRadius: 10, gap: 5 },
  pendingText: { color: '#b45309', fontSize: 12, lineHeight: 18 },
  verifiedText:{ color: '#15803d', fontSize: 12, lineHeight: 18 },
  rejectedText:{ color: '#b91c1c', fontSize: 12, lineHeight: 18 },
  info:        { flexDirection: 'row', gap: 9, backgroundColor: '#eff6ff', padding: 13, borderRadius: 12 },
  infoText:    { flex: 1, color: '#1e40af', fontSize: 12, lineHeight: 18 },
  label:       { color: '#475569', fontWeight: '700', fontSize: 12, marginTop: 4 },
  input:       { minHeight: 45, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, paddingHorizontal: 12, color: '#0f172a' },
  inputInvalid:{ borderColor: '#f87171', backgroundColor: '#fff5f5' },
  typeBtn:     { flex: 1, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 9, padding: 12, alignItems: 'center' },
  typeBtnSelected: { borderColor: '#16a34a', backgroundColor: '#f0fdf4' },
  upload:      { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 13, borderWidth: 1, borderStyle: 'dashed', borderColor: '#86efac', borderRadius: 11, backgroundColor: '#f0fdf4' },
  uploadInvalid: { borderColor: '#f87171', backgroundColor: '#fff5f5' },
  submit:      { minHeight: 48, backgroundColor: '#16a34a', borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  submitText:  { color: '#fff', fontWeight: '800' },
  errorBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', borderRadius: 10, padding: 12 },
  errorText:   { flex: 1, color: '#b91c1c', fontSize: 13, fontWeight: '600' },
});
