import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

interface Props { status: string; message?: string; onFinish: () => void; }

export default function EmploymentRequestResult({ status, message, onFinish }: Props) {
  const flagged = status.toLowerCase() === 'flagged';
  return (
    <View style={styles.wrap}>
      <View style={styles.iconWrap}>
        <Ionicons name={flagged ? 'alert-circle' : 'time'} size={54} color={flagged ? '#d97706' : '#16a34a'} />
      </View>
      <Text style={styles.title}>{flagged ? 'Additional review required' : 'Employment request submitted'}</Text>
      <Text style={styles.body}>{message || (flagged
        ? 'Your details have been sent for additional review by Zari.'
        : 'Your employment details have been submitted. Your employer must verify them before you can apply for a loan.')}</Text>
      <View style={styles.statusCard}>
        <Text style={styles.statusLabel}>Employment status</Text>
        <Text style={[styles.statusValue, flagged && styles.flagged]}>
          {flagged ? 'Under review' : 'Pending employer verification'}
        </Text>
      </View>
      <Text style={styles.note}>
        Your account is created, but loan applications remain unavailable until your employment status is verified.
      </Text>
      <TouchableOpacity style={styles.button} onPress={onFinish}>
        <Text style={styles.buttonText}>Continue to sign in</Text>
        <Ionicons name="arrow-forward" size={18} color="#fff" />
      </TouchableOpacity>
    </View>
  );
}
const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: 16, paddingVertical: 12 },
  iconWrap: { width: 86, height: 86, borderRadius: 43, backgroundColor: '#f0fdf4', alignItems: 'center', justifyContent: 'center' },
  title: { color: '#0f172a', fontSize: 20, fontWeight: '800', textAlign: 'center' },
  body: { color: '#64748b', fontSize: 13, lineHeight: 19, textAlign: 'center' },
  statusCard: { width: '100%', borderRadius: 12, padding: 14, backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', gap: 5 },
  statusLabel: { color: '#64748b', fontSize: 12 },
  statusValue: { color: '#15803d', fontWeight: '700', fontSize: 14 },
  flagged: { color: '#b45309' },
  note: { color: '#64748b', fontSize: 11, lineHeight: 16, textAlign: 'center' },
  button: { width: '100%', minHeight: 50, backgroundColor: '#16a34a', borderRadius: 12, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8 },
  buttonText: { color: '#fff', fontWeight: '700', fontSize: 14 },
});
