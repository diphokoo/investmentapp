import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Modal, ScrollView, StyleSheet,
  Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  EmployerDashboardData, EmployerPayrollBatch,
  EmployerVerificationRequest, EmployerLoan,
  createEmployerPayrollBatch, fetchEmployerDashboard,
  submitEmployerPayrollBatch,
} from '@/lib/supabase';

type Tab = 'overview' | 'employees' | 'verification' | 'loans' | 'payroll';
interface Props { onClose?: () => void; }

function fmtRand(cents: number) {
  return (Number(cents || 0) / 100).toLocaleString('en-ZA', {
    style: 'currency', currency: 'ZAR', minimumFractionDigits: 2,
  });
}
function fmtDate(v: string | null | undefined) {
  if (!v) return '—';
  const d = new Date(v);
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-ZA', { day: '2-digit', month: 'short', year: 'numeric' });
}
function toLocalDateStr(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const BATCH_COLORS: Record<string, { bg: string; text: string }> = {
  draft:                 { bg: '#f1f5f9', text: '#475569' },
  submitted:             { bg: '#eff6ff', text: '#2563eb' },
  awaiting_verification: { bg: '#fffbeb', text: '#d97706' },
  partially_paid:        { bg: '#fdf4ff', text: '#9333ea' },
  paid:                  { bg: '#f0fdf4', text: '#16a34a' },
  rejected:              { bg: '#fef2f2', text: '#dc2626' },
  overdue:               { bg: '#fff7ed', text: '#ea580c' },
};
const LOAN_COLORS: Record<string, { bg: string; text: string }> = {
  approved:  { bg: '#eff6ff', text: '#2563eb' },
  disbursed: { bg: '#f0fdf4', text: '#16a34a' },
  active:    { bg: '#f0fdf4', text: '#16a34a' },
  overdue:   { bg: '#fef2f2', text: '#dc2626' },
};

function Badge({ status, map }: { status: string; map: Record<string, { bg: string; text: string }> }) {
  const c = map[status] ?? { bg: '#f1f5f9', text: '#475569' };
  return (
    <View style={[s.badge, { backgroundColor: c.bg }]}>
      <Text style={[s.badgeText, { color: c.text }]}>{status.replace(/_/g, ' ')}</Text>
    </View>
  );
}

export default function EmployerDashboardScreen({ onClose }: Props) {
  const [tab, setTab] = useState<Tab>('overview');
  const [data, setData] = useState<EmployerDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedEmployerId, setSelectedEmployerId] = useState<string | undefined>();

  // Payroll batch creation
  const [showCreateBatch, setShowCreateBatch] = useState(false);
  const [batchPeriodStart, setBatchPeriodStart] = useState('');
  const [batchPeriodEnd, setBatchPeriodEnd] = useState('');
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchError, setBatchError] = useState('');

  // Batch submission
  const [selectedBatch, setSelectedBatch] = useState<EmployerPayrollBatch | null>(null);
  const [submitRemitted, setSubmitRemitted] = useState('');
  const [submitRef, setSubmitRef] = useState('');
  const [submitNotes, setSubmitNotes] = useState('');
  const [submitLoading, setSubmitLoading] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const load = useCallback(async (empId?: string) => {
    setLoading(true);
    setError('');
    try {
      const result = await fetchEmployerDashboard(empId);
      setData(result);
      if (!selectedEmployerId && result.employer?.id) {
        setSelectedEmployerId(result.employer.id);
      }
    } catch (e: any) {
      setError(e?.message ?? 'Could not load employer dashboard.');
    } finally {
      setLoading(false);
    }
  }, [selectedEmployerId]);

  useEffect(() => { void load(selectedEmployerId); }, []);

  const handleCreateBatch = async () => {
    if (!batchPeriodStart || !batchPeriodEnd) { setBatchError('Select period start and end dates.'); return; }
    setBatchLoading(true); setBatchError('');
    try {
      await createEmployerPayrollBatch({
        periodStart: batchPeriodStart,
        periodEnd: batchPeriodEnd,
        employerId: selectedEmployerId,
      });
      setShowCreateBatch(false);
      setBatchPeriodStart(''); setBatchPeriodEnd('');
      await load(selectedEmployerId);
    } catch (e: any) {
      setBatchError(e?.message ?? 'Could not create batch.');
    } finally {
      setBatchLoading(false);
    }
  };

  const handleSubmitBatch = async () => {
    if (!selectedBatch) return;
    const remitted = Math.round(parseFloat(submitRemitted) * 100);
    if (!submitRef.trim() || isNaN(remitted) || remitted <= 0) {
      setSubmitError('Enter a valid remitted amount and payment reference.');
      return;
    }
    setSubmitLoading(true); setSubmitError('');
    try {
      await submitEmployerPayrollBatch({
        batchId: selectedBatch.id,
        remittedAmount: remitted,
        paymentReference: submitRef,
        notes: submitNotes,
      });
      setSelectedBatch(null);
      setSubmitRemitted(''); setSubmitRef(''); setSubmitNotes('');
      await load(selectedEmployerId);
    } catch (e: any) {
      setSubmitError(e?.message ?? 'Could not submit batch.');
    } finally {
      setSubmitLoading(false);
    }
  };

  const TABS: { key: Tab; label: string; icon: string }[] = [
    { key: 'overview',      label: 'Overview',      icon: 'grid-outline' },
    { key: 'employees',     label: 'Employees',     icon: 'people-outline' },
    { key: 'verification',  label: 'Verify',        icon: 'shield-checkmark-outline' },
    { key: 'loans',         label: 'Loans',         icon: 'cash-outline' },
    { key: 'payroll',       label: 'Payroll',       icon: 'receipt-outline' },
  ];

  const sum = data?.summary;

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <LinearGradient colors={['#1e3a5f', '#2563eb']} style={s.header}>
        <View style={s.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={s.headerTitle}>{data?.employer?.name ?? 'Employer Portal'}</Text>
            <Text style={s.headerSub}>
              {data?.employer?.payroll_cycle_day
                ? `Payroll cycle: day ${data.employer.payroll_cycle_day}`
                : 'Employer Dashboard'}
            </Text>
          </View>
          <View style={s.headerRight}>
            {data?.is_global_admin && (
              <View style={s.globalBadge}>
                <Ionicons name="globe-outline" size={12} color="#fff" />
                <Text style={s.globalBadgeText}>GLOBAL</Text>
              </View>
            )}
            <TouchableOpacity onPress={() => void load(selectedEmployerId)} style={s.refreshBtn}>
              <Ionicons name="refresh-outline" size={18} color="rgba(255,255,255,0.8)" />
            </TouchableOpacity>
            {onClose && (
              <TouchableOpacity onPress={onClose} style={s.refreshBtn}>
                <Ionicons name="close" size={20} color="rgba(255,255,255,0.8)" />
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* Global employer switcher */}
        {data?.is_global_admin && data.employers.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.employerSwitcher}>
            {data.employers.map(e => (
              <TouchableOpacity
                key={e.id}
                style={[s.employerChip, selectedEmployerId === e.id && s.employerChipActive]}
                onPress={() => { setSelectedEmployerId(e.id); void load(e.id); }}
              >
                <Text style={[s.employerChipText, selectedEmployerId === e.id && s.employerChipTextActive]}>{e.name}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs}>
          {TABS.map(t => (
            <TouchableOpacity
              key={t.key}
              style={[s.tab, tab === t.key && s.tabActive]}
              onPress={() => setTab(t.key)}
            >
              <Ionicons name={t.icon as any} size={15} color={tab === t.key ? '#2563eb' : 'rgba(255,255,255,0.7)'} />
              <Text style={[s.tabText, tab === t.key && s.tabTextActive]}>{t.label}</Text>
              {t.key === 'verification' && (sum?.pending_verifications ?? 0) > 0 && (
                <View style={s.tabBadge}><Text style={s.tabBadgeText}>{sum!.pending_verifications}</Text></View>
              )}
            </TouchableOpacity>
          ))}
        </ScrollView>
      </LinearGradient>

      {loading && (
        <View style={s.center}>
          <ActivityIndicator size="large" color="#2563eb" />
          <Text style={s.loadingText}>Loading employer data…</Text>
        </View>
      )}
      {!!error && !loading && (
        <View style={s.center}>
          <Ionicons name="alert-circle-outline" size={40} color="#dc2626" />
          <Text style={s.errorText}>{error}</Text>
          <TouchableOpacity style={s.retryBtn} onPress={() => void load(selectedEmployerId)}>
            <Text style={s.retryBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      {!loading && !error && data && (
        <ScrollView style={s.scroll} contentContainerStyle={s.scrollContent} showsVerticalScrollIndicator={false}>

          {/* ── OVERVIEW ── */}
          {tab === 'overview' && (
            <View style={s.section}>
              <Text style={s.sectionTitle}>Dashboard Overview</Text>
              <View style={s.metricsGrid}>
                {[
                  { label: 'Employees',           value: String(sum?.employee_count ?? 0),      icon: 'people-outline',          color: '#2563eb', bg: '#eff6ff' },
                  { label: 'Pending Verifications',value: String(sum?.pending_verifications ?? 0),icon: 'shield-outline',         color: '#d97706', bg: '#fffbeb' },
                  { label: 'Active Loans',         value: String(sum?.active_loans ?? 0),        icon: 'cash-outline',            color: '#16a34a', bg: '#f0fdf4' },
                  { label: 'Submitted Batches',    value: String(sum?.submitted_batches ?? 0),   icon: 'receipt-outline',         color: '#9333ea', bg: '#fdf4ff' },
                ].map(m => (
                  <View key={m.label} style={[s.metricCard, { backgroundColor: m.bg }]}>
                    <View style={[s.metricIcon, { backgroundColor: m.color + '22' }]}>
                      <Ionicons name={m.icon as any} size={20} color={m.color} />
                    </View>
                    <Text style={[s.metricValue, { color: m.color }]}>{m.value}</Text>
                    <Text style={s.metricLabel}>{m.label}</Text>
                  </View>
                ))}
              </View>

              <LinearGradient colors={['#1e3a5f', '#2563eb']} style={s.balanceCard}>
                <Text style={s.balanceLabel}>OUTSTANDING BALANCE</Text>
                <Text style={s.balanceValue}>{fmtRand(sum?.outstanding_balance ?? 0)}</Text>
                <View style={s.balanceDivider} />
                <View style={s.balanceRow}>
                  <View style={s.balanceStat}>
                    <Text style={s.balanceStatLabel}>Due This Period</Text>
                    <Text style={s.balanceStatValue}>{fmtRand(sum?.due_this_period ?? 0)}</Text>
                  </View>
                  <View style={s.balanceStatSep} />
                  <View style={s.balanceStat}>
                    <Text style={s.balanceStatLabel}>Active Loans</Text>
                    <Text style={s.balanceStatValue}>{sum?.active_loans ?? 0}</Text>
                  </View>
                  <View style={s.balanceStatSep} />
                  <View style={s.balanceStat}>
                    <Text style={s.balanceStatLabel}>Employees</Text>
                    <Text style={s.balanceStatValue}>{sum?.employee_count ?? 0}</Text>
                  </View>
                </View>
              </LinearGradient>

              {/* Recent batches preview */}
              {data.batches.length > 0 && (
                <View style={s.card}>
                  <Text style={s.cardTitle}>Recent Payroll Batches</Text>
                  {data.batches.slice(0, 3).map(b => (
                    <View key={b.id} style={s.listRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.listPrimary}>{b.batch_reference}</Text>
                        <Text style={s.listSub}>{fmtDate(b.payroll_period_start)} – {fmtDate(b.payroll_period_end)}</Text>
                      </View>
                      <View style={s.listRight}>
                        <Text style={s.listAmount}>{fmtRand(b.total_deductions)}</Text>
                        <Badge status={b.status} map={BATCH_COLORS} />
                      </View>
                    </View>
                  ))}
                  <TouchableOpacity onPress={() => setTab('payroll')} style={s.viewAllBtn}>
                    <Text style={s.viewAllText}>View all batches</Text>
                    <Ionicons name="arrow-forward" size={14} color="#2563eb" />
                  </TouchableOpacity>
                </View>
              )}

              {/* Pending verifications preview */}
              {data.requests.length > 0 && (
                <View style={s.card}>
                  <Text style={s.cardTitle}>Pending Verifications</Text>
                  {data.requests.slice(0, 3).map(r => (
                    <View key={r.id} style={s.listRow}>
                      <View style={s.avatar}>
                        <Text style={s.avatarText}>
                          {[r.first_name, r.last_name].filter(Boolean).map(n => n![0]).join('').toUpperCase() || 'E'}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={s.listPrimary}>{[r.first_name, r.last_name].filter(Boolean).join(' ') || r.email}</Text>
                        <Text style={s.listSub}>{r.employee_number ?? 'No employee number'}</Text>
                      </View>
                      <Badge status={r.status} map={{ pending: { bg: '#fffbeb', text: '#d97706' }, flagged: { bg: '#fef2f2', text: '#dc2626' } }} />
                    </View>
                  ))}
                  <TouchableOpacity onPress={() => setTab('verification')} style={s.viewAllBtn}>
                    <Text style={s.viewAllText}>Review all</Text>
                    <Ionicons name="arrow-forward" size={14} color="#2563eb" />
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}

          {/* ── EMPLOYEES ── */}
          {tab === 'employees' && (
            <View style={s.section}>
              <Text style={s.sectionTitle}>Employees ({data.employees.length})</Text>
              {data.employees.length === 0 ? (
                <View style={s.empty}>
                  <Ionicons name="people-outline" size={36} color="#94a3b8" />
                  <Text style={s.emptyText}>No employees registered</Text>
                </View>
              ) : (
                <View style={s.card}>
                  {data.employees.map((emp, i) => (
                    <View key={emp.id} style={[s.listRow, i < data.employees.length - 1 && s.listRowBorder]}>
                      <View style={s.avatar}>
                        <Text style={s.avatarText}>
                          {[emp.first_name, emp.last_name].filter(Boolean).map(n => n![0]).join('').toUpperCase() || 'E'}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={s.listPrimary}>{[emp.first_name, emp.last_name].filter(Boolean).join(' ') || emp.email}</Text>
                        <Text style={s.listSub}>{emp.employee_number ?? 'No employee number'} · {emp.email}</Text>
                        {emp.monthly_salary != null && (
                          <Text style={s.listSub}>Salary: {fmtRand(emp.monthly_salary)} · Joined {fmtDate(emp.created_at)}</Text>
                        )}
                      </View>
                      <Badge
                        status={emp.employment_status ?? 'unknown'}
                        map={{
                          verified:   { bg: '#f0fdf4', text: '#16a34a' },
                          pending:    { bg: '#fffbeb', text: '#d97706' },
                          rejected:   { bg: '#fef2f2', text: '#dc2626' },
                          unknown:    { bg: '#f1f5f9', text: '#475569' },
                        }}
                      />
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}

          {/* ── VERIFICATION ── */}
          {tab === 'verification' && (
            <View style={s.section}>
              <Text style={s.sectionTitle}>Verification Requests ({data.requests.length})</Text>
              {data.requests.length === 0 ? (
                <View style={s.empty}>
                  <Ionicons name="shield-checkmark-outline" size={36} color="#94a3b8" />
                  <Text style={s.emptyText}>No pending verification requests</Text>
                </View>
              ) : (
                data.requests.map(r => (
                  <View key={r.id} style={s.card}>
                    <View style={s.listRow}>
                      <View style={s.avatar}>
                        <Text style={s.avatarText}>
                          {[r.first_name, r.last_name].filter(Boolean).map(n => n![0]).join('').toUpperCase() || 'E'}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={s.listPrimary}>{[r.first_name, r.last_name].filter(Boolean).join(' ') || r.email}</Text>
                        <Text style={s.listSub}>{r.email}</Text>
                      </View>
                      <Badge status={r.status} map={{ pending: { bg: '#fffbeb', text: '#d97706' }, flagged: { bg: '#fef2f2', text: '#dc2626' } }} />
                    </View>
                    <View style={s.verifyDetails}>
                      {[
                        { label: 'Employee No.', value: r.employee_number ?? '—' },
                        { label: 'ID Number',    value: r.id_number ?? '—' },
                        { label: 'Submitted',    value: fmtDate(r.created_at) },
                        { label: 'Confirmed',    value: fmtDate(r.employee_confirmed_at) },
                      ].map(row => (
                        <View key={row.label} style={s.verifyRow}>
                          <Text style={s.verifyLabel}>{row.label}</Text>
                          <Text style={s.verifyValue}>{row.value}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                ))
              )}
            </View>
          )}

          {/* ── LOANS ── */}
          {tab === 'loans' && (
            <View style={s.section}>
              <Text style={s.sectionTitle}>Employee Loans ({data.loans.length})</Text>
              {data.loans.length === 0 ? (
                <View style={s.empty}>
                  <Ionicons name="cash-outline" size={36} color="#94a3b8" />
                  <Text style={s.emptyText}>No active employee loans</Text>
                </View>
              ) : (
                <View style={s.card}>
                  {data.loans.map((loan, i) => (
                    <View key={loan.id} style={[s.listRow, i < data.loans.length - 1 && s.listRowBorder]}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.listPrimary}>{loan.employee_name || '—'}</Text>
                        <Text style={s.listSub}>
                          {loan.employee_number ?? '—'} · Pay day: {loan.pay_day ?? '—'}
                        </Text>
                        <Text style={s.listSub}>Due: {fmtDate(loan.due_date)}</Text>
                      </View>
                      <View style={s.listRight}>
                        <Text style={s.listAmount}>{fmtRand(loan.outstanding_balance)}</Text>
                        <Badge status={loan.status} map={LOAN_COLORS} />
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}

          {/* ── PAYROLL ── */}
          {tab === 'payroll' && (
            <View style={s.section}>
              <View style={s.sectionHeader}>
                <Text style={s.sectionTitle}>Payroll Batches</Text>
                <TouchableOpacity style={s.createBtn} onPress={() => {
                  const today = new Date();
                  const start = new Date(today.getFullYear(), today.getMonth(), 1);
                  const end = new Date(today.getFullYear(), today.getMonth() + 1, 0);
                  setBatchPeriodStart(toLocalDateStr(start));
                  setBatchPeriodEnd(toLocalDateStr(end));
                  setBatchError('');
                  setShowCreateBatch(true);
                }}>
                  <Ionicons name="add" size={16} color="#fff" />
                  <Text style={s.createBtnText}>New Batch</Text>
                </TouchableOpacity>
              </View>

              {data.batches.length === 0 ? (
                <View style={s.empty}>
                  <Ionicons name="receipt-outline" size={36} color="#94a3b8" />
                  <Text style={s.emptyText}>No payroll batches yet</Text>
                  <Text style={s.emptySub}>Create a batch to generate deductions for the current payroll period</Text>
                </View>
              ) : (
                data.batches.map(b => (
                  <View key={b.id} style={s.card}>
                    <View style={s.listRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.listPrimary}>{b.batch_reference}</Text>
                        <Text style={s.listSub}>{fmtDate(b.payroll_period_start)} – {fmtDate(b.payroll_period_end)}</Text>
                      </View>
                      <Badge status={b.status} map={BATCH_COLORS} />
                    </View>
                    <View style={s.batchDetails}>
                      {[
                        { label: 'Total Deductions', value: fmtRand(b.total_deductions) },
                        { label: 'Remitted',         value: b.remitted_amount != null ? fmtRand(b.remitted_amount) : '—' },
                        { label: 'Verified Amount',  value: b.verified_amount != null ? fmtRand(b.verified_amount) : '—' },
                        { label: 'Payment Ref',      value: b.payment_reference ?? '—' },
                        { label: 'Payment Date',     value: fmtDate(b.payment_date) },
                        { label: 'Created',          value: fmtDate(b.created_at) },
                      ].map(row => (
                        <View key={row.label} style={s.verifyRow}>
                          <Text style={s.verifyLabel}>{row.label}</Text>
                          <Text style={s.verifyValue}>{row.value}</Text>
                        </View>
                      ))}
                      {b.rejection_reason && (
                        <View style={s.rejectionBox}>
                          <Ionicons name="alert-circle" size={14} color="#dc2626" />
                          <Text style={s.rejectionText}>{b.rejection_reason}</Text>
                        </View>
                      )}
                    </View>
                    {b.status === 'draft' && (
                      <TouchableOpacity style={s.submitBatchBtn} onPress={() => {
                        setSelectedBatch(b);
                        setSubmitRemitted((b.total_deductions / 100).toFixed(2));
                        setSubmitRef(''); setSubmitNotes(''); setSubmitError('');
                      }}>
                        <Ionicons name="send-outline" size={15} color="#fff" />
                        <Text style={s.submitBatchBtnText}>Submit Batch</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ))
              )}
            </View>
          )}

        </ScrollView>
      )}

      {/* Create Batch Modal */}
      <Modal visible={showCreateBatch} transparent animationType="slide">
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <Text style={s.modalTitle}>Create Payroll Batch</Text>
            <Text style={s.modalSub}>Generate deductions for the selected payroll period</Text>
            <Text style={s.inputLabel}>Period Start (YYYY-MM-DD)</Text>
            <TextInput style={s.input} value={batchPeriodStart} onChangeText={setBatchPeriodStart} placeholder="2026-12-01" placeholderTextColor="#94a3b8" />
            <Text style={s.inputLabel}>Period End (YYYY-MM-DD)</Text>
            <TextInput style={s.input} value={batchPeriodEnd} onChangeText={setBatchPeriodEnd} placeholder="2026-12-31" placeholderTextColor="#94a3b8" />
            {!!batchError && <Text style={s.fieldError}>{batchError}</Text>}
            <View style={s.modalActions}>
              <TouchableOpacity style={s.cancelBtn} onPress={() => setShowCreateBatch(false)} disabled={batchLoading}>
                <Text style={s.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.confirmBtn} onPress={handleCreateBatch} disabled={batchLoading}>
                {batchLoading ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.confirmBtnText}>Create</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Submit Batch Modal */}
      <Modal visible={!!selectedBatch} transparent animationType="slide">
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <Text style={s.modalTitle}>Submit Payroll Batch</Text>
            <Text style={s.modalSub}>{selectedBatch?.batch_reference}</Text>
            <Text style={s.inputLabel}>Remitted Amount (R)</Text>
            <TextInput style={s.input} value={submitRemitted} onChangeText={setSubmitRemitted} keyboardType="numeric" placeholder="0.00" placeholderTextColor="#94a3b8" />
            <Text style={s.inputLabel}>Payment Reference</Text>
            <TextInput style={s.input} value={submitRef} onChangeText={setSubmitRef} placeholder="Bank payment reference" placeholderTextColor="#94a3b8" />
            <Text style={s.inputLabel}>Notes (optional)</Text>
            <TextInput style={[s.input, { minHeight: 64, textAlignVertical: 'top' }]} value={submitNotes} onChangeText={setSubmitNotes} multiline placeholder="Additional notes" placeholderTextColor="#94a3b8" />
            {!!submitError && <Text style={s.fieldError}>{submitError}</Text>}
            <View style={s.modalActions}>
              <TouchableOpacity style={s.cancelBtn} onPress={() => setSelectedBatch(null)} disabled={submitLoading}>
                <Text style={s.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.confirmBtn} onPress={handleSubmitBatch} disabled={submitLoading}>
                {submitLoading ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.confirmBtnText}>Submit</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe:               { flex: 1, backgroundColor: '#f0f4f8' },
  header:             { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 0 },
  headerRow:          { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 12 },
  headerTitle:        { fontSize: 20, fontWeight: '800', color: '#fff' },
  headerSub:          { fontSize: 12, color: 'rgba(255,255,255,0.65)', marginTop: 2 },
  headerRight:        { flexDirection: 'row', alignItems: 'center', gap: 8 },
  globalBadge:        { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(255,255,255,0.15)', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  globalBadgeText:    { fontSize: 10, fontWeight: '700', color: '#fff', letterSpacing: 1 },
  refreshBtn:         { padding: 4 },
  employerSwitcher:   { gap: 8, paddingBottom: 10 },
  employerChip:       { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.15)' },
  employerChipActive: { backgroundColor: '#fff' },
  employerChipText:   { fontSize: 12, fontWeight: '600', color: 'rgba(255,255,255,0.8)' },
  employerChipTextActive: { color: '#2563eb' },
  tabs:               { gap: 4, paddingBottom: 0 },
  tab:                { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 11, borderTopLeftRadius: 10, borderTopRightRadius: 10 },
  tabActive:          { backgroundColor: '#f0f4f8' },
  tabText:            { fontSize: 12, fontWeight: '600', color: 'rgba(255,255,255,0.7)' },
  tabTextActive:      { color: '#2563eb' },
  tabBadge:           { backgroundColor: '#dc2626', borderRadius: 8, minWidth: 16, height: 16, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  tabBadgeText:       { fontSize: 9, fontWeight: '800', color: '#fff' },
  scroll:             { flex: 1 },
  scrollContent:      { paddingBottom: 32 },
  section:            { padding: 16, gap: 14 },
  sectionHeader:      { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitle:       { fontSize: 18, fontWeight: '800', color: '#0f172a' },
  center:             { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 32 },
  loadingText:        { fontSize: 13, color: '#64748b' },
  errorText:          { fontSize: 13, color: '#dc2626', textAlign: 'center' },
  retryBtn:           { backgroundColor: '#2563eb', paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
  retryBtnText:       { color: '#fff', fontWeight: '700', fontSize: 14 },
  metricsGrid:        { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  metricCard:         { width: '47%', borderRadius: 14, padding: 14, gap: 6 },
  metricIcon:         { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  metricValue:        { fontSize: 22, fontWeight: '800' },
  metricLabel:        { fontSize: 11, color: '#64748b', fontWeight: '500' },
  balanceCard:        { borderRadius: 18, padding: 20, gap: 12 },
  balanceLabel:       { fontSize: 11, fontWeight: '700', color: 'rgba(255,255,255,0.65)', letterSpacing: 1.5 },
  balanceValue:       { fontSize: 30, fontWeight: '800', color: '#fff' },
  balanceDivider:     { height: 1, backgroundColor: 'rgba(255,255,255,0.2)' },
  balanceRow:         { flexDirection: 'row', justifyContent: 'space-between' },
  balanceStat:        { flex: 1, alignItems: 'center' },
  balanceStatSep:     { width: 1, backgroundColor: 'rgba(255,255,255,0.2)' },
  balanceStatLabel:   { fontSize: 10, color: 'rgba(255,255,255,0.6)' },
  balanceStatValue:   { fontSize: 14, fontWeight: '700', color: '#fff', marginTop: 2 },
  card:               { backgroundColor: '#fff', borderRadius: 16, padding: 14, gap: 10, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  cardTitle:          { fontSize: 14, fontWeight: '700', color: '#0f172a' },
  listRow:            { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  listRowBorder:      { borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  listPrimary:        { fontSize: 14, fontWeight: '700', color: '#1e293b' },
  listSub:            { fontSize: 11, color: '#64748b', marginTop: 1 },
  listRight:          { alignItems: 'flex-end', gap: 4 },
  listAmount:         { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  viewAllBtn:         { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  viewAllText:        { fontSize: 13, fontWeight: '600', color: '#2563eb' },
  avatar:             { width: 40, height: 40, borderRadius: 20, backgroundColor: '#eff6ff', alignItems: 'center', justifyContent: 'center' },
  avatarText:         { fontSize: 14, fontWeight: '800', color: '#2563eb' },
  badge:              { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeText:          { fontSize: 10, fontWeight: '700', textTransform: 'capitalize' },
  verifyDetails:      { gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  verifyRow:          { flexDirection: 'row', justifyContent: 'space-between' },
  verifyLabel:        { fontSize: 12, color: '#64748b' },
  verifyValue:        { fontSize: 12, fontWeight: '600', color: '#1e293b' },
  batchDetails:       { gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  rejectionBox:       { flexDirection: 'row', alignItems: 'flex-start', gap: 6, backgroundColor: '#fef2f2', borderRadius: 8, padding: 8 },
  rejectionText:      { flex: 1, fontSize: 11, color: '#dc2626' },
  submitBatchBtn:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#2563eb', borderRadius: 10, paddingVertical: 10, marginTop: 4 },
  submitBatchBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  createBtn:          { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#2563eb', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  createBtnText:      { color: '#fff', fontSize: 13, fontWeight: '700' },
  empty:              { alignItems: 'center', gap: 10, paddingVertical: 40, backgroundColor: '#fff', borderRadius: 16, borderWidth: 1.5, borderColor: '#e2e8f0', borderStyle: 'dashed' },
  emptyText:          { fontSize: 14, fontWeight: '600', color: '#94a3b8' },
  emptySub:           { fontSize: 11, color: '#cbd5e1', textAlign: 'center', paddingHorizontal: 20 },
  modalOverlay:       { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalCard:          { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, gap: 12 },
  modalTitle:         { fontSize: 18, fontWeight: '800', color: '#0f172a' },
  modalSub:           { fontSize: 12, color: '#64748b', marginTop: -6 },
  inputLabel:         { fontSize: 12, fontWeight: '600', color: '#475569' },
  input:              { borderWidth: 1.5, borderColor: '#e2e8f0', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#1e293b', backgroundColor: '#f8fafc' },
  fieldError:         { fontSize: 12, color: '#dc2626', fontWeight: '600' },
  modalActions:       { flexDirection: 'row', gap: 10, marginTop: 4 },
  cancelBtn:          { flex: 1, height: 46, borderRadius: 12, backgroundColor: '#f1f5f9', alignItems: 'center', justifyContent: 'center' },
  cancelBtnText:      { fontSize: 14, fontWeight: '700', color: '#475569' },
  confirmBtn:         { flex: 1, height: 46, borderRadius: 12, backgroundColor: '#2563eb', alignItems: 'center', justifyContent: 'center' },
  confirmBtnText:     { fontSize: 14, fontWeight: '700', color: '#fff' },
});
