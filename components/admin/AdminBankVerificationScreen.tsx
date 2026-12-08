import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import {
  AdminBankAccountDetail, AdminBankAccountQueueItem, fetchAdminBankAccountDetail,
  fetchAdminBankAccountQueue, getAdminBankAccountProof, reviewUserBankAccount,
} from '../../lib/supabase';

export default function AdminBankVerificationScreen() {
  const [queue, setQueue] = useState<AdminBankAccountQueueItem[]>([]);
  const [selected, setSelected] = useState<AdminBankAccountDetail | null>(null);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try { setLoading(true); setError(''); setQueue(await fetchAdminBankAccountQueue()); }
    catch (e: any) { setError(e?.message ?? 'Could not load review queue.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const open = async (item: AdminBankAccountQueueItem) => {
    try { setDetailLoading(true); setSelected(await fetchAdminBankAccountDetail(item.id)); setReason(''); }
    catch (e: any) { Alert.alert('Could not open account', e?.message ?? 'Try again.'); }
    finally { setDetailLoading(false); }
  };
  const proof = async () => {
    if (!selected) return;
    try { await Linking.openURL(await getAdminBankAccountProof(selected.id)); }
    catch (e: any) { Alert.alert('Could not open proof', e?.message ?? 'Try again.'); }
  };
  const decide = (action: 'approve' | 'reject') => {
    if (!selected || saving) return;
    if (action === 'reject' && !reason.trim()) return Alert.alert('Reason required', 'Enter a rejection reason.');
    Alert.alert(action === 'approve' ? 'Approve account?' : 'Reject account?',
      action === 'approve' ? 'This will mark the account as verified.' : 'The employee can see the reason and resubmit.',
      [{ text: 'Cancel', style: 'cancel' }, { text: action === 'reject' ? 'Reject' : 'Approve',
        style: action === 'reject' ? 'destructive' : 'default', onPress: () => { void saveDecision(action); } }]);
  };
  const saveDecision = async (action: 'approve' | 'reject') => {
    if (!selected || saving) return;
    try {
      setSaving(true);
      await reviewUserBankAccount({ accountId: selected.id, action, rejectionReason: action === 'reject' ? reason.trim() : undefined });
      Alert.alert('Decision saved', action === 'approve' ? 'Account verified.' : 'Account rejected.');
      setSelected(null); setReason(''); await load();
    } catch (e: any) { Alert.alert('Could not save decision', e?.message ?? 'Try again.'); }
    finally { setSaving(false); }
  };
  const name = (x: { first_name?: string | null; last_name?: string | null; email?: string | null }) =>
    [x.first_name, x.last_name].filter(Boolean).join(' ') || x.email || 'Employee';
  const date = (v?: string | null) => v && !Number.isNaN(new Date(v).getTime())
    ? new Date(v).toLocaleString('en-ZA') : '—';

  return <View style={s.root}>
    <View style={s.header}>
      <Ionicons name="shield-checkmark-outline" size={23} color="#2563eb" />
      <View style={{ flex: 1 }}><Text style={s.title}>Bank Account Verification</Text><Text style={s.muted}>Review employee bank details and proof</Text></View>
      <TouchableOpacity onPress={() => void load()}><Ionicons name="refresh-outline" size={21} color="#2563eb" /></TouchableOpacity>
    </View>
    {selected ? <ScrollView contentContainerStyle={s.content}>
      <TouchableOpacity style={s.back} onPress={() => setSelected(null)}><Text style={s.link}>‹ Back to queue</Text></TouchableOpacity>
      <View style={s.card}><Text style={s.section}>Employee</Text><Text style={s.person}>{name(selected)}</Text><Text style={s.muted}>{selected.email ?? 'No email'}</Text><Text style={s.muted}>Submitted {date(selected.submitted_at)}</Text></View>
      <View style={s.card}>
        <Text style={s.section}>Bank account details</Text>
        <Row label="Bank" value={selected.bank_name} /><Row label="Account holder" value={selected.account_holder_name} />
        <Row label="Account number" value={selected.account_number} /><Row label="Account type" value={selected.account_type} /><Row label="Branch code" value={selected.branch_code} />
        <TouchableOpacity style={s.proof} onPress={proof}><Ionicons name="document-text-outline" size={18} color="#2563eb" /><Text style={s.link}>Open proof of bank account</Text></TouchableOpacity>
        <Text style={s.muted}>Secure link expires after 2 minutes.</Text>
      </View>
      <View style={s.card}>
        <Text style={s.section}>Verification decision</Text><Text style={s.muted}>Check the account holder and details against the uploaded proof.</Text>
        <Text style={s.label}>Rejection reason</Text>
        <TextInput value={reason} onChangeText={setReason} multiline textAlignVertical="top" placeholder="Required only when rejecting" style={s.textarea} />
        <View style={s.actions}>
          <TouchableOpacity style={[s.action, { backgroundColor: '#dc2626' }]} onPress={() => decide('reject')} disabled={saving}><Text style={s.actionText}>Reject</Text></TouchableOpacity>
          <TouchableOpacity style={[s.action, { backgroundColor: '#16a34a' }]} onPress={() => decide('approve')} disabled={saving}>{saving ? <ActivityIndicator color="#fff" /> : <Text style={s.actionText}>Approve</Text>}</TouchableOpacity>
        </View>
      </View>
    </ScrollView> : detailLoading ? <View style={s.state}><ActivityIndicator /><Text style={s.muted}>Loading details...</Text></View> :
    <ScrollView contentContainerStyle={s.content}>
      {!!error && <View style={s.error}><Text style={{ color: '#b91c1c' }}>{error}</Text><TouchableOpacity onPress={() => void load()}><Text style={s.link}>Retry</Text></TouchableOpacity></View>}
      <View style={s.summary}><Text style={s.count}>{queue.length}</Text><Text style={s.person}>Pending verifications</Text></View>
      {loading ? <View style={s.state}><ActivityIndicator /><Text style={s.muted}>Loading queue...</Text></View> :
        queue.length === 0 ? <View style={s.state}><Ionicons name="checkmark-done-circle-outline" size={40} color="#16a34a" /><Text style={s.person}>All caught up</Text><Text style={s.muted}>No pending bank submissions.</Text></View> :
        queue.map(item => <TouchableOpacity key={item.id} style={s.queue} onPress={() => void open(item)}>
          <View style={{ flex: 1 }}><Text style={s.person}>{name(item)}</Text><Text style={s.muted}>{item.email ?? 'No email'}</Text><Text style={s.bank}>{item.bank_name}</Text><Text style={s.muted}>Account: {item.masked_account_number}</Text><Text style={s.muted}>Submitted {date(item.submitted_at)}</Text></View>
          <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
        </TouchableOpacity>)}
    </ScrollView>}
  </View>;
}
function Row(p: { label: string; value?: string | null }) {
  return <View style={s.row}><Text style={s.muted}>{p.label}</Text><Text selectable style={s.value}>{p.value ?? '—'}</Text></View>;
}
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f0f4f8' }, header: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16 },
  title: { color: '#0f172a', fontWeight: '800', fontSize: 15 }, muted: { color: '#64748b', fontSize: 12, lineHeight: 18 },
  content: { padding: 15, paddingBottom: 40, gap: 12 }, card: { backgroundColor: '#fff', borderRadius: 14, padding: 15, gap: 10, borderWidth: 1, borderColor: '#e2e8f0' },
  section: { color: '#0f172a', fontWeight: '800', fontSize: 14 }, person: { color: '#0f172a', fontWeight: '800', fontSize: 13 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, borderBottomWidth: 1, borderBottomColor: '#f1f5f9', paddingVertical: 8 },
  value: { color: '#1e293b', fontWeight: '700', fontSize: 12, textAlign: 'right', flexShrink: 1 },
  proof: { minHeight: 43, borderRadius: 9, backgroundColor: '#eff6ff', flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8 },
  link: { color: '#2563eb', fontWeight: '800', fontSize: 12 }, label: { color: '#475569', fontWeight: '700', fontSize: 12 },
  textarea: { minHeight: 80, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 9, padding: 10, color: '#0f172a' },
  actions: { flexDirection: 'row', gap: 9 }, action: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  actionText: { color: '#fff', fontWeight: '800' }, back: { paddingVertical: 5 }, summary: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 15, backgroundColor: '#fff', borderRadius: 13 },
  count: { color: '#2563eb', fontWeight: '900', fontSize: 26 }, queue: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 13, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e2e8f0' },
  bank: { color: '#334155', fontWeight: '700', fontSize: 12, marginTop: 4 }, state: { alignItems: 'center', padding: 35, gap: 10 },
  error: { padding: 12, backgroundColor: '#fef2f2', borderRadius: 10, gap: 8 },
});
