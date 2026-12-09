
import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import {
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import BottomNav, { NavTab } from '../dashboard/BottomNav';
import BankAccountScreen from '../settings/BankAccountScreen';
import CompanySelector, { Company } from './CompanySelector';
import ConsentSection, { ConsentData } from './ConsentSection';
import EmployeeDetailsForm, { EmployeeDetails } from './EmployeeDetailsForm';
import FICAUploadScreen from './FICAUploadScreen';
import LoanCalculator, { LoanDetails } from './LoanCalculator';
import SubmitApplication from './SubmitApplication';

import type {
  StagedDocument,
  StagedLoanBankAccount,
} from '@/lib/supabase';

type Step = 1 | 2 | 3 | 4 | 5 | 6 | 7;

interface Props {
  onNavChange?: (tab: NavTab) => void;
}

const STEP_LABELS = [
  'Calculator',
  'Employer',
  'Details',
  'Documents',
  'Bank Account',
  'Consent',
  'Submit',
];

export default function LoansScreen({ onNavChange }: Props) {
  const [step, setStep] = useState<Step>(1);
  const [activeNav, setActiveNav] = useState<NavTab>('loans');
  const [search, setSearch] = useState('');

  // Application data stays in memory until final submission.
  const [loanDetails, setLoanDetails] = useState<LoanDetails | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [employeeDetails, setEmployeeDetails] =
    useState<EmployeeDetails | null>(null);
  const [stagedDocs, setStagedDocs] = useState<StagedDocument[]>([]);
  const [stagedBankAccount, setStagedBankAccount] =
    useState<StagedLoanBankAccount | null>(null);
  const [consentData, setConsentData] = useState<ConsentData | null>(null);

  const handleNav = (tab: NavTab) => {
    setActiveNav(tab);
    onNavChange?.(tab);
  };

  const handleDone = () => {
    setStep(1);
    setLoanDetails(null);
    setCompany(null);
    setEmployeeDetails(null);
    setStagedDocs([]);
    setStagedBankAccount(null);
    setConsentData(null);
    setSearch('');

    handleNav('history');
  };

  const handleBankAccountNext = (
    bankAccount: StagedLoanBankAccount,
  ) => {
    setStagedBankAccount(bankAccount);
    setStep(6);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <StatusBar
        barStyle="dark-content"
        backgroundColor="#f0f4f8"
      />

      <View style={styles.root}>
        {/* Main application header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.headerTitle}>
              Loan Application
            </Text>

            <Text style={styles.headerSub}>
              Step {step} of 7 — {STEP_LABELS[step - 1]}
            </Text>
          </View>

          <Ionicons
            name="cash-outline"
            size={26}
            color="#16a34a"
          />
        </View>

        {/* Step progress */}
        <View style={styles.stepRow}>
          {STEP_LABELS.map((_, i) => (
            <View
              key={i}
              style={[
                styles.stepDot,
                i + 1 < step && styles.stepDotDone,
                i + 1 === step && styles.stepDotActive,
              ]}
            />
          ))}
        </View>

        {/*
          IMPORTANT:
          Step 5 is deliberately outside the parent ScrollView.
          BankAccountScreen has its own SafeAreaView,
          KeyboardAvoidingView and ScrollView.
        */}
        {step === 5 ? (
          <View style={styles.bankStepContainer}>
            <BankAccountScreen
              onBack={() => setStep(4)}
              onNext={handleBankAccountNext}
            />
          </View>
        ) : (
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {step === 1 && (
              <LoanCalculator
                onNext={d => {
                  setLoanDetails(d);
                  setStep(2);
                }}
                onBack={() => handleNav('history')}
              />
            )}

            {step === 2 && (
              <CompanySelector
                search={search}
                onSearchChange={setSearch}
                onBack={() => setStep(1)}
                onSelect={c => {
                  setCompany(c);
                  setStep(3);
                }}
              />
            )}

            {step === 3 && company && (
              <EmployeeDetailsForm
                company={company}
                initial={employeeDetails ?? undefined}
                onNext={d => {
                  setEmployeeDetails(d);
                  setStep(4);
                }}
                onBack={() => setStep(2)}
              />
            )}

            {step === 4 && (
              <FICAUploadScreen
                initialDocs={stagedDocs}
                onNext={docs => {
                  setStagedDocs(docs);
                  setStep(5);
                }}
                onBack={() => setStep(3)}
              />
            )}

            {step === 6 && (
              <ConsentSection
                initialData={consentData ?? undefined}
                onNext={data => {
                  setConsentData(data);
                  setStep(7);
                }}
                onBack={() => setStep(5)}
              />
            )}

            {step === 7 &&
              company &&
              loanDetails &&
              employeeDetails &&
              consentData &&
              stagedBankAccount && (
                <SubmitApplication
                  company={company}
                  loanDetails={loanDetails}
                  employeeDetails={employeeDetails}
                  consentData={consentData}
                  stagedDocs={stagedDocs}
                  bankAccount={stagedBankAccount}
                  onBack={() => setStep(6)}
                  onDone={handleDone}
                />
              )}
          </ScrollView>
        )}

        <BottomNav
          active={activeNav}
          onChange={handleNav}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: '#f0f4f8',
  },

  root: {
    flex: 1,
  },

  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
  },

  headerTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0f172a',
  },

  headerSub: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },

  stepRow: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 20,
    marginBottom: 16,
  },

  stepDot: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#e2e8f0',
  },

  stepDotActive: {
    backgroundColor: '#16a34a',
  },

  stepDotDone: {
    backgroundColor: '#86efac',
  },

  scroll: {
    flex: 1,
  },

  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 24,
  },

  bankStepContainer: {
    flex: 1,
  },
});
