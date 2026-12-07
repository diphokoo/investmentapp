import * as DocumentPicker from 'expo-document-picker';
import React, { useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import {
  PayrollProofFile,
  submitEmployerPayrollBatchWithProof,
  uploadEmployerPayrollProof,
} from '../../lib/employer-payroll';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export default function EmployerPayrollSubmissionCard({
  batchId,
  batchReference,
  totalDeductions,
  onSubmitted,
}: {
  batchId: string;
  batchReference?: string;
  totalDeductions: number;
  onSubmitted: () => void;
}) {
  const [amount, setAmount] = useState((totalDeductions / 100).toFixed(2));
  const [reference, setReference] = useState('');
  const [paymentDate, setPaymentDate] = useState(today());
  const [notes, setNotes] = useState('');
  const [proof, setProof] = useState<PayrollProofFile | null>(null);
  const [busy, setBusy] = useState(false);

  const chooseProof = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/jpeg', 'image/png'],
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (asset.size && asset.size > 10 * 1024 * 1024) {
        Alert.alert('File too large', 'Payment proof must be 10 MB or smaller.');
        return;
      }
      const mimeType = asset.mimeType ?? 'application/pdf';
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(mimeType)) {
        Alert.alert('Unsupported file', 'Choose a PDF, JPG or PNG file.');
        return;
      }
      setProof({ uri: asset.uri, name: asset.name, mimeType });
    } catch {
      Alert.alert('Unable to select file', 'Please try selecting the payment proof again.');
    }
  };

  const submit = async () => {
    const amountCents = Math.round(Number(amount.replace(',', '.')) * 100);
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      Alert.alert('Check amount', 'Enter the amount remitted in rand.');
      return;
    }
    if (!reference.trim()) return Alert.alert('Payment reference required', 'Enter the bank payment reference.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) return Alert.alert('Check payment date', 'Use YYYY-MM-DD.');
    if (!proof) return Alert.alert('Payment proof required', 'Attach the bank confirmation or proof of payment.');

    setBusy(true);
    try {
      const proofPath = await uploadEmployerPayrollProof(batchId, proof, paymentDate);
      await submitEmployerPayrollBatchWithProof({
        batchId,
        remittedAmount: amountCents,
        paymentReference: reference,
        paymentDate,
        proofFilePath: proofPath,
        notes,
      });
      Alert.alert('Submitted', 'Your payment evidence has been submitted. Repayments will only be completed after Zari verifies the funds.');
      onSubmitted();
    } catch (error: any) {
      Alert.alert('Submission failed', error?.message ?? 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Batch ready to submit</Text>
      {!!batchReference && <Text style={styles.muted}>Reference: {batchReference}</Text>}
      <Text style={styles.muted}>Batch ID: {batchId}</Text>
      <Text style={styles.label}>Amount remitted (R)</Text>
      <TextInput value={amount} onChangeText={setAmount} keyboardType="decimal-pad" style={styles.input} />
      <Text style={styles.label}>Bank payment reference</Text>
      <TextInput value={reference} onChangeText={setReference} style={styles.input} placeholder="Bank reference" />
      <Text style={styles.label}>Payment date (YYYY-MM-DD)</Text>
      <TextInput value={paymentDate} onChangeText={setPaymentDate} style={styles.input} autoCapitalize="none" />
      <Text style={styles.label}>Payment proof</Text>
      <TouchableOpacity style={styles.upload} onPress={chooseProof} disabled={busy}>
        <Text style={styles.uploadText}>{proof ? `Selected: ${proof.name}` : 'Choose PDF, JPG or PNG (max 10 MB)'}</Text>
      </TouchableOpacity>
      {!!proof && <TouchableOpacity onPress={() => setProof(null)}><Text style={styles.remove}>Remove selected file</Text></TouchableOpacity>}
      <Text style={styles.label}>Notes (optional)</Text>
      <TextInput value={notes} onChangeText={setNotes} style={[styles.input, styles.notes]} multiline />
      <TouchableOpacity style={[styles.submit, busy && styles.disabled]} onPress={() => void submit()} disabled={busy}>
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.submitText}>Upload proof and submit remittance</Text>}
      </TouchableOpacity>
      <Text style={styles.muted}>Submitting does not mark employee repayments as paid. Zari must verify the bank receipt first.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 13, borderWidth: 1, borderColor: '#e7ece7', padding: 16, marginVertical: 12 },
  heading: { fontSize: 16, fontWeight: '800', color: '#17251b' },
  muted: { fontSize: 12, color: '#6d786f', marginTop: 5, lineHeight: 18 },
  label: { fontSize: 12, fontWeight: '700', color: '#435047', marginTop: 12, marginBottom: 5 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#dce4dc', borderRadius: 9, paddingHorizontal: 12, paddingVertical: 11, color: '#1b2b20' },
  notes: { height: 76, textAlignVertical: 'top' },
  upload: { borderWidth: 1, borderStyle: 'dashed', borderColor: '#14532d', borderRadius: 9, padding: 13, backgroundColor: '#f6fbf7' },
  uploadText: { color: '#14532d', fontSize: 12, fontWeight: '700' },
  remove: { color: '#b91c1c', fontSize: 12, marginTop: 7 },
  submit: { backgroundColor: '#14532d', padding: 14, borderRadius: 10, alignItems: 'center', marginTop: 14 },
  submitText: { color: '#fff', fontWeight: '700', textAlign: 'center' },
  disabled: { opacity: 0.6 },
});
