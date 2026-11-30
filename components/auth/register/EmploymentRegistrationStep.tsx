import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import {
  ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import CompanySelector, { Company } from '../../loans/CompanySelector';

interface Props {
  onBack: () => void;
  onSubmit: (company: Company, employeeNumber: string) => Promise<void>;
  loading: boolean;
  error: string;
}

export default function EmploymentRegistrationStep({ onBack, onSubmit, loading, error }: Props) {
  const [company, setCompany] = useState<Company | null>(null);
  const [employeeNumber, setEmployeeNumber] = useState('');
  const [search, setSearch] = useState('');
  const [confirmed, setConfirmed] = useState(false);

  if (!company) {
    return <CompanySelector onSelect={setCompany} onBack={onBack} search={search} onSearchChange={setSearch} />;
  }

  return (
    <View style={styles.wrap}>
      <TouchableOpacity style={styles.back} onPress={() => { setCompany(null); setConfirmed(false); }}>
        <Ionicons name="arrow-back" size={18} color="#16a34a" />
        <Text style={styles.backText}>Change employer</Text>
      </TouchableOpacity>
      <Text style={styles.title}>Confirm your employment</Text>
      <Text style={styles.sub}>
        Select your registered employer and enter your employee or staff number. Your employer must verify these details before you can apply for a loan.
      </Text>
      <View style={styles.companyCard}>
        <Text style={styles.companyIcon}>{company.icon}</Text>
        <View style={{ flex: 1 }}>
          <Text style={styles.companyName}>{company.name}</Text>
          <Text style={styles.companySector}>{company.sector}</Text>
        </View>
        <Ionicons name="checkmark-circle" size={22} color="#16a34a" />
      </View>
      <Text style={styles.label}>Employee / Staff Number</Text>
      <TextInput
        style={styles.input}
        value={employeeNumber}
        onChangeText={value => { setEmployeeNumber(value); setConfirmed(false); }}
        placeholder="Enter your employee number"
        placeholderTextColor="#94a3b8"
        autoCapitalize="characters"
        editable={!loading}
      />
      <TouchableOpacity style={styles.confirmRow} onPress={() => setConfirmed(value => !value)} disabled={loading}>
        <View style={[styles.checkbox, confirmed && styles.checkboxChecked]}>
          {confirmed && <Ionicons name="checkmark" size={14} color="#fff" />}
        </View>
        <Text style={styles.confirmText}>
          I confirm that I currently work for {company.name} and that the employee number entered above is correct.
        </Text>
      </TouchableOpacity>
      {!!error && (
        <View style={styles.errorBox}>
          <Ionicons name="alert-circle-outline" size={16} color="#dc2626" />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}
      <TouchableOpacity
        style={[styles.submit, (!confirmed || !employeeNumber.trim() || loading) && styles.disabled]}
        disabled={!confirmed || !employeeNumber.trim() || loading}
        onPress={() => onSubmit(company, employeeNumber.trim())}
      >
        {loading ? <ActivityIndicator color="#fff" /> : <>
          <Text style={styles.submitText}>Submit for employer verification</Text>
          <Ionicons name="arrow-forward" size={18} color="#fff" />
        </>}
      </TouchableOpacity>
      <Text style={styles.footnote}>
        Choosing a company does not verify your employment. Your request remains pending until the employer or Zari review team completes verification.
      </Text>
    </View>
  );
}
const styles = StyleSheet.create({
  wrap: { gap: 14 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  backText: { color: '#16a34a', fontWeight: '600', fontSize: 14 },
  title: { color: '#0f172a', fontSize: 20, fontWeight: '800' },
  sub: { color: '#64748b', fontSize: 13, lineHeight: 19 },
  companyCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: '#bbf7d0', backgroundColor: '#f0fdf4' },
  companyIcon: { fontSize: 26 },
  companyName: { color: '#14532d', fontSize: 14, fontWeight: '700' },
  companySector: { color: '#64748b', fontSize: 12, marginTop: 2 },
  label: { color: '#334155', fontSize: 13, fontWeight: '700', marginBottom: -8 },
  input: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, paddingHorizontal: 13, height: 48, color: '#0f172a', backgroundColor: '#fff' },
  confirmRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  checkbox: { width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, borderColor: '#94a3b8', alignItems: 'center', justifyContent: 'center' },
  checkboxChecked: { backgroundColor: '#16a34a', borderColor: '#16a34a' },
  confirmText: { flex: 1, color: '#475569', fontSize: 12, lineHeight: 18 },
  errorBox: { flexDirection: 'row', gap: 8, padding: 12, borderRadius: 10, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca' },
  errorText: { flex: 1, color: '#b91c1c', fontSize: 12 },
  submit: { minHeight: 50, borderRadius: 12, backgroundColor: '#16a34a', flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, paddingHorizontal: 12 },
  disabled: { opacity: 0.45 },
  submitText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  footnote: { color: '#64748b', fontSize: 11, lineHeight: 16, textAlign: 'center' },
});
