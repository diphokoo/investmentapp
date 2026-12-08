import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import {
  BankAccountType, UserBankAccountStatus, fetchUserBankAccountStatus,
  submitUserBankAccount, uploadBankAccountProof,
} from '../../lib/supabase';
import SubScreenShell from './shared/SubScreenShell';

interface Props { onBack: () => void; onNext?: () => void; }
const TYPES: { label: string; value: BankAccountType }[] = [
  { label: 'Cheque', value: 'cheque' }, { label: 'Current', value: 'current' },
  { label: 'Savings', value: 'savings' },
];
const STATUS: Record<string, { label: string; bg: string; color: string }> = {
  pending: { label: 'Pending review', bg: '#fffbeb', color: '#b45309' },
  verified: { label: 'Verified', bg: '#f0fdf4', color: '#15803d' },
  rejected: { label: 'Rejected', bg: '#fef2f2', color: '#b91c1c' },
};

export default function BankAccountScreen({ onBack, onNext }: Props) {
  const [current, setCurrent] = useState<UserBankAccountStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [bank, setBank] = useState('');
  const [holder, setHolder] = useState('');
  const [number, setNumber] = useState('');
  const [type, setType] = useState<BankAccountType>('cheque');
  const [branch, setBranch] = useState('');
  const [proof, setProof] = useState<{ uri: string; name: string; mimeType: string } | null>(null);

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
    } catch (e: any) { Alert.alert('Could not load bank details', e?.message ?? 'Try again.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const chooseProof = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/jpeg', 'image/png'], copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const a = result.assets[0];
      if (a.size && a.size > 5 * 1024 * 1024) return Alert.alert('File too large', 'Maximum file size is 5 MB.');
      const mime = a.mimeType ?? '';
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(mime)) {
        return Alert.alert('Unsupported file', 'Choose a PDF, JPG or PNG.');
      }
      setProof({ uri: a.uri, name: a.name, mimeType: mime });
    } catch (e: any) { Alert.alert('Could not select document', e?.message ?? 'Try again.'); }
  };

  const submitConfirmed = async () => {
    if (!proof || saving) return;
    try {
      setSaving(true);
      const uploaded = await uploadBankAccountProof(proof);
      await submitUserBankAccount({
        bankName: bank, accountHolderName: holder, accountNumber: number,
        accountType: type, branchCode: branch, proofStoragePath: uploaded.path,
      });
      setNumber(''); setProof(null);
      Alert.alert('Submitted', 'Your bank details are pending administrator verification.');
      await load();
    } catch (e: any) { Alert.alert('Submission failed', e?.message ?? 'Try again.'); }
    finally { setSaving(false); }
  };

  const submit = () => {
    if (!bank.trim() || !holder.trim() || !number.trim() || !branch.trim()) {
      return Alert.alert('Details required', 'Complete all bank account fields.');
    }
    if (!/^\d{6,20}$/.test(number.trim())) return Alert.alert('Invalid account number', 'Enter 6 to 20 digits.');
    if (!/^\d{4,10}$/.test(branch.trim())) return Alert.alert('Invalid branch code', 'Enter a numeric branch code.');
    if (!proof) return Alert.alert('Proof required', 'Upload proof of bank account.');
    void submitConfirmed();
  };

  const badge = current?.verification_status ? STATUS[current.verification_status] : null;

  return (
    <SubScreenShell title="Bank Account Details" onBack={onBack}>
      {loading ? <View style={s.loading}><ActivityIndicator size="large" /><Text style={s.muted}>Loading...</Text></View> : <>
        {current && <View style={s.card}>
          <View style={s.row}>
            <Ionicons name="card-outline" size={22} color="#15803d" />
            <View style={{ flex: 1 }}><Text style={s.heading}>Current bank details</Text><Text style={s.muted}>{current.bank_name}</Text></View>
            {badge && <Text style={{ color: badge.color, backgroundColor: badge.bg, padding: 7, borderRadius: 12, fontSize: 11, fontWeight: '700' }}>{badge.label}</Text>}
          </View>
          <Info label="Account holder" value={current.account_holder_name} />
          <Info label="Account number" value={current.masked_account_number ?? 'Hidden'} />
          <Info label="Account type" value={current.account_type} />
          {!!current.rejection_reason && <View style={s.rejectInfo}><Text style={{ fontWeight: '800', color: '#991b1b' }}>Administrator feedback</Text><Text style={{ color: '#7f1d1d' }}>{current.rejection_reason}</Text></View>}
          {current.verification_status === 'pending' && <Text style={{ color: '#b45309' }}>Awaiting administrator review.</Text>}
          {current.verification_status === 'verified' && <Text style={{ color: '#15803d' }}>Verified for eligible disbursements.</Text>}
        </View>}
        <View style={s.info}><Ionicons name="information-circle-outline" size={20} color="#2563eb" /><Text style={s.infoText}>Submit an account in your own name and upload recent proof. Changed details must be verified by an administrator before use.</Text></View>
        <View style={s.card}>
          <Text style={s.heading}>{current ? 'Submit or update bank details' : 'Add bank details'}</Text>
          <Field label="Bank name" value={bank} change={setBank} placeholder="e.g. FNB, Standard Bank, Capitec" />
          <Field label="Account holder name" value={holder} change={setHolder} placeholder="Name registered with bank" />
          <Field label="Account number" value={number} change={setNumber} placeholder="Account number" keyboardType="number-pad" secureTextEntry />
          <Text style={s.label}>Account type</Text>
          <View style={s.row}>{TYPES.map(x => <TouchableOpacity key={x.value} onPress={() => setType(x.value)} style={[s.type, type === x.value && s.typeSelected]}><Text style={{ color: type === x.value ? '#15803d' : '#64748b', fontWeight: '700', fontSize: 12 }}>{x.label}</Text></TouchableOpacity>)}</View>
          <Field label="Branch code" value={branch} change={setBranch} placeholder="Branch code" keyboardType="number-pad" />
          <Text style={s.label}>Proof of bank account</Text>
          <TouchableOpacity style={s.upload} onPress={chooseProof} disabled={saving}>
            <Ionicons name="cloud-upload-outline" size={22} color="#15803d" />
            <View style={{ flex: 1 }}><Text style={{ color: '#166534', fontWeight: '700' }}>{proof?.name ?? 'Choose proof document'}</Text><Text style={s.muted}>PDF, JPG or PNG · Maximum 5 MB</Text></View>
          </TouchableOpacity>
          <TouchableOpacity style={[s.submit, saving && { opacity: 0.6 }]} onPress={submit} disabled={saving}>
            {saving ? <ActivityIndicator color="#fff" /> : <Text style={{ color: '#fff', fontWeight: '800' }}>Submit for verification</Text>}
          </TouchableOpacity>
          {!!onNext && (
            <TouchableOpacity style={[s.submit, { backgroundColor: '#2563eb', marginTop: 4 }]} onPress={onNext}>
              <Text style={{ color: '#fff', fontWeight: '800' }}>Continue to Next Step</Text>
            </TouchableOpacity>
          )}
        </View>
      </>}
    </SubScreenShell>
  );
}
function Field(p: { label: string; value: string; change: (v: string) => void; placeholder: string; keyboardType?: 'default' | 'number-pad'; secureTextEntry?: boolean }) {
  return <><Text style={s.label}>{p.label}</Text><TextInput value={p.value} onChangeText={p.change} placeholder={p.placeholder} placeholderTextColor="#94a3b8" keyboardType={p.keyboardType} secureTextEntry={p.secureTextEntry} style={s.input} /></>;
}
function Info(p: { label: string; value?: string | null }) {
  return <View style={s.infoRow}><Text style={s.muted}>{p.label}</Text><Text style={s.value}>{p.value ?? '—'}</Text></View>;
}
const s = StyleSheet.create({
  loading: { padding: 40, alignItems: 'center', gap: 10 }, muted: { color: '#64748b', fontSize: 12 },
  card: { backgroundColor: '#fff', borderRadius: 15, padding: 16, gap: 12, borderWidth: 1, borderColor: '#e2e8f0' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 }, heading: { color: '#0f172a', fontSize: 15, fontWeight: '800' },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, borderTopWidth: 1, borderTopColor: '#f1f5f9', paddingTop: 9 },
  value: { color: '#1e293b', fontWeight: '700', fontSize: 12 }, rejectInfo: { backgroundColor: '#fef2f2', padding: 12, borderRadius: 10, gap: 5 },
  info: { flexDirection: 'row', gap: 9, backgroundColor: '#eff6ff', padding: 13, borderRadius: 12 }, infoText: { flex: 1, color: '#1e40af', fontSize: 12, lineHeight: 18 },
  label: { color: '#475569', fontWeight: '700', fontSize: 12, marginTop: 4 }, input: { minHeight: 45, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, paddingHorizontal: 12, color: '#0f172a' },
  type: { flex: 1, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 9, padding: 12, alignItems: 'center' }, typeSelected: { borderColor: '#16a34a', backgroundColor: '#f0fdf4' },
  upload: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 13, borderWidth: 1, borderStyle: 'dashed', borderColor: '#86efac', borderRadius: 11, backgroundColor: '#f0fdf4' },
  submit: { minHeight: 48, backgroundColor: '#16a34a', borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
});
