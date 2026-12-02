import AdminScreen from '@/components/admin/AdminScreen';
import AuthScreen from '@/components/auth/AuthScreen';
import { NavTab } from '@/components/dashboard/BottomNav';
import DashboardScreen from '@/components/dashboard/DashboardScreen';
import CustomerEmploymentGate from '@/components/employer/CustomerEmploymentGate';
import EmployerDashboard from '@/components/employer/EmployerDashboard';
import LoansScreen from '@/components/loans/LoansScreen';
import SettingsScreen from '@/components/settings/SettingsScreen';

import { AuthProvider, useAuth } from '@/lib/auth-context';

import { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

type Screen = 'auth' | 'admin' | 'employer' | 'employment' | NavTab;

function hasAdminAccess(role?: string | null): boolean {
  const normalizedRole = role?.toLowerCase();
  return normalizedRole === 'admin' || normalizedRole === 'super_admin';
}

function hasEmployerAccess(role?: string | null): boolean {
  return role?.toLowerCase() === 'employer';
}

function hasVerifiedEmployment(user: {
  employer_id?: string | null;
  employment_status?: string | null;
} | null): boolean {
  return Boolean(
    user?.employer_id &&
    user?.employment_status?.toLowerCase() === 'verified'
  );
}

function AppContent() {
  const { user, logout, loading: authLoading } = useAuth();
  const [screen, setScreen] = useState<Screen>('auth');
  const [splash, setSplash] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setSplash(false), 2000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (authLoading) return;

    if (!user) {
      setScreen('auth');
      return;
    }

    if (hasAdminAccess(user.role)) {
      setScreen('admin');
      return;
    }

    if (hasEmployerAccess(user.role)) {
      setScreen('employer');
      return;
    }

    if (!hasVerifiedEmployment(user)) {
      setScreen('employment');
      return;
    }

    setScreen('history');
  }, [
    authLoading,
    user,
    user?.id,
    user?.role,
    user?.employer_id,
    user?.employment_status,
  ]);

  if (splash || authLoading) {
    return (
      <View style={styles.splash}>
        <Image
          source={require('../../assets/images/logo.png')}
          style={styles.splashLogo}
          resizeMode="contain"
        />
      </View>
    );
  }

  const handleNav = async (tab: NavTab) => {
    if (tab === 'logout') {
      await logout();
      return;
    }

    if (!hasVerifiedEmployment(user)) {
      setScreen('employment');
      return;
    }

    setScreen(tab);
  };

  if (!user || screen === 'auth') {
    return <AuthScreen />;
  }

  if (screen === 'admin') {
    if (!hasAdminAccess(user.role)) return <AuthScreen />;
    return <AdminScreen onClose={() => setScreen('history')} />;
  }

  if (screen === 'employer') {
    if (!hasEmployerAccess(user.role)) return <AuthScreen />;
    return <EmployerDashboard onLogout={() => { void logout(); }} />;
  }

  if (screen === 'employment') {
    return <CustomerEmploymentGate />;
  }

  if (!hasVerifiedEmployment(user)) {
    return <CustomerEmploymentGate />;
  }

  return (
    <View style={styles.root}>
      {screen === 'history' && (
        <DashboardScreen onNavChange={handleNav} />
      )}
      {screen === 'loans' && (
        <LoansScreen onNavChange={handleNav} />
      )}
      {screen === 'settings' && (
        <SettingsScreen onNavChange={handleNav} />
      )}
    </View>
  );
}

export default function Index() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  splash: {
    flex: 1,
    backgroundColor: '#14532d',
    alignItems: 'center',
    justifyContent: 'center',
  },
  splashLogo: { width: 220, height: 160 },
});