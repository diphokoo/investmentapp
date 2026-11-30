import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import {
  registerCustomer,
  signIn as supabaseSignIn,
  submitEmploymentRequest,
  confirmEmploymentRequest,
} from '@/lib/supabase';
import { useAuth } from '@/lib/auth-context';
import StepIndicator from './register/StepIndicator';
import Step1PersonalInfo from './register/Step1PersonalInfo';
import Step3FICAUpload from './register/Step3FICAUpload';
import EmploymentRegistrationStep from './register/EmploymentRegistrationStep';
import EmploymentRequestResult from './register/EmploymentRequestResult';
import { Company } from '../loans/CompanySelector';

export interface RegData {
  fullName: string; idNumber: string; mobile: string;
  email: string; password: string; confirmPassword: string;
}
const EMPTY: RegData = {
  fullName: '', idNumber: '', mobile: '',
  email: '', password: '', confirmPassword: '',
};
interface Props { onRegistrationComplete?: () => void; }

export default function RegisterForm({ onRegistrationComplete }: Props) {
  const { login } = useAuth();
  const [step, setStep] = useState(0);
  const [data, setData] = useState<RegData>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState('');
  const [uploadedId, setUploadedId] = useState(false);
  const [uploadedAddress, setUploadedAddress] = useState(false);
  const [userId, setUserId] = useState('');
  const [accountCreated, setAccountCreated] = useState(false);
  const [requestStatus, setRequestStatus] = useState('pending');
  const [requestMessage, setRequestMessage] = useState('');

  const patch = (p: Partial<RegData>) => {
    setData(current => ({ ...current, ...p }));
    setApiError('');
  };

  const handleRegister = async () => {
    if (accountCreated || loading) return;
    setLoading(true);
    setApiError('');
    try {
      const [firstName, ...rest] = data.fullName.trim().split(/\s+/);
      const newUserId = await registerCustomer({
        email: data.email,
        phone: data.mobile,
        password: data.password,
        firstName: firstName ?? '',
        lastName: rest.join(' '),
        idNumber: data.idNumber,
      });
      setUserId(newUserId);
      setAccountCreated(true);

      // Establish the custom API session without updating AuthContext yet.
      // Updating AuthContext here makes the parent app switch away from AuthScreen,
      // unmounting this form before the remaining registration stages can run.
      await supabaseSignIn(data.email, data.password);
      setStep(1);
    } catch (err: any) {
      setApiError(err?.message ?? 'Registration failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleEmploymentSubmit = async (company: Company, employeeNumber: string) => {
    setLoading(true);
    setApiError('');
    try {
      const request = await submitEmploymentRequest(company.id, employeeNumber);
      let status = request.status ?? 'pending';
      let message = request.message ?? '';

      // Do not confirm flagged requests. Only explicitly confirm a pending request
      // when the server says employee confirmation is required.
      if (status.toLowerCase() === 'pending' &&
          request.employee_confirmation_required &&
          request.request_id) {
        const confirmation = await confirmEmploymentRequest(request.request_id);
        status = confirmation.status ?? status;
        message = confirmation.message ?? message;
      }
      setRequestStatus(status);
      setRequestMessage(message);
      setStep(3);
    } catch (err: any) {
      setApiError(err?.message ?? 'Could not submit employment details.');
    } finally {
      setLoading(false);
    }
  };

  const goBack = () => {
    setApiError('');
    setStep(current => Math.max(0, current - 1));
  };

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.indicatorWrap}>
        <StepIndicator current={step} />
      </View>

      {step === 0 && (
        <Step1PersonalInfo
          data={data}
          onChange={patch}
          onNext={handleRegister}
          loading={loading}
          error={apiError}
        />
      )}

      {step === 1 && (
        <Step3FICAUpload
          userId={userId}
          uploadedId={uploadedId}
          uploadedAddress={uploadedAddress}
          onUploadId={() => setUploadedId(true)}
          onUploadAddress={() => setUploadedAddress(true)}
          onNext={() => setStep(2)}
          onSkip={() => setStep(2)}
          onBack={goBack}
        />
      )}

      {step === 2 && (
        <EmploymentRegistrationStep
          onBack={goBack}
          onSubmit={handleEmploymentSubmit}
          loading={loading}
          error={apiError}
        />
      )}

      {step === 3 && (
        <EmploymentRequestResult
          status={requestStatus}
          message={requestMessage}
          onFinish={async () => {
            // Only now publish the authenticated user to the app-level context.
            // The registration stages above stay mounted until they are complete.
            await login(data.email, data.password);
            onRegistrationComplete?.();
          }}
        />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { gap: 20, paddingBottom: 8 },
  indicatorWrap: { paddingVertical: 4 },
});
