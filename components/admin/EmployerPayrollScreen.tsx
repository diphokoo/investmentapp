import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import {
  AdminPayrollBatch,
  getAdminEmployerPayrollBatches,
  getEmployerPayrollProofUrl,
  reconcileEmployerPayrollBatch,
  rejectEmployerPayrollBatch,
} from '../../lib/employer-payroll';

const rand = (cents: number | null | undefined) => (Number(cents || 0) / 100).toLocaleString('en-ZA', { style: 'currency', currency: 'ZAR' });
const dateToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export default function EmployerPayrollScreen() {
  const [batches, setBatches] = useState<AdminPayrollBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [dates, setDates] = useState<Record<string, string>>({});
  const [references, setReferences] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const result = await getAdminEmployerPayrollBatches();
      setBatches(result);
    } catch (error: any) {
      Alert.alert('Could not load payroll queue', error?.message ?? 'Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const reconcile = async (batch: AdminPayrollBatch) => {
    const amountCents = Math.round(Number((amounts[batch.id] ?? '').replace(',', '.')) * 100);
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) return Alert.alert('Check amount', 'Enter the amount actually received in rand.');
    const receivedOn = dates[batch.id] || dateToday();
    if (!(references[batch.id] ?? '').trim()) return Alert.alert('Bank reference required', 'Enter the bank reference shown on the received payment.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn)) return Alert.alert('Check date', 'Use YYYY-MM-DD.');
    setBusyId(batch.id);
    try {
      const result: any = await reconcileEmployerPayrollBatch({
        batchId: batch.id,
        amountReceived: amountCents,
        receivedOn,
        bankReference: references[batch.id],
        notes: notes[batch.id],
      });
      Alert.alert('Reconciled', `Allocated ${rand(result.allocated_amount)}. Unapplied employer credit: ${rand(result.unapplied_credit)}.`);
      await load();
    } catch (error: any) {
      Alert.alert('Reconciliation failed', error?.message ?? 'Please try again.');
    } finally { setBusyId(null); }
  };

  const reject = async (batch: AdminPayrollBatch) => {
    const reason = reasons[batch.id] ?? '';
    if (!reason.trim()) return Alert.alert('Reason required', 'Enter a reason before rejecting this batch.');
    setBusyId(batch.id);
    try {
      await rejectEmployerPayrollBatch(batch.id, reason);
      Alert.alert('Batch rejected', 'The employer payroll batch has been rejected.');
      await load();
    } catch (error: any) {
      Alert.alert('Rejection failed', error?.message ?? 'Please try again.');
    } finally { setBusyId(null); }
  };

  const openProof = async (batch: AdminPayrollBatch) => {
    try {
      const url = await getEmployerPayrollProofUrl(batch.id);
      await Linking.openURL(url);
    } catch (error: any) { Alert.alert('Could not open proof', error?.message ?? 'Please try again.'); }
  };

  if (loading) return <View style={styles.center}><ActivityIndicator color="#2563eb" /><Text style={styles.muted}>Loading payroll submissions…</Text></View>;

  return (
    <View style={styles.wrap}>
      <View style={styles.headingRow}><View style={{ flex: 1 }}><Text style={styles.title}>Employer payroll reconciliation</Text><Text style={styles.muted}>Verify the actual bank receipt before repayments are completed. Partial receipts are allocated oldest scheduled repayment first.</Text></View><TouchableOpacity style={styles.refresh} onPress={() => { setLoading(true); void load(); }}><Text style={styles.refreshText}>Refresh</Text></TouchableOpacity></View>
      {batches.length === 0 && <Text style={styles.empty}>No payroll batches have been submitted.</Text>}
      {batches.map(batch => {
        const canReconcile = batch.status === 'submitted' || batch.status === 'partially_reconciled';
        const busy = busyId === batch.id;
        return <View key={batch.id} style={styles.card}>
          <View style={styles.row}><Text style={styles.batchRef}>{batch.batch_reference}</Text><Text style={[styles.status, batch.status === 'reconciled' ? styles.done : styles.pending]}>{batch.status.replaceAll('_', ' ')}</Text></View>
          <Text style={styles.employer}>{batch.employer_name}</Text>
          <Text style={styles.muted}>{batch.payroll_period_start} – {batch.payroll_period_end}</Text>
          <View style={styles.metrics}>
            <View style={styles.metric}><Text style={styles.metricLabel}>Deductions</Text><Text style={styles.metricValue}>{rand(batch.total_deductions)}</Text></View>
            <View style={styles.metric}><Text style={styles.metricLabel}>Employer says paid</Text><Text style={styles.metricValue}>{rand(batch.remitted_amount)}</Text></View>
            <View style={styles.metric}><Text style={styles.metricLabel}>Verified</Text><Text style={styles.metricValue}>{rand(batch.verified_amount)}</Text></View>
            <View style={styles.metric}><Text style={styles.metricLabel}>Unapplied credit</Text><Text style={styles.metricValue}>{rand(batch.unapplied_credit)}</Text></View>
          </View>
          <Text style={styles.detail}>Bank reference: {batch.payment_reference || '—'} · Payment date: {batch.payment_date || '—'}</Text>
          {!!batch.notes && <Text style={styles.detail}>Employer notes: {batch.notes}</Text>}
          {!!batch.proof_file_path && <TouchableOpacity style={styles.outline} onPress={() => void openProof(batch)}><Text style={styles.outlineText}>Open payment proof</Text></TouchableOpacity>}
          <Text style={styles.subheading}>Repayment allocations</Text>
          {batch.items.map(item => <View key={item.payroll_item_id} style={styles.item}>
            <Text style={styles.itemName}>{item.employee_name || item.email}</Text>
            <Text style={styles.detail}>Employee no. {item.employee_number || '—'} · Due {item.scheduled_for ? new Date(item.scheduled_for).toLocaleDateString('en-ZA') : '—'}</Text>
            <Text style={styles.detail}>Scheduled {rand(item.amount)} · Allocated {rand(item.allocated_amount)} · {item.repayment_status}</Text>
          </View>)}
          {!!batch.reconciliations.length && <>
            <Text style={styles.subheading}>Receipt history</Text>
            {batch.reconciliations.map(receipt => <Text key={receipt.id} style={styles.detail}>{receipt.received_on} · {rand(receipt.amount_received)} · {receipt.bank_reference || 'No bank reference'}</Text>)}
          </>}
          {canReconcile && <>
            <Text style={styles.subheading}>Verify funds received</Text>
            <Text style={styles.label}>Actual amount received (R)</Text>
            <TextInput value={amounts[batch.id] ?? ''} onChangeText={v => setAmounts(p => ({ ...p, [batch.id]: v }))} keyboardType="decimal-pad" placeholder="0.00" style={styles.input} />
            <Text style={styles.label}>Received date (YYYY-MM-DD)</Text>
            <TextInput value={dates[batch.id] ?? dateToday()} onChangeText={v => setDates(p => ({ ...p, [batch.id]: v }))} style={styles.input} />
            <Text style={styles.label}>Bank reference</Text>
            <TextInput value={references[batch.id] ?? ''} onChangeText={v => setReferences(p => ({ ...p, [batch.id]: v }))} style={styles.input} />
            <Text style={styles.label}>Admin notes (optional)</Text>
            <TextInput value={notes[batch.id] ?? ''} onChangeText={v => setNotes(p => ({ ...p, [batch.id]: v }))} style={styles.input} />
            <TouchableOpacity disabled={busy} style={styles.primary} onPress={() => void reconcile(batch)}>{busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Verify receipt and allocate</Text>}</TouchableOpacity>
            {batch.status === 'submitted' && batch.verified_amount === 0 && <>
              <Text style={styles.label}>Rejection reason</Text>
              <TextInput value={reasons[batch.id] ?? ''} onChangeText={v => setReasons(p => ({ ...p, [batch.id]: v }))} style={styles.input} placeholder="Reason for rejection" />
              <TouchableOpacity disabled={busy} style={styles.reject} onPress={() => void reject(batch)}><Text style={styles.rejectText}>Reject batch</Text></TouchableOpacity>
            </>}
          </>}
          {!!batch.rejection_reason && <Text style={styles.error}>Rejected: {batch.rejection_reason}</Text>}
        </View>;
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 18, paddingBottom: 36, gap: 12 }, headingRow: { flexDirection: 'row', alignItems: 'center', gap: 10 }, refresh: { borderWidth: 1, borderColor: '#2563eb', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 8 }, refreshText: { color: '#2563eb', fontSize: 12, fontWeight: '700' }, center: { padding: 30, alignItems: 'center', gap: 10 },
  title: { fontSize: 19, fontWeight: '800', color: '#0f172a' }, muted: { fontSize: 12, color: '#64748b', lineHeight: 18 },
  empty: { padding: 22, textAlign: 'center', color: '#64748b', backgroundColor: '#fff', borderRadius: 12 },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#e2e8f0', padding: 15, gap: 7 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, batchRef: { fontWeight: '800', color: '#0f172a', fontSize: 14 },
  status: { fontSize: 10, textTransform: 'uppercase', fontWeight: '800', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 20, overflow: 'hidden' },
  done: { color: '#166534', backgroundColor: '#dcfce7' }, pending: { color: '#92400e', backgroundColor: '#fef3c7' },
  employer: { fontSize: 16, fontWeight: '700', color: '#1e293b' }, metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 6 },
  metric: { minWidth: '46%', flexGrow: 1, backgroundColor: '#f8fafc', padding: 10, borderRadius: 9 }, metricLabel: { fontSize: 10, color: '#64748b' }, metricValue: { fontSize: 13, fontWeight: '800', color: '#0f172a', marginTop: 4 },
  detail: { fontSize: 11, color: '#475569', lineHeight: 17 }, subheading: { fontSize: 13, fontWeight: '800', color: '#1e293b', marginTop: 8 },
  item: { borderTopWidth: 1, borderTopColor: '#eef2f7', paddingTop: 8 }, itemName: { fontSize: 12, fontWeight: '700', color: '#1e293b' },
  outline: { borderWidth: 1, borderColor: '#2563eb', borderRadius: 8, padding: 10, alignItems: 'center', marginTop: 5 }, outlineText: { color: '#2563eb', fontWeight: '700', fontSize: 12 },
  label: { fontSize: 11, fontWeight: '700', color: '#475569', marginTop: 7 }, input: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 9, color: '#0f172a' },
  primary: { backgroundColor: '#14532d', borderRadius: 9, padding: 12, alignItems: 'center', marginTop: 8 }, primaryText: { color: '#fff', fontWeight: '800', fontSize: 12 },
  reject: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#dc2626', borderRadius: 9, padding: 11, alignItems: 'center', marginTop: 6 }, rejectText: { color: '#dc2626', fontWeight: '800', fontSize: 12 }, error: { color: '#b91c1c', fontSize: 12 },
});
