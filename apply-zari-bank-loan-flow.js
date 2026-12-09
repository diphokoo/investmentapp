const fs = require('fs');
function read(path) { if (!fs.existsSync(path)) throw new Error(`Missing file: ${path}`); return fs.readFileSync(path, 'utf8'); }
const pendingWrites = {};
function write(path, content) { pendingWrites[path] = content; }
function replaceOnce(source, search, replacement, label) {
  const first = source.indexOf(search);
  if (first < 0) throw new Error(`Could not find expected code: ${label}`);
  if (source.indexOf(search, first + search.length) >= 0) throw new Error(`Expected one occurrence, found multiple: ${label}`);
  return source.slice(0, first) + replacement + source.slice(first + search.length);
}

let loans = read('components/loans/LoansScreen.tsx');
loans = replaceOnce(loans, "import { StagedDocument } from '@/lib/supabase';", "import { StagedBankAccount, StagedDocument } from '@/lib/supabase';", 'LoansScreen Supabase import');
loans = replaceOnce(loans,
  "  const [stagedDocs,      setStagedDocs]      = useState<StagedDocument[]>([]);\n  const [consentData,     setConsentData]     = useState<ConsentData | null>(null);",
  "  const [stagedDocs,      setStagedDocs]      = useState<StagedDocument[]>([]);\n  const [stagedBankAccount, setStagedBankAccount] = useState<StagedBankAccount | null>(null);\n  const [consentData,     setConsentData]     = useState<ConsentData | null>(null);", 'LoansScreen staged bank state');
loans = replaceOnce(loans, "    setStagedDocs([]);\n    setConsentData(null);", "    setStagedDocs([]);\n    setStagedBankAccount(null);\n    setConsentData(null);", 'LoansScreen reset state');
loans = replaceOnce(loans,
  "<BankAccountScreen\n              onBack={() => setStep(4)}\n              onNext={() => setStep(6)}\n            />",
  "<BankAccountScreen\n              initial={stagedBankAccount}\n              onBack={() => setStep(4)}\n              onNext={account => { setStagedBankAccount(account); setStep(6); }}\n            />", 'LoansScreen bank step');
loans = replaceOnce(loans, "{step === 7 && company && loanDetails && employeeDetails && consentData && (", "{step === 7 && company && loanDetails && employeeDetails && consentData && stagedBankAccount && (", 'LoansScreen submit guard');
loans = replaceOnce(loans,
  "              stagedDocs={stagedDocs}\n              onBack={() => setStep(6)}",
  "              stagedDocs={stagedDocs}\n              bankAccount={stagedBankAccount}\n              onBankAccountSaved={accountId => setStagedBankAccount({ mode: 'existing', accountId })}\n              onBack={() => setStep(6)}", 'LoansScreen submit props');
write('components/loans/LoansScreen.tsx', loans);

let submit = read('components/loans/SubmitApplication.tsx');
submit = replaceOnce(submit, "import { StagedDocument, submitLoanApplication } from '@/lib/supabase';", "import { StagedBankAccount, StagedDocument, saveBankAccountForLoan, submitLoanApplication } from '@/lib/supabase';", 'SubmitApplication import');
submit = replaceOnce(submit, "  stagedDocs: StagedDocument[];\n  onBack: () => void;", "  stagedDocs: StagedDocument[];\n  bankAccount: StagedBankAccount;\n  onBankAccountSaved: (accountId: string) => void;\n  onBack: () => void;", 'SubmitApplication props');
submit = replaceOnce(submit, "  stagedDocs,\n  onBack,", "  stagedDocs,\n  bankAccount,\n  onBankAccountSaved,\n  onBack,", 'SubmitApplication destructuring');
submit = replaceOnce(submit, "  const [submitted, setSubmitted] = useState(false);", "  const [submitted, setSubmitted] = useState(false);\n  const [bankAccountSaved, setBankAccountSaved] = useState(false);", 'SubmitApplication saved state');
submit = replaceOnce(submit, "    try {\n      const result = await submitLoanApplication({", "    try {\n      if (!bankAccountSaved) {\n        setProgress('Saving bank details and proof…');\n        const savedAccount = await saveBankAccountForLoan(bankAccount);\n        onBankAccountSaved(savedAccount.accountId);\n        setBankAccountSaved(true);\n      }\n\n      const result = await submitLoanApplication({", 'SubmitApplication final submit sequence');
submit = replaceOnce(submit, "      {/* Consent summary */}", `      {/* Bank account summary */}
      <View style={styles.detailsCard}>
        <Text style={styles.detailsTitle}>Bank Account for Disbursement</Text>
        {bankAccount.mode === 'existing' ? (
          <View style={styles.consentRow}>
            <Ionicons name="shield-checkmark" size={15} color="#16a34a" />
            <Text style={styles.consentLabel}>Saved bank account selected</Text>
          </View>
        ) : (
          <>
            {[
              { label: 'Bank', value: bankAccount.bankName },
              { label: 'Account holder', value: bankAccount.accountHolderName },
              { label: 'Account number', value: '••••' + bankAccount.accountNumber.slice(-4) },
              { label: 'Account type', value: bankAccount.accountType },
              { label: 'Branch code', value: bankAccount.branchCode },
              { label: 'Proof document', value: bankAccount.proof.name },
            ].map(row => (
              <View key={row.label} style={styles.detailRow}>
                <Text style={styles.detailLabel}>{row.label}</Text>
                <Text style={styles.detailValue}>{row.value}</Text>
              </View>
            ))}
            <Text style={{ color: '#b45309', fontSize: 11 }}>
              Bank details and proof will be saved for administrator verification when you submit this application.
            </Text>
          </>
        )}
      </View>

      {/* Consent summary */}`, 'SubmitApplication bank summary');
write('components/loans/SubmitApplication.tsx', submit);

const bankScreen = String.raw`import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { BankAccountType, StagedBankAccount, UserBankAccountStatus, fetchUserBankAccountStatus } from '../../lib/supabase';
import SubScreenShell from './shared/SubScreenShell';

interface Props { onBack: () => void; onNext: (account: StagedBankAccount) => void; initial?: StagedBankAccount | null; }
const TYPES: { label: string; value: BankAccountType }[] = [
  { label: 'Cheque', value: 'cheque' }, { label: 'Current', value: 'current' }, { label: 'Savings', value: 'savings' },
];
const STATUS: Record<string, { label: string; bg: string; color: string }> = {
  pending: { label: 'Pending review', bg: '#fffbeb', color: '#b45309' },
  verified: { label: 'Verified', bg: '#f0fdf4', color: '#15803d' },
  rejected: { label: 'Rejected', bg: '#fef2f2', color: '#b91c1c' },
};

export default function BankAccountScreen({ onBack, onNext, initial }: Props) {
  const [current, setCurrent] = useState<UserBankAccountStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [useExisting, setUseExisting] = useState(false);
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
      if (initial?.mode === 'new') {
        setBank(initial.bankName); setHolder(initial.accountHolderName); setNumber(initial.accountNumber);
        setType(initial.accountType); setBranch(initial.branchCode); setProof(initial.proof); setUseExisting(false);
      } else if (initial?.mode === 'existing') {
        setUseExisting(true);
      } else if (row) {
        setBank(row.bank_name ?? ''); setHolder(row.account_holder_name ?? '');
        setType(row.account_type ?? 'cheque'); setBranch(row.branch_code ?? '');
        setUseExisting(!!row.id && ['pending', 'verified'].includes(row.verification_status ?? ''));
      }
    } catch (e: any) { Alert.alert('Could not load bank details', e?.message ?? 'Try again.'); }
    finally { setLoading(false); }
  }, [initial]);
  useEffect(() => { void load(); }, [load]);

  const chooseProof = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/jpeg', 'image/png'], copyToCacheDirectory: true });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      if (asset.size && asset.size > 5 * 1024 * 1024) return Alert.alert('File too large', 'Maximum file size is 5 MB.');
      const mimeType = asset.mimeType ?? '';
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(mimeType)) return Alert.alert('Unsupported file', 'Choose a PDF, JPG or PNG.');
      setProof({ uri: asset.uri, name: asset.name, mimeType });
    } catch (e: any) { Alert.alert('Could not select document', e?.message ?? 'Try again.'); }
  };

  const continueToConsent = () => {
    if (useExisting) {
      if (!current?.id || !['pending', 'verified'].includes(current.verification_status ?? '')) {
        return Alert.alert('Account unavailable', 'Please enter bank details and proof for verification.');
      }
      onNext({ mode: 'existing', accountId: current.id });
      return;
    }
    if (!bank.trim() || !holder.trim() || !number.trim() || !branch.trim()) return Alert.alert('Details required', 'Complete all bank account fields.');
    if (!/^\d{6,20}$/.test(number.trim())) return Alert.alert('Invalid account number', 'Enter 6 to 20 digits.');
    if (!/^\d{4,10}$/.test(branch.trim())) return Alert.alert('Invalid branch code', 'Enter a numeric branch code.');
    if (!proof) return Alert.alert('Proof required', 'Upload proof of bank account.');
    onNext({ mode: 'new', bankName: bank.trim(), accountHolderName: holder.trim(), accountNumber: number.trim(), accountType: type, branchCode: branch.trim(), proof });
  };

  const badge = current?.verification_status ? STATUS[current.verification_status] : null;
  return (
    <SubScreenShell title="Bank Account Details" onBack={onBack}>
      {loading ? <View style={s.loading}><ActivityIndicator size="large" /><Text style={s.muted}>Loading...</Text></View> : <>
        {current && <View style={s.card}>
          <View style={s.row}><Ionicons name="card-outline" size={22} color="#15803d" /><View style={{ flex: 1 }}><Text style={s.heading}>Saved bank details</Text><Text style={s.muted}>{current.bank_name}</Text></View>
            {badge && <Text style={{ color: badge.color, backgroundColor: badge.bg, padding: 7, borderRadius: 12, fontSize: 11, fontWeight: '700' }}>{badge.label}</Text>}
          </View>
          <Info label="Account holder" value={current.account_holder_name} /><Info label="Account number" value={current.masked_account_number ?? 'Hidden'} /><Info label="Account type" value={current.account_type} />
          {!!current.rejection_reason && <View style={s.rejectInfo}><Text style={{ fontWeight: '800', color: '#991b1b' }}>Administrator feedback</Text><Text style={{ color: '#7f1d1d' }}>{current.rejection_reason}</Text></View>}
          {current.verification_status === 'pending' && <Text style={{ color: '#b45309' }}>Awaiting administrator review.</Text>}
          {current.verification_status === 'verified' && <Text style={{ color: '#15803d' }}>This account is verified and can be used for this application.</Text>}
        </View>}
        {current?.id && ['pending', 'verified'].includes(current.verification_status ?? '') && <TouchableOpacity style={[s.choice, useExisting && s.choiceSelected]} onPress={() => setUseExisting(true)}>
          <Ionicons name={useExisting ? 'radio-button-on' : 'radio-button-off'} size={19} color={useExisting ? '#15803d' : '#64748b'} />
          <View style={{ flex: 1 }}><Text style={s.choiceTitle}>Use saved bank account</Text><Text style={s.muted}>{current.verification_status === 'verified' ? 'Verified account — no new proof is required.' : 'Already submitted — verification is still pending.'}</Text></View>
          <Ionicons name="shield-checkmark" size={20} color="#15803d" />
        </TouchableOpacity>}
        <TouchableOpacity style={[s.choice, !useExisting && s.choiceSelected]} onPress={() => setUseExisting(false)}>
          <Ionicons name={!useExisting ? 'radio-button-on' : 'radio-button-off'} size={19} color={!useExisting ? '#15803d' : '#64748b'} />
          <View style={{ flex: 1 }}><Text style={s.choiceTitle}>{current ? 'Submit different or updated details' : 'Add bank account details'}</Text><Text style={s.muted}>Your details and proof are staged until you submit the loan application.</Text></View>
        </TouchableOpacity>
        {!useExisting && <View style={s.card}>
          <Text style={s.heading}>{current ? 'New bank details' : 'Bank details'}</Text>
          <Field label="Bank name" value={bank} change={setBank} placeholder="e.g. FNB, Standard Bank, Capitec" />
          <Field label="Account holder name" value={holder} change={setHolder} placeholder="Name registered with bank" />
          <Field label="Account number" value={number} change={setNumber} placeholder="Account number" keyboardType="number-pad" secureTextEntry />
          <Text style={s.label}>Account type</Text><View style={s.row}>{TYPES.map(item => <TouchableOpacity key={item.value} onPress={() => setType(item.value)} style={[s.type, type === item.value && s.typeSelected]}><Text style={{ color: type === item.value ? '#15803d' : '#64748b', fontWeight: '700', fontSize: 12 }}>{item.label}</Text></TouchableOpacity>)}</View>
          <Field label="Branch code" value={branch} change={setBranch} placeholder="Branch code" keyboardType="number-pad" />
          <Text style={s.label}>Proof of bank account</Text><TouchableOpacity style={s.upload} onPress={chooseProof}><Ionicons name="cloud-upload-outline" size={22} color="#15803d" /><View style={{ flex: 1 }}><Text style={{ color: '#166534', fontWeight: '700' }}>{proof?.name ?? 'Choose proof document'}</Text><Text style={s.muted}>PDF, JPG or PNG · Maximum 5 MB</Text></View></TouchableOpacity>
        </View>}
        <View style={s.note}><Ionicons name="information-circle-outline" size={19} color="#2563eb" /><Text style={s.infoText}>Bank details must be in your own name. New or changed details will be saved and sent for administrator verification when the loan application is submitted. Funds cannot be disbursed to an unverified account.</Text></View>
        <TouchableOpacity style={s.submit} onPress={continueToConsent}><Text style={{ color: '#fff', fontWeight: '800' }}>Continue to Consent</Text></TouchableOpacity>
      </>}
    </SubScreenShell>
  );
}
function Field(p: { label: string; value: string; change: (v: string) => void; placeholder: string; keyboardType?: 'default' | 'number-pad'; secureTextEntry?: boolean }) {
  return <><Text style={s.label}>{p.label}</Text><TextInput value={p.value} onChangeText={p.change} placeholder={p.placeholder} placeholderTextColor="#94a3b8" keyboardType={p.keyboardType} secureTextEntry={p.secureTextEntry} style={s.input} /></>;
}
function Info(p: { label: string; value?: string | null }) { return <View style={s.infoRow}><Text style={s.muted}>{p.label}</Text><Text style={s.value}>{p.value ?? '—'}</Text></View>; }
const s = StyleSheet.create({
  loading: { padding: 40, alignItems: 'center', gap: 10 }, muted: { color: '#64748b', fontSize: 12 },
  card: { backgroundColor: '#fff', borderRadius: 15, padding: 16, gap: 12, borderWidth: 1, borderColor: '#e2e8f0' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 }, heading: { color: '#0f172a', fontSize: 15, fontWeight: '800' },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, borderTopWidth: 1, borderTopColor: '#f1f5f9', paddingTop: 9 }, value: { color: '#1e293b', fontWeight: '700', fontSize: 12 },
  rejectInfo: { backgroundColor: '#fef2f2', padding: 12, borderRadius: 10, gap: 5 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 12, padding: 13, borderWidth: 1, borderColor: '#e2e8f0' }, choiceSelected: { borderColor: '#16a34a', backgroundColor: '#f0fdf4' },
  choiceTitle: { color: '#0f172a', fontSize: 13, fontWeight: '800' }, note: { flexDirection: 'row', gap: 9, backgroundColor: '#eff6ff', padding: 13, borderRadius: 12 }, infoText: { flex: 1, color: '#1e40af', fontSize: 12, lineHeight: 18 },
  label: { color: '#475569', fontWeight: '700', fontSize: 12, marginTop: 4 }, input: { minHeight: 45, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, paddingHorizontal: 12, color: '#0f172a' },
  type: { flex: 1, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 9, padding: 12, alignItems: 'center' }, typeSelected: { borderColor: '#16a34a', backgroundColor: '#f0fdf4' },
  upload: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 13, borderWidth: 1, borderStyle: 'dashed', borderColor: '#86efac', borderRadius: 11, backgroundColor: '#f0fdf4' },
  submit: { minHeight: 48, backgroundColor: '#16a34a', borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
});
`;
write('components/settings/BankAccountScreen.tsx', bankScreen);

let supabase = read('lib/supabase.ts');
supabase = replaceOnce(supabase,
  "export type BankVerificationStatus = 'pending' | 'verified' | 'rejected';",
  `export type BankVerificationStatus = 'pending' | 'verified' | 'rejected';

export type StagedBankAccount =
  | { mode: 'existing'; accountId: string }
  | { mode: 'new'; bankName: string; accountHolderName: string; accountNumber: string; accountType: BankAccountType; branchCode: string; proof: { uri: string; name: string; mimeType: string } };`,
  'StagedBankAccount type');
const oldProofRead = `  const response = await fetch(file.uri);
  if (!response.ok) {
    throw new Error('Could not read the selected proof document.');
  }

  const blob = await response.blob();

  if (!blob.size || blob.size > 5 * 1024 * 1024) {
    throw new Error('The proof document must be no larger than 5 MB.');
  }

  const mimeType = file.mimeType || blob.type;`;
const newProofRead = `  let blob: Blob;
  if (Platform.OS === 'web') {
    const response = await fetch(file.uri);
    if (!response.ok) throw new Error('Could not read the selected proof document.');
    blob = await response.blob();
  } else {
    const FileSystem = await import('expo-file-system/legacy');
    const base64 = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.Base64 });
    const mime = file.mimeType || 'application/octet-stream';
    blob = new Blob([Buffer.from(base64, 'base64')], { type: mime });
  }
  if (!blob.size || blob.size > 5 * 1024 * 1024) throw new Error('The proof document must be no larger than 5 MB.');
  const mimeType = file.mimeType || blob.type;`;
supabase = replaceOnce(supabase, oldProofRead, newProofRead, 'native bank proof file reading');
supabase = replaceOnce(supabase, '/** Load the admin-only bank account verification queue. */', `/** Save or validate the applicant's bank account during final loan submission. */
export async function saveBankAccountForLoan(bankAccount: StagedBankAccount): Promise<{ accountId: string }> {
  if (bankAccount.mode === 'new') {
    const uploaded = await uploadBankAccountProof(bankAccount.proof);
    await submitUserBankAccount({
      bankName: bankAccount.bankName,
      accountHolderName: bankAccount.accountHolderName,
      accountNumber: bankAccount.accountNumber,
      accountType: bankAccount.accountType,
      branchCode: bankAccount.branchCode,
      proofStoragePath: uploaded.path,
    });
  }
  const current = await fetchUserBankAccountStatus();
  if (!current?.id) throw new Error('Bank account details were not saved. Please try again.');
  if (bankAccount.mode === 'existing' && current.id !== bankAccount.accountId) {
    throw new Error('Your saved bank account has changed. Please review your bank details again.');
  }
  if (!['pending', 'verified'].includes(current.verification_status ?? '')) {
    throw new Error('Your bank account is not eligible for use. Please submit updated bank details and proof.');
  }
  return { accountId: current.id };
}

/** Load the admin-only bank account verification queue. */`, 'saveBankAccountForLoan helper');
write('lib/supabase.ts', supabase);

let settings = read('components/settings/SettingsScreen.tsx');
settings = settings.split('\n').filter(line =>
  !line.includes('import BankAccountScreen') &&
  !line.includes("'bank-account'") &&
  !line.includes('label="Bank Account Details"') &&
  !line.includes('label="Bank Account"')
).join('\n');
if (settings.includes('BankAccountScreen') || settings.includes('bank-account')) throw new Error('Settings cleanup incomplete');
write('components/settings/SettingsScreen.tsx', settings);
for (const [path, content] of Object.entries(pendingWrites)) { fs.writeFileSync(path, content, 'utf8'); console.log(`Updated ${path}`); }
console.log('\nPatch applied. Review with git diff before committing.');
