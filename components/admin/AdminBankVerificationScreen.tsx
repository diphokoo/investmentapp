import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import {
  AdminBankAccountDetail,
  AdminBankAccountQueueItem,
  fetchAdminBankAccountDetail,
  fetchAdminBankAccountQueue,
  getAdminBankAccountProof,
  reviewUserBankAccount,
} from '../../lib/supabase';

export default function AdminBankVerificationScreen() {
  const [queue,    setQueue]    = useState<AdminBankAccountQueueItem[]>([]);
  const [loading,  setLoading]  = useState(true);
  const [error,    setError]    = useState('');
  const [selected, setSelected] = useState<AdminBankAccountDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [action,   setAction]   = useState<'approve' | 'reject' | null>(null);
  const [reason,   setReason]   = useState('');
  const [saving,   setSaving]   = useState(false);
  const [saveError, setSaveError] = useState('');

  const [proofLoading, setProofLoading] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const rows = await fetchAdminBankAccountQueue();
      setQueue(rows);
    } catch (err: any) {
      setError(err?.message ?? 'Could not load bank verification queue.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const openDetail = async (item: AdminBankAccountQueueItem) => {
    try {
      setDetailLoading(true);
      const detail = await fetchAdminBankAccountDetail(item.id);
      setSelected(detail);
      setAction(null);
      setReason('');
      setSaveError('');
    } catch (err: any) {
      setError(err?.message ?? 'Could not load bank account details.');
    } finally {
      setDetailLoading(false);
    }
  };

  const viewProof = async () => {
    if (!selected) return;
    try {
      setProofLoading(true);
      const url = await getAdminBankAccountProof(selected.id);
      await Linking.openURL(url);
    } catch (err: any) {
      setSaveError(err?.message ?? 'Could not open proof document.');
    } finally {
      setProofLoading(false);
    }
  };

  const submitDecision = async () => {
    if (!selected || !action) return;
    if (action === 'reject' && !reason.trim()) {
      setSaveError('A rejection reason is required.');
      return;
    }
    try {
      setSaving(true);
      setSaveError('');
      await reviewUserBankAccount({
        accountId: selected.id,
        action,
        rejectionReason: action === 'reject' ? reason.trim() : undefined,
      });
      setSelected(null);
      await load();
    } catch (err: any) {
      setSaveError(err?.message ?? 'Could not save decision.');
    } finally {
      setSaving(false);
    }
  };

  const formatDate = (v: string | null) => {
    if (!v) return '—';
    return new Date(v).toLocaleDateString('en-ZA', { day: '2-digit', month: 'short', year: 'numeric' });
  };

  const statusColor = (s: string) => {
    if (s === 'verified') return { bg: '#f0fdf4', text: '#15803d' };
    if (s === 'rejected') return { bg: '#fef2f2', text: '#b91c1c' };
    return { bg: '#fffbeb', text: '#b45309' };
  };

  return (
    <View style={s.root}>
      <View style={s.headingRow}>
        <View>
          <Text style={s.heading}>Bank Verification</Text>
          <Text style={s.sub}>{queue.length} pending {queue.length === 1 ? 'account' : 'accounts'}</Text>
        </View>
        <TouchableOpacity style={s.refreshBtn} onPress={load} disabled={loading}>
          {loading ? <ActivityIndicator size="small" color="#2563eb" /> : <Ionicons name="refresh-outline" size={18} color="#2563eb" />}
          <Text style={s.refreshText}>Refresh</Text>
        </TouchableOpacity>
      </View>

      {!!error && (
        <View style={s.errorCard}>
          <Ionicons name="alert-circle-outline" size={18} color="#dc2626" />
          <Text style={s.errorText}>{error}</Text>
          <TouchableOpacity onPress={load}><Text style={s.retryText}>Retry</Text></TouchableOpacity>
        </View>
      )}

      {detailLoading && (
        <View style={s.centerRow}>
          <ActivityIndicator color="#2563eb" />
          <Text style={s.mutedText}>Loading details…</Text>
        </View>
      )}

      {!loading && !error && queue.length === 0 && (
        <View style={s.empty}>
          <Ionicons name="checkmark-circle-outline" size={40} color="#86efac" />
          <Text style={s.emptyTitle}>All clear</Text>
          <Text style={s.emptyText}>No bank accounts are awaiting verification.</Text>
        </View>
      )}

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.list}>
        {queue.map(item => {
          const colors = statusColor(item.verification_status);
          const name = [item.first_name, item.last_name].filter(Boolean).join(' ') || item.email || 'Customer';
          return (
            <TouchableOpacity key={item.id} style={s.queueCard} onPress={() => void openDetail(item)} activeOpacity={0.85}>
              <View style={s.queueTop}>
                <View style={{ flex: 1 }}>
                  <Text style={s.queueName}>{name}</Text>
                  <Text style={s.queueEmail}>{item.email}</Text>
                </View>
                <View style={[s.badge, { backgroundColor: colors.bg }]}>
                  <Text style={[s.badgeText, { color: colors.text }]}>{item.verification_status}</Text>
                </View>
              </View>
              <View style={s.queueBottom}>
                <Text style={s.queueBank}>{item.bank_name} · {item.masked_account_number}</Text>
                <Text style={s.queueDate}>{formatDate(item.submitted_at)}</Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Detail modal */}
      <Modal visible={!!selected} transparent animationType="slide" onRequestClose={() => setSelected(null)}>
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>Bank Account Review</Text>
              <TouchableOpacity onPress={() => setSelected(null)}>
                <Ionicons name="close" size={22} color="#64748b" />
              </TouchableOpacity>
            </View>

            {selected && (
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.modalBody}>
                {/* Customer info */}
                <Text style={s.sectionLabel}>CUSTOMER</Text>
                {[
                  { label: 'Name',  value: [selected.first_name, selected.last_name].filter(Boolean).join(' ') || '—' },
                  { label: 'Email', value: selected.email ?? '—' },
                ].map(r => <DetailRow key={r.label} label={r.label} value={r.value} />)}

                {/* Bank details */}
                <Text style={[s.sectionLabel, { marginTop: 14 }]}>BANK DETAILS</Text>
                {[
                  { label: 'Bank name',       value: selected.bank_name },
                  { label: 'Account holder',  value: selected.account_holder_name },
                  { label: 'Account number',  value: selected.account_number },
                  { label: 'Account type',    value: selected.account_type },
                  { label: 'Branch code',     value: selected.branch_code },
                  { label: 'Status',          value: selected.verification_status },
                  { label: 'Submitted',       value: formatDate(selected.submitted_at) },
                ].map(r => <DetailRow key={r.label} label={r.label} value={r.value} />)}

                {/* Proof */}
                <TouchableOpacity style={s.proofBtn} onPress={viewProof} disabled={proofLoading}>
                  {proofLoading
                    ? <ActivityIndicator size="small" color="#2563eb" />
                    : <Ionicons name="document-text-outline" size={18} color="#2563eb" />}
                  <Text style={s.proofText}>View proof document</Text>
                </TouchableOpacity>

                {/* Decision */}
                <Text style={[s.sectionLabel, { marginTop: 14 }]}>DECISION</Text>
                <View style={s.decisionRow}>
                  <TouchableOpacity
                    style={[s.decisionBtn, s.approveBtn, action === 'approve' && s.decisionBtnActive]}
                    onPress={() => { setAction('approve'); setSaveError(''); }}
                  >
                    <Ionicons name="checkmark-circle-outline" size={16} color={action === 'approve' ? '#fff' : '#15803d'} />
                    <Text style={[s.decisionText, action === 'approve' && { color: '#fff' }]}>Approve</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[s.decisionBtn, s.rejectBtn, action === 'reject' && s.decisionBtnRejectActive]}
                    onPress={() => { setAction('reject'); setSaveError(''); }}
                  >
                    <Ionicons name="close-circle-outline" size={16} color={action === 'reject' ? '#fff' : '#b91c1c'} />
                    <Text style={[s.decisionText, { color: action === 'reject' ? '#fff' : '#b91c1c' }]}>Reject</Text>
                  </TouchableOpacity>
                </View>

                {action === 'reject' && (
                  <>
                    <Text style={s.inputLabel}>Rejection reason (required)</Text>
                    <TextInput
                      value={reason}
                      onChangeText={setReason}
                      placeholder="Explain why the bank details are rejected"
                      placeholderTextColor="#94a3b8"
                      multiline
                      style={s.reasonInput}
                    />
                  </>
                )}

                {!!saveError && (
                  <View style={s.errorCard}>
                    <Ionicons name="alert-circle-outline" size={16} color="#dc2626" />
                    <Text style={s.errorText}>{saveError}</Text>
                  </View>
                )}

                {action && (
                  <TouchableOpacity
                    style={[s.submitBtn, saving && { opacity: 0.6 }]}
                    onPress={submitDecision}
                    disabled={saving}
                  >
                    {saving
                      ? <ActivityIndicator color="#fff" />
                      : <Text style={s.submitText}>Confirm {action === 'approve' ? 'Approval' : 'Rejection'}</Text>}
                  </TouchableOpacity>
                )}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.detailRow}>
      <Text style={s.detailLabel}>{label}</Text>
      <Text style={s.detailValue}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  root:        { flex: 1 },
  headingRow:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  heading:     { fontSize: 18, fontWeight: '800', color: '#0f172a' },
  sub:         { fontSize: 12, color: '#64748b', marginTop: 2 },
  refreshBtn:  { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 9, backgroundColor: '#eff6ff' },
  refreshText: { color: '#2563eb', fontSize: 12, fontWeight: '700' },
  errorCard:   { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fef2f2', borderRadius: 10, padding: 12, marginBottom: 10 },
  errorText:   { flex: 1, color: '#dc2626', fontSize: 12 },
  retryText:   { color: '#2563eb', fontSize: 12, fontWeight: '700' },
  centerRow:   { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 20 },
  mutedText:   { color: '#64748b', fontSize: 13 },
  empty:       { alignItems: 'center', gap: 10, paddingVertical: 40 },
  emptyTitle:  { fontSize: 16, fontWeight: '700', color: '#475569' },
  emptyText:   { fontSize: 13, color: '#94a3b8', textAlign: 'center' },
  list:        { gap: 10, paddingBottom: 20 },
  queueCard:   { backgroundColor: '#fff', borderRadius: 14, padding: 14, gap: 10, borderWidth: 1, borderColor: '#e2e8f0' },
  queueTop:    { flexDirection: 'row', alignItems: 'center', gap: 10 },
  queueName:   { fontSize: 14, fontWeight: '700', color: '#1e293b' },
  queueEmail:  { fontSize: 11, color: '#64748b' },
  badge:       { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeText:   { fontSize: 10, fontWeight: '700', textTransform: 'capitalize' },
  queueBottom: { flexDirection: 'row', justifyContent: 'space-between' },
  queueBank:   { fontSize: 12, color: '#475569' },
  queueDate:   { fontSize: 11, color: '#94a3b8' },
  // Modal
  modalOverlay:{ flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  modalCard:   { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '90%' },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  modalTitle:  { fontSize: 17, fontWeight: '800', color: '#0f172a' },
  modalBody:   { padding: 20, gap: 8, paddingBottom: 40 },
  sectionLabel:{ fontSize: 11, fontWeight: '700', color: '#94a3b8', letterSpacing: 1, textTransform: 'uppercase' },
  detailRow:   { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#f8fafc' },
  detailLabel: { fontSize: 13, color: '#64748b' },
  detailValue: { fontSize: 13, fontWeight: '600', color: '#1e293b', textTransform: 'capitalize' },
  proofBtn:    { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#eff6ff', borderRadius: 10, padding: 12, marginTop: 6 },
  proofText:   { color: '#2563eb', fontSize: 13, fontWeight: '700' },
  decisionRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  decisionBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, borderRadius: 10, borderWidth: 1.5 },
  approveBtn:  { borderColor: '#15803d', backgroundColor: '#f0fdf4' },
  rejectBtn:   { borderColor: '#b91c1c', backgroundColor: '#fef2f2' },
  decisionBtnActive:      { backgroundColor: '#15803d', borderColor: '#15803d' },
  decisionBtnRejectActive:{ backgroundColor: '#b91c1c', borderColor: '#b91c1c' },
  decisionText:{ fontSize: 13, fontWeight: '700', color: '#15803d' },
  inputLabel:  { fontSize: 12, fontWeight: '700', color: '#475569', marginTop: 8 },
  reasonInput: { minHeight: 80, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, color: '#1e293b', textAlignVertical: 'top', fontSize: 13 },
  submitBtn:   { minHeight: 48, backgroundColor: '#2563eb', borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  submitText:  { color: '#fff', fontWeight: '800', fontSize: 14 },
});
