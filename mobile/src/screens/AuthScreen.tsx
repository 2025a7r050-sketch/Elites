import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getServerUrl, setServerUrl } from '../config/serverConfig';
import { useAuth } from '../context/AuthContext';
import { ApiClientError } from '../services/apiClient';

export function AuthScreen() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [serverInput, setServerInput] = useState('');
  const [showServerPanel, setShowServerPanel] = useState(false);
  const [serverStatus, setServerStatus] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    void getServerUrl().then(setServerInput);
  }, []);

  const handleSaveServerUrl = useCallback(async () => {
    setErrorMessage(null);
    setServerStatus(null);
    try {
      const saved = await setServerUrl(serverInput);
      setServerInput(saved);
      const res = await fetch(`${saved}/health/live`);
      if (res.ok) {
        setServerStatus('Connected to Elites backend');
      } else {
        setServerStatus(`Saved, but health check returned ${res.status}`);
      }
    } catch (err) {
      setServerStatus(
        err instanceof Error ? err.message : 'Unable to reach server URL',
      );
    }
  }, [serverInput]);

  const handleSubmit = useCallback(async () => {
    setErrorMessage(null);
    setSubmitting(true);
    try {
      if (serverInput.trim()) {
        await setServerUrl(serverInput);
      }

      if (mode === 'login') {
        await login(identifier.trim(), password);
      } else {
        await register({
          username: username.trim(),
          email: email.trim(),
          displayName: displayName.trim(),
          password,
        });
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMessage(err.message);
      } else if (err instanceof Error) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Authentication failed');
      }
    } finally {
      setSubmitting(false);
    }
  }, [displayName, email, identifier, login, mode, password, register, serverInput, username]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.brandBlock}>
            <View style={styles.logoBadge}>
              <Text style={styles.logoText}>E</Text>
            </View>
            <Text style={styles.title}>Elites</Text>
            <Text style={styles.subtitle}>
              Real-time group messaging & encrypted media
            </Text>
          </View>

          <View style={styles.tabRow}>
            <Pressable
              onPress={() => {
                setMode('login');
                setErrorMessage(null);
              }}
              style={[styles.tabBtn, mode === 'login' ? styles.tabBtnActive : null]}
            >
              <Text
                style={[styles.tabLabel, mode === 'login' ? styles.tabLabelActive : null]}
              >
                Sign In
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setMode('register');
                setErrorMessage(null);
              }}
              style={[styles.tabBtn, mode === 'register' ? styles.tabBtnActive : null]}
            >
              <Text
                style={[
                  styles.tabLabel,
                  mode === 'register' ? styles.tabLabelActive : null,
                ]}
              >
                Create Account
              </Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            {mode === 'login' ? (
              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Email or Username</Text>
                <TextInput
                  value={identifier}
                  onChangeText={setIdentifier}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="alice@example.com or alice"
                  placeholderTextColor="#64748B"
                  style={styles.input}
                />
              </View>
            ) : (
              <>
                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Username</Text>
                  <TextInput
                    value={username}
                    onChangeText={setUsername}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder="alice_01"
                    placeholderTextColor="#64748B"
                    style={styles.input}
                  />
                </View>
                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Display Name</Text>
                  <TextInput
                    value={displayName}
                    onChangeText={setDisplayName}
                    placeholder="Alice"
                    placeholderTextColor="#64748B"
                    style={styles.input}
                  />
                </View>
                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Email</Text>
                  <TextInput
                    value={email}
                    onChangeText={setEmail}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="email-address"
                    placeholder="alice@example.com"
                    placeholderTextColor="#64748B"
                    style={styles.input}
                  />
                </View>
              </>
            )}

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Password</Text>
              <TextInput
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                placeholder="Min 8 chars, upper, lower & digit"
                placeholderTextColor="#64748B"
                style={styles.input}
              />
            </View>

            {errorMessage ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            ) : null}

            <Pressable
              onPress={handleSubmit}
              disabled={submitting}
              style={({ pressed }) => [
                styles.primaryBtn,
                submitting ? styles.btnDisabled : null,
                pressed ? styles.pressed : null,
              ]}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryBtnText}>
                  {mode === 'login' ? 'Sign In' : 'Create Account'}
                </Text>
              )}
            </Pressable>
          </View>

          <Pressable
            onPress={() => setShowServerPanel((prev) => !prev)}
            style={styles.serverToggle}
          >
            <Text style={styles.serverToggleText}>
              {showServerPanel ? 'Hide Backend Server Settings' : 'Configure Backend Server URL'}
            </Text>
          </Pressable>

          {showServerPanel ? (
            <View style={styles.serverCard}>
              <Text style={styles.label}>Elites API Server URL</Text>
              <Text style={styles.helperText}>
                Use http://10.0.2.2:4000 for Android emulator, your PC LAN IP (e.g.
                http://192.168.1.25:4000), or your deployed HTTPS domain.
              </Text>
              <TextInput
                value={serverInput}
                onChangeText={setServerInput}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="https://api.elites.example.com"
                placeholderTextColor="#64748B"
                style={styles.input}
              />
              <Pressable
                onPress={handleSaveServerUrl}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  pressed ? styles.pressed : null,
                ]}
              >
                <Text style={styles.secondaryBtnText}>Save & Test Connection</Text>
              </Pressable>
              {serverStatus ? (
                <Text style={styles.serverStatusText}>{serverStatus}</Text>
              ) : null}
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    padding: 20,
    justifyContent: 'center',
    gap: 16,
  },
  brandBlock: {
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  logoBadge: {
    width: 60,
    height: 60,
    borderRadius: 18,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoText: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '800',
  },
  title: {
    color: '#F8FAFC',
    fontSize: 28,
    fontWeight: '800',
  },
  subtitle: {
    color: '#94A3B8',
    fontSize: 14,
  },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 4,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 9,
    alignItems: 'center',
  },
  tabBtnActive: {
    backgroundColor: '#2563EB',
  },
  tabLabel: {
    color: '#94A3B8',
    fontWeight: '600',
    fontSize: 14,
  },
  tabLabelActive: {
    color: '#FFFFFF',
  },
  card: {
    backgroundColor: '#1E293B',
    borderRadius: 16,
    padding: 16,
    gap: 14,
  },
  fieldGroup: {
    gap: 6,
  },
  label: {
    color: '#CBD5E1',
    fontSize: 13,
    fontWeight: '600',
  },
  helperText: {
    color: '#94A3B8',
    fontSize: 12,
    lineHeight: 17,
  },
  input: {
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#F8FAFC',
    fontSize: 15,
  },
  errorBox: {
    backgroundColor: '#450A0A',
    borderWidth: 1,
    borderColor: '#DC2626',
    borderRadius: 10,
    padding: 10,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 13,
  },
  primaryBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  btnDisabled: {
    opacity: 0.6,
  },
  pressed: {
    opacity: 0.8,
  },
  serverToggle: {
    alignItems: 'center',
    paddingVertical: 6,
  },
  serverToggleText: {
    color: '#60A5FA',
    fontSize: 14,
    fontWeight: '600',
  },
  serverCard: {
    backgroundColor: '#1E293B',
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  secondaryBtn: {
    backgroundColor: '#334155',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '600',
  },
  serverStatusText: {
    color: '#93C5FD',
    fontSize: 13,
  },
});
