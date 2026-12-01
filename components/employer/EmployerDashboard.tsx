import { useAuth } from '@/lib/auth-context';
import {
  createEmployerPayrollBatch,
  EmployerDashboardData, EmployerPortfolioData,
  getEmployerDashboard, getEmployerPortfolio, reviewEmploymentRequest,
  submitEmployerPayrollBatch,
} from '@/lib/employer';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert,
  Modal, Pressable, RefreshControl,
  SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View
} from 'react-native';

type Tab = 'overview' | 'employees' | 'verification' | 'loans' | 'payroll';
const money = (cents: number | null | undefined) =>
  new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' }).format((cents || 0) / 100);
const dateLabel = (value?: string | null) => value ? new Date(value).toLocaleDateString('en-ZA') : '—';

export default function EmployerDashboard({ onLogout }: { onLogout: () => void }) {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>('overview');
  const [data, setData] = useState<EmployerDashboardData | null>(null);
  const [portfolio, setPortfolio] = useState<EmployerPortfolioData | null>(null);
  // Global-access users choose a working employer for this app session/day.
  const [selectedEmployerId, setSelectedEmployerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [periodStart, setPeriodStart] = useState(new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0,10));
  const [periodEnd, setPeriodEnd] = useState(new Date(new Date().getFullYear(), new Date().getMonth()+1, 0).toISOString().slice(0,10));
  const [batchId, setBatchId] = useState('');
  const [remitted, setRemitted] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [rejecting, setRejecting] = useState<{id:string; name:string} | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async (quiet = false, employerId?: string | null) => {
    if (!quiet) setLoading(true);
    try {
      const dashboard = await getEmployerDashboard(employerId || undefined);
      setData(dashboard);
      if (dashboard.is_global_admin && !employerId) setPortfolio(await getEmployerPortfolio());
      else setPortfolio(null);
    }
    catch (e: any) { Alert.alert('Unable to load employer dashboard', e.message || 'Please try again.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const action = async (fn: () => Promise<any>, success: string) => {
    setBusy(true);
    try { await fn(); Alert.alert('Done', success); await load(true, selectedEmployerId); }
    catch (e: any) { Alert.alert('Action failed', e.message || 'Please try again.'); }
    finally { setBusy(false); }
  };

  const startBatch = () => action(async () => {
    const result = await createEmployerPayrollBatch(periodStart, periodEnd, selectedEmployerId || undefined);
    setBatchId(result.batch_id);
    setRemitted(String((result.total_deductions || 0) / 100));
    setTab('payroll');
  }, 'Payroll deduction batch created. Review the total and submit the remittance details.');
  const submitBatch = () => {
    const amount = Math.round(Number(remitted.replace(',', '.')) * 100);
    if (!batchId || !Number.isFinite(amount) || amount < 0 || !reference.trim()) {
      Alert.alert('Check details', 'Enter a valid remitted amount and payment reference.'); return;
    }
    void action(() => submitEmployerPayrollBatch(batchId, amount, reference.trim(), notes), 'Remittance submitted for Zari reconciliation.');
  };

  const heading = data?.employer?.name || 'Employer';
  const chooseEmployer = async (employerId: string) => {
    setSelectedEmployerId(employerId);
    setTab('overview');
    await load(false, employerId);
  };
  const changeEmployer = () => {
    setSelectedEmployerId(null);
    setData(null);
    setPortfolio(null);
    setTab('overview');
    void load(false);
  };
  const tabs: {key:Tab; label:string}[] = [
    {key:'overview',label:'Overview'}, {key:'employees',label:'Employees'},
    {key:'verification',label:'Verification'}, {key:'loans',label:'Loans'}, {key:'payroll',label:'Payroll'},
  ];

  if (loading && !data) return <SafeAreaView style={s.center}><ActivityIndicator size="large" color="#14532d"/><Text style={s.muted}>Loading employer workspace…</Text></SafeAreaView>;
  if (!data) return <SafeAreaView style={s.center}><Text style={s.title}>Employer dashboard unavailable</Text><Pressable style={s.primary} onPress={() => void load(false, selectedEmployerId)}><Text style={s.primaryText}>Try again</Text></Pressable></SafeAreaView>;

  // Declare render helpers before either conditional render path uses them.
  function card(label: string, value: string | number, sub?: string) {
    return <View style={s.metric} key={label}><Text style={s.metricLabel}>{label}</Text><Text style={s.metricValue}>{value}</Text>{!!sub && <Text style={s.muted}>{sub}</Text>}</View>;
  }
  function person(name: string, meta: string, status: string) {
    return <View style={s.person}><View style={{flex:1}}><Text style={s.rowTitle}>{name}</Text><Text style={s.muted}>{meta}</Text></View><Text style={s.status}>{status.replaceAll('_',' ')}</Text></View>;
  }

  // Obi's global account must explicitly choose the company being worked on.
  if (data.is_global_admin && !selectedEmployerId) return <SafeAreaView style={s.safe}>
    <View style={s.header}><View style={{flex:1}}><Text style={s.brand}>ZARI EMPLOYER</Text><Text style={s.headerTitle}>Choose an employer</Text><Text style={s.muted}>Select the company you want to work on today.</Text><Text style={s.muted}>Signed in as {user?.first_name || user?.email}</Text></View><Pressable onPress={onLogout}><Text style={s.logout}>Log out</Text></Pressable></View>
    <ScrollView contentContainerStyle={s.employerPicker}>
      {portfolio && <><Text style={s.sectionTitle}>Zari portfolio overview</Text>
        <View style={s.metrics}>
          {card('Active employers', portfolio.portfolio.total_employers)}
          {card('Employees', portfolio.portfolio.employee_count)}
          {card('Pending verifications', portfolio.portfolio.pending_verifications)}
          {card('New loan applications', portfolio.portfolio.new_loan_applications)}
          {card('Approved applications', portfolio.portfolio.approved_applications)}
          {card('Active loans', portfolio.portfolio.active_loans)}
          {card('Total outstanding', money(portfolio.portfolio.total_outstanding))}
          {card('Overdue loan balance', money(portfolio.portfolio.overdue_balance))}
          {card('Overdue repayments', money(portfolio.portfolio.overdue_repayments))}
        </View>
        <Text style={s.sectionTitle}>Notifications ({portfolio.notifications.length})</Text>
        {portfolio.notifications.slice(0,8).map(n=><View key={n.id} style={s.actionCard}>
          <Text style={s.rowTitle}>{n.title} · {n.employer_name}</Text><Text style={s.muted}>{n.message} · {dateLabel(n.created_at)}</Text>
        </View>)}
        {!portfolio.notifications.length && <Text style={s.empty}>No pending notifications across active employers.</Text>}
      </>}
      {!portfolio && <Text style={s.muted}>Loading portfolio totals…</Text>}
      <Text style={s.sectionTitle}>Select an active employer ({data.employers.length})</Text>
      {data.employers.map(employer => {
        const summary = portfolio?.employer_summaries.find(item => item.id === employer.id);
        return <Pressable key={employer.id} style={s.employerOption} onPress={() => void chooseEmployer(employer.id)}>
          <View style={{flex:1}}><Text style={s.rowTitle}>{employer.name}</Text>
            <Text style={s.muted}>{summary ? `${summary.employee_count} employees · ${summary.new_loan_applications} new applications · ${summary.pending_verifications} pending approvals` : 'Open employer workspace'}</Text>
            {summary && <Text style={s.amount}>{money(summary.outstanding_balance)} outstanding · {money(summary.overdue_balance)} overdue</Text>}
          </View><Text style={s.chooseText}>Select →</Text>
        </Pressable>;
      })}
      {!data.employers.length && <Text style={s.empty}>No active employers are available.</Text>}
    </ScrollView>
  </SafeAreaView>;

  return <SafeAreaView style={s.safe}>
    <View style={s.header}><View style={{flex:1}}><Text style={s.brand}>ZARI EMPLOYER</Text><Text style={s.headerTitle}>{heading}</Text><Text style={s.muted}>Signed in as {user?.first_name || user?.email}</Text></View><View style={s.headerActions}>{data.is_global_admin && <Pressable onPress={changeEmployer}><Text style={s.changeEmployer}>Change employer</Text></Pressable>}<Pressable onPress={onLogout}><Text style={s.logout}>Log out</Text></Pressable></View></View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs}>{tabs.map(t=><Pressable key={t.key} onPress={()=>setTab(t.key)} style={[s.tab,tab===t.key&&s.tabActive]}><Text style={[s.tabText,tab===t.key&&s.tabTextActive]}>{t.label}</Text></Pressable>)}</ScrollView>
    <ScrollView style={s.body} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={()=>{setRefreshing(true);void load(true, selectedEmployerId);}}/>}>
      {tab==='overview' && <>
        <Text style={s.sectionTitle}>Employer overview</Text>
        <View style={s.metrics}>{card('Employees',data.summary.employee_count)}{card('Awaiting verification',data.summary.pending_verifications)}{card('Active loans',data.summary.active_loans)}{card('Outstanding',money(data.summary.outstanding_balance))}{card('Due this period',money(data.summary.due_this_period))}{card('Payroll batches',data.summary.submitted_batches)}</View>
        <Text style={s.sectionTitle}>Quick actions</Text>
        <Pressable style={s.actionCard} onPress={()=>setTab('verification')}><Text style={s.rowTitle}>Review employment requests</Text><Text style={s.muted}>Approve, reject or flag employee verification requests</Text></Pressable>
        <Pressable style={s.actionCard} onPress={()=>setTab('payroll')}><Text style={s.rowTitle}>Prepare payroll deductions</Text><Text style={s.muted}>Generate a payroll-period deduction schedule and submit remittance details</Text></Pressable>
      </>}
      {tab==='employees' && <>
        <Text style={s.sectionTitle}>Employees ({data.employees.length})</Text>
        {data.employees.map(e=><View key={e.id}>{person(`${e.first_name||''} ${e.last_name||''}`.trim()||e.email,`Employee no. ${e.employee_number||'—'} · Salary ${money(e.monthly_salary)}`,e.employment_status)}</View>)}
        {!data.employees.length&&<Text style={s.empty}>No employees are linked to this employer yet.</Text>}
      </>}
      {tab==='verification' && <>
        <Text style={s.sectionTitle}>Employment verification ({data.requests.length})</Text>
        <Text style={s.muted}>Requests are returned only for your employer. Employee-confirmed requests are shown first.</Text>
        {data.requests.map(r=><View style={s.request} key={r.id}><Text style={s.rowTitle}>{`${r.first_name||''} ${r.last_name||''}`.trim()||r.email}</Text><Text style={s.muted}>ID: {r.id_number} · Employee no.: {r.employee_number||'—'}</Text><Text style={s.muted}>Submitted: {dateLabel(r.created_at)} · {r.employee_confirmed_at?'Employee confirmed':'Awaiting employee confirmation'}</Text><View style={s.buttons}><Pressable disabled={busy} style={s.smallPrimary} onPress={()=>void action(()=>reviewEmploymentRequest(r.id,'approve'),'Employment approved.')}><Text style={s.primaryText}>Approve</Text></Pressable><Pressable disabled={busy} style={s.smallOutline} onPress={()=>setRejecting({id:r.id,name:`${r.first_name||''} ${r.last_name||''}`.trim()||r.email})}><Text style={s.outlineText}>Reject</Text></Pressable><Pressable disabled={busy} style={s.smallOutline} onPress={()=>void action(()=>reviewEmploymentRequest(r.id,'flag',undefined,'Flagged for further review'),'Request flagged for further review.')}><Text style={s.outlineText}>Flag</Text></Pressable></View></View>)}
        {!data.requests.length&&<Text style={s.empty}>No employment requests need review.</Text>}
      </>}
      {tab==='loans' && <>
        <Text style={s.sectionTitle}>Employee loans ({data.loans.length})</Text>
        {data.loans.map(l=><View style={s.person} key={l.id}><View style={{flex:1}}><Text style={s.rowTitle}>{l.employee_name}</Text><Text style={s.muted}>Employee no. {l.employee_number||'—'} · Due {dateLabel(l.due_date)}</Text><Text style={s.amount}>{money(l.outstanding_balance)} outstanding</Text></View><Text style={s.status}>{l.status}</Text></View>)}
        {!data.loans.length&&<Text style={s.empty}>No active or overdue employee loans.</Text>}
      </>}
      {tab==='payroll' && <>
        <Text style={s.sectionTitle}>Payroll deductions</Text>
        <Text style={s.muted}>Generate a schedule for the payroll period. Amounts are based on active or overdue loans and are capped at each loan’s outstanding balance.</Text>
        <Text style={s.label}>Period start (YYYY-MM-DD)</Text><TextInput value={periodStart} onChangeText={setPeriodStart} style={s.input} autoCapitalize="none"/>
        <Text style={s.label}>Period end (YYYY-MM-DD)</Text><TextInput value={periodEnd} onChangeText={setPeriodEnd} style={s.input} autoCapitalize="none"/>
        <Pressable disabled={busy} style={s.primary} onPress={startBatch}>{busy?<ActivityIndicator color="#fff"/>:<Text style={s.primaryText}>Generate deduction batch</Text>}</Pressable>
        {!!batchId&&<View style={s.actionCard}><Text style={s.rowTitle}>Batch ready to submit</Text><Text style={s.muted}>Batch ID: {batchId}</Text><Text style={s.label}>Amount remitted (R)</Text><TextInput value={remitted} onChangeText={setRemitted} keyboardType="decimal-pad" style={s.input}/><Text style={s.label}>Bank payment reference</Text><TextInput value={reference} onChangeText={setReference} style={s.input}/><Text style={s.label}>Notes (optional)</Text><TextInput value={notes} onChangeText={setNotes} style={[s.input,{height:76}]} multiline/><Pressable disabled={busy} style={s.primary} onPress={submitBatch}><Text style={s.primaryText}>Submit remittance</Text></Pressable><Text style={s.muted}>Submission does not mark employee repayments as paid. Zari must reconcile the funds before repayments are completed.</Text></View>}
        <Text style={s.sectionTitle}>Previous batches</Text>
        {data.batches.map(b=><View style={s.person} key={b.id}><View style={{flex:1}}><Text style={s.rowTitle}>{dateLabel(b.payroll_period_start)} – {dateLabel(b.payroll_period_end)}</Text><Text style={s.muted}>Deduction total {money(b.total_deductions)} · Remitted {money(b.remitted_amount)}</Text><Text style={s.muted}>{b.payment_reference||'No payment reference'}</Text></View><Text style={s.status}>{b.status}</Text></View>)}
        {!data.batches.length&&<Text style={s.empty}>No payroll batches created yet.</Text>}
      </>}
      <View style={{height:30}}/>
    </ScrollView>
    <Modal visible={!!rejecting} transparent animationType="fade" onRequestClose={()=>setRejecting(null)}><View style={s.modalBackdrop}><View style={s.modal}><Text style={s.sectionTitle}>Reject employment request</Text><Text style={s.muted}>{rejecting?.name}</Text><TextInput value={reason} onChangeText={setReason} placeholder="Reason for rejection" multiline style={[s.input,{height:90}]}/><View style={s.buttons}><Pressable style={s.smallOutline} onPress={()=>{setRejecting(null);setReason('');}}><Text style={s.outlineText}>Cancel</Text></Pressable><Pressable style={s.smallPrimary} onPress={()=>{if(!reason.trim()){Alert.alert('Reason required','Please provide a rejection reason.');return;}const id=rejecting!.id;setRejecting(null);void action(()=>reviewEmploymentRequest(id,'reject',reason.trim()),'Employment request rejected.');setReason('');}}><Text style={s.primaryText}>Confirm reject</Text></Pressable></View></View></View></Modal>
  </SafeAreaView>;
}

const s=StyleSheet.create({
 safe:{flex:1,backgroundColor:'#f6f8f6'},employerPicker:{paddingHorizontal:17,paddingTop:17,paddingBottom:30},employerOption:{backgroundColor:'#fff',padding:16,borderRadius:13,borderWidth:1,borderColor:'#e7ece7',marginBottom:10,flexDirection:'row',alignItems:'center',gap:12},chooseText:{color:'#14532d',fontWeight:'800'},headerActions:{alignItems:'flex-end',gap:10},changeEmployer:{color:'#14532d',fontWeight:'700',fontSize:12},center:{flex:1,alignItems:'center',justifyContent:'center',gap:12,backgroundColor:'#f6f8f6'},header:{backgroundColor:'#fff',paddingHorizontal:20,paddingVertical:17,flexDirection:'row',alignItems:'center',borderBottomWidth:1,borderColor:'#e5e9e5'},brand:{fontSize:11,fontWeight:'800',letterSpacing:1.5,color:'#14532d'},headerTitle:{fontSize:23,fontWeight:'800',color:'#15251a',marginTop:3},logout:{color:'#14532d',fontWeight:'700'},tabs:{paddingHorizontal:17,paddingVertical:10,gap:8,backgroundColor:'#fff'},tab:{paddingHorizontal:12,paddingVertical:10,borderRadius:22,backgroundColor:'#f0f3f0'},tabActive:{backgroundColor:'#14532d'},tabText:{fontSize:13,color:'#46534a',fontWeight:'600'},tabTextActive:{color:'#fff'},body:{padding:17},sectionTitle:{fontSize:19,fontWeight:'800',color:'#17251b',marginTop:8,marginBottom:13},metrics:{flexDirection:'row',flexWrap:'wrap',gap:10},metric:{width:'48%',flexGrow:1,backgroundColor:'#fff',borderRadius:14,padding:15,borderWidth:1,borderColor:'#e8ede8'},metricLabel:{fontSize:12,color:'#68746b',fontWeight:'600'},metricValue:{fontSize:21,fontWeight:'800',color:'#14532d',marginTop:7},muted:{fontSize:12,color:'#6d786f',marginTop:4,lineHeight:18},actionCard:{backgroundColor:'#fff',padding:16,borderRadius:13,borderWidth:1,borderColor:'#e7ece7',marginBottom:10},rowTitle:{fontSize:15,fontWeight:'700',color:'#1b2b20'},person:{backgroundColor:'#fff',padding:15,borderRadius:12,borderWidth:1,borderColor:'#e8ede8',marginBottom:9,flexDirection:'row',alignItems:'center',gap:10},status:{fontSize:11,fontWeight:'700',color:'#14532d',backgroundColor:'#e8f3eb',paddingHorizontal:9,paddingVertical:6,borderRadius:12,textTransform:'capitalize',overflow:'hidden'},request:{backgroundColor:'#fff',padding:15,borderRadius:12,borderWidth:1,borderColor:'#e8ede8',marginTop:10},buttons:{flexDirection:'row',gap:8,marginTop:13,flexWrap:'wrap'},smallPrimary:{backgroundColor:'#14532d',paddingHorizontal:14,paddingVertical:10,borderRadius:8},smallOutline:{borderWidth:1,borderColor:'#14532d',paddingHorizontal:14,paddingVertical:10,borderRadius:8},primary:{backgroundColor:'#14532d',padding:14,borderRadius:10,alignItems:'center',marginVertical:12},primaryText:{color:'#fff',fontWeight:'700'},outlineText:{color:'#14532d',fontWeight:'700'},empty:{padding:20,textAlign:'center',color:'#748078',backgroundColor:'#fff',borderRadius:12,marginTop:10},amount:{fontSize:14,fontWeight:'800',color:'#14532d',marginTop:6},label:{fontSize:12,fontWeight:'700',color:'#435047',marginTop:12,marginBottom:5},input:{backgroundColor:'#fff',borderWidth:1,borderColor:'#dce4dc',borderRadius:9,paddingHorizontal:12,paddingVertical:11,color:'#1b2b20'},modalBackdrop:{flex:1,backgroundColor:'rgba(0,0,0,.45)',justifyContent:'center',padding:22},modal:{backgroundColor:'#fff',borderRadius:16,padding:18},title:{fontSize:20,fontWeight:'800',color:'#17251b'}
});
