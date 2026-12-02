import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import {
    ActivityIndicator,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';

import CompanySelector, {
    Company,
} from '@/components/loans/CompanySelector';

import {
    confirmEmploymentRequest,
    submitEmploymentRequest,
} from '@/lib/supabase';

import { useAuth } from '@/lib/auth-context';

export default function CustomerEmploymentGate() {
  const { user, refreshUser, logout } = useAuth();

  const [selectedCompany, setSelectedCompany] = useState<Company | null>(null);
  const [search, setSearch] = useState('');
  const [employeeNumber, setEmployeeNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [requestSubmitted, setRequestSubmitted] = useState(false);
  const [confirmationRequestId, setConfirmationRequestId] = useState('');

  const employmentStatus = user?.employment_status?.toLowerCase();
  const isVerified =
    Boolean(user?.employer_id) && employmentStatus === 'verified';
  const isFlagged = employmentStatus === 'flagged';
  const isPending = employmentStatus === 'pending';

  const handleSubmit = async () => {
    if (!selectedCompany) {
      setError('Please select your employer.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const result = await submitEmploymentRequest(
        selectedCompany.id,
        employeeNumber.trim(),
      );

      setRequestSubmitted(true);

      if (result.status === 'flagged') {
        await refreshUser();
        return;
      }

      if (result.request_id) {
        setConfirmationRequestId(result.request_id);
        await confirmEmploymentRequest(result.request_id);
        setConfirmationRequestId('');
      }

      await refreshUser();
    } catch (err: any) {
      setError(
        err?.message ??
          'Your request could not be completed. Please try again.',
      );
      // The request may already have been created if confirmation failed.
      // Refresh the profile so the screen reflects the database state.
      try {
        await refreshUser();
      } catch {
        // Keep the original error visible; the user can retry status refresh.
      }
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmRetry = async () => {
    if (!confirmationRequestId) return;

    setLoading(true);
    setError('');

    try {
      await confirmEmploymentRequest(confirmationRequestId);
      setConfirmationRequestId('');
      await refreshUser();
    } catch (err: any) {
      setError(err?.message ?? 'Could not confirm your employment.');
    } finally {
      setLoading(false);
    }
  };

  const handleCheckStatus = async () => {
    setChecking(true);
    setError('');

    try {
      await refreshUser();
    } catch (err: any) {
      setError(err?.message ?? 'Could not refresh your employment status.');
    } finally {
      setChecking(false);
    }
  };

  if (isVerified) return null;

  const showPendingScreen =
    requestSubmitted || isPending || isFlagged;

  if (showPendingScreen) {
    return (
      <View style={styles.container}>
        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <Ionicons
              name={isFlagged ? 'alert-circle-outline' : 'time-outline'}
              size={34}
              color={isFlagged ? '#d97706' : '#2563eb'}
            />
          </View>

          <Text style={styles.title}>
            {isFlagged
              ? 'Employment Under Review'
              : 'Employment Verification Pending'}
          </Text>

          <Text style={styles.description}>
            {isFlagged
              ? 'Your employment details need additional review by the Zari administration team. You will be able to access your dashboard once this has been resolved.'
              : `Your employment${user?.employer ? ` with ${user.employer}` : ''} has been submitted. Your employer must review and approve your request before you can access your Zari dashboard.`}
          </Text>

          {!!confirmationRequestId && (
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={handleConfirmRetry}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.primaryButtonText}>
                  Confirm Employment
                </Text>
              )}
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.secondaryButton}
            onPress={handleCheckStatus}
            disabled={checking}
          >
            {checking ? (
              <ActivityIndicator color="#2563eb" />
            ) : (
              <>
                <Ionicons name="refresh-outline" size={17} color="#2563eb" />
                <Text style={styles.secondaryButtonText}>
                  Check Verification Status
                </Text>
              </>
            )}
          </TouchableOpacity>

          {!!error && <Text style={styles.errorText}>{error}</Text>}

          <TouchableOpacity onPress={() => void logout()}>
            <Text style={styles.logoutText}>Sign Out</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.header}>
        <View style={styles.iconCircle}>
          <Ionicons name="business-outline" size={34} color="#2563eb" />
        </View>
        <Text style={styles.title}>Verify Your Employment</Text>
        <Text style={styles.description}>
          Before you can access your Zari account, we need to verify where
          you work. Select your employer below and submit your details for
          approval.
        </Text>
      </View>

      {!selectedCompany ? (
        <CompanySelector
          onSelect={company => {
            setSelectedCompany(company);
            setError('');
          }}
          onBack={() => void logout()}
          search={search}
          onSearchChange={setSearch}
        />
      ) : (
        <View style={styles.formCard}>
          <Text style={styles.fieldLabel}>Selected Employer</Text>

          <View style={styles.selectedCompany}>
            <View style={styles.companyDetails}>
              <Text style={styles.companyName}>{selectedCompany.name}</Text>
              <Text style={styles.companySector}>{selectedCompany.sector}</Text>
            </View>
            <TouchableOpacity
              onPress={() => {
                setSelectedCompany(null);
                setError('');
              }}
            >
              <Text style={styles.changeText}>Change</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.fieldLabel}>Employee Number (Optional)</Text>
          <TextInput
            style={styles.input}
            value={employeeNumber}
            onChangeText={setEmployeeNumber}
            placeholder="Enter your employee number"
            placeholderTextColor="#94a3b8"
            autoCapitalize="characters"
          />

          <Text style={styles.helperText}>
            Your employer will receive your employment verification request.
          </Text>

          {!!error && <Text style={styles.errorText}>{error}</Text>}

          <TouchableOpacity
            style={[styles.primaryButton, loading && styles.disabledButton]}
            onPress={handleSubmit}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.primaryButtonText}>Submit for Approval</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.backButton}
            onPress={() => setSelectedCompany(null)}
            disabled={loading}
          >
            <Text style={styles.backButtonText}>Choose another employer</Text>
          </TouchableOpacity>
        </View>
      )}

      {!!error && !selectedCompany && (
        <Text style={styles.errorText}>{error}</Text>
      )}

      <TouchableOpacity
        style={styles.signOutButton}
        onPress={() => void logout()}
      >
        <Text style={styles.logoutText}>Sign Out</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#f8fafc' },
  scrollContent: {
    flexGrow: 1,
    padding: 22,
    paddingTop: 50,
    paddingBottom: 40,
  },
  container: {
    flex: 1,
    backgroundColor: '#f8fafc',
    justifyContent: 'center',
    padding: 22,
  },
  header: { alignItems: 'center', marginBottom: 28, gap: 12 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 26,
    alignItems: 'center',
    gap: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  iconCircle: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#eff6ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 23,
    fontWeight: '800',
    color: '#0f172a',
    textAlign: 'center',
  },
  description: {
    fontSize: 14,
    color: '#64748b',
    lineHeight: 21,
    textAlign: 'center',
  },
  formCard: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 18,
    gap: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  fieldLabel: { fontSize: 13, fontWeight: '700', color: '#334155' },
  selectedCompany: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#f8fafc',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 8,
  },
  companyDetails: { flex: 1, gap: 4 },
  companyName: { fontSize: 15, fontWeight: '700', color: '#0f172a' },
  companySector: { fontSize: 12, color: '#64748b' },
  changeText: { color: '#2563eb', fontSize: 13, fontWeight: '700' },
  input: {
    height: 48,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 13,
    color: '#0f172a',
    fontSize: 14,
  },
  helperText: { fontSize: 12, color: '#64748b', lineHeight: 18 },
  primaryButton: {
    minHeight: 50,
    borderRadius: 12,
    backgroundColor: '#16a34a',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    marginTop: 8,
  },
  primaryButtonText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  disabledButton: { opacity: 0.6 },
  secondaryButton: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
  },
  secondaryButtonText: { color: '#2563eb', fontSize: 13, fontWeight: '700' },
  backButton: { alignItems: 'center', paddingVertical: 10 },
  backButtonText: { color: '#64748b', fontSize: 13, fontWeight: '600' },
  errorText: {
    color: '#dc2626',
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
  logoutText: { color: '#64748b', fontSize: 13, fontWeight: '600' },
  signOutButton: { alignItems: 'center', marginTop: 28 },
});