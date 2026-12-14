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

type AuthStep = 'email' | 'otp' | 'profile';

export function AuthScreen() {
  const { requestOtp, verifyOtp, completeProfile } = useAuth();
  const [step, setStep] = useState<AuthStep>('email');
  const [email, setEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [onboardingToken, setOnboardingToken] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [serverInput, setServerInput] = useState('');
  const [showServerPanel, setShowServerPanel] = useState(false);
  const [serverStatus, setServerStatus] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    void getServerUrl().then(setServerInput);
  }, []);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = setTimeout(() => {
      setCooldownSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [cooldownSeconds]);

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

  const handleRequestOtp = useCallback(async () => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setErrorMessage('Please enter your email address');
      return;
    }
    setErrorMessage(null);
    setSubmitting(true);
    try {
      if (showServerPanel && serverInput.trim()) {
        const saved = await setServerUrl(serverInput);
        setServerInput(saved);
      }
      const res = await requestOtp(trimmedEmail);
      setCooldownSeconds(res.retryAfterSeconds ?? 30);
      setDevOtpHint(res.devOtp ?? null);
      setOtpCode('');
      setStep('otp');
    } catch (err) {
      setErrorMessage(
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : 'Failed to send verification code',
      );
    } finally {
      setSubmitting(false);
    }
  }, [email, requestOtp, serverInput, showServerPanel]);

  const handleVerifyOtp = useCallback(async () => {
    setErrorMessage(null);
    setSubmitting(true);
    try {
      const result = await verifyOtp(email.trim(), otpCode.trim());
      if (result.needsOnboarding && result.onboardingToken) {
        setOnboardingToken(result.onboardingToken);
        setStep('profile');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : 'Invalid verification code',
      );
    } finally {
      setSubmitting(false);
    }
  }, [email, otpCode, verifyOtp]);

  const handleCompleteProfile = useCallback(async () => {
    if (!onboardingToken) return;
    setErrorMessage(null);
    setSubmitting(true);
    try {
      await completeProfile({
        onboardingToken,
        username: username.trim(),
        displayName: displayName.trim(),
      });
    } catch (err) {
      setErrorMessage(
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : 'Unable to complete profile',
      );
    } finally {
      setSubmitting(false);
    }
  }, [completeProfile, displayName, onboardingToken, username]);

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
              Sign in with your email & 6-digit OTP
            </Text>
          </View>

          <View style={styles.card}>
            {step === 'email' ? (
              <>
                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Email Address</Text>
                  <TextInput
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="email"
                    textContentType="emailAddress"
                    placeholder="you@example.com"
                    placeholderTextColor="#64748B"
                    style={styles.input}
                  />
                  <Text style={styles.helperText}>
                    We&apos;ll email you a 6-digit verification code (no SMS fees).
                  </Text>
                </View>

                {errorMessage ? (
                  <View style={styles.errorBox}>
                    <Text style={styles.errorText}>{errorMessage}</Text>
                  </View>
                ) : null}

                <Pressable
                  onPress={() => void handleRequestOtp()}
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
                    <Text style={styles.primaryBtnText}>Send OTP</Text>
                  )}
                </Pressable>
              </>
            ) : null}

            {step === 'otp' ? (
              <>
                <Text style={styles.helperText}>
                  Enter the 6-digit verification code sent to {email.trim()}.
                </Text>

                {devOtpHint ? (
                  <View style={styles.devBanner}>
                    <Text style={styles.devBannerText}>
                      Dev OTP Code: {devOtpHint}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>6-Digit OTP</Text>
                  <TextInput
                    value={otpCode}
                    onChangeText={setOtpCode}
                    keyboardType="number-pad"
                    maxLength={6}
                    textContentType="oneTimeCode"
                    autoComplete="one-time-code"
                    placeholder="123456"
                    placeholderTextColor="#64748B"
                    style={[styles.input, styles.otpInput]}
                  />
                </View>

                {errorMessage ? (
                  <View style={styles.errorBox}>
                    <Text style={styles.errorText}>{errorMessage}</Text>
                  </View>
                ) : null}

                <Pressable
                  onPress={() => void handleVerifyOtp()}
                  disabled={submitting || otpCode.trim().length !== 6}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    submitting || otpCode.trim().length !== 6
                      ? styles.btnDisabled
                      : null,
                    pressed ? styles.pressed : null,
                  ]}
                >
                  {submitting ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primaryBtnText}>Verify & Continue</Text>
                  )}
                </Pressable>

                <View style={styles.rowActions}>
                  <Pressable
                    onPress={() => {
                      setStep('email');
                      setErrorMessage(null);
                      setDevOtpHint(null);
                    }}
                  >
                    <Text style={styles.linkText}>Change Email</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void handleRequestOtp()}
                    disabled={cooldownSeconds > 0 || submitting}
                  >
                    <Text
                      style={[
                        styles.linkText,
                        cooldownSeconds > 0 ? styles.linkDisabled : null,
                      ]}
                    >
                      {cooldownSeconds > 0
                        ? `Resend in ${cooldownSeconds}s`
                        : 'Resend OTP'}
                    </Text>
                  </Pressable>
                </View>
              </>
            ) : null}

            {step === 'profile' ? (
              <>
                <Text style={styles.helperText}>
                  Email verified! Choose your username and display name to join Elites.
                </Text>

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

                {errorMessage ? (
                  <View style={styles.errorBox}>
                    <Text style={styles.errorText}>{errorMessage}</Text>
                  </View>
                ) : null}

                <Pressable
                  onPress={() => void handleCompleteProfile()}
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
                    <Text style={styles.primaryBtnText}>Join Elites</Text>
                  )}
                </Pressable>
              </>
            ) : null}
          </View>

          <Pressable
            onPress={() => setShowServerPanel((prev) => !prev)}
            style={styles.serverToggle}
          >
            <Text style={styles.serverToggleText}>
              {showServerPanel
                ? 'Hide Backend Server Settings'
                : 'Configure Backend Server URL'}
            </Text>
          </Pressable>

          {showServerPanel ? (
            <View style={styles.serverCard}>
              <Text style={styles.label}>Elites API Server URL</Text>
              <Text style={styles.helperText}>
                Defaults to https://elites-api-production.up.railway.app. For local
                testing, use http://10.0.2.2:4000 (Android emulator) or your PC LAN
                IP (e.g. http://192.168.1.25:4000).
              </Text>
              <TextInput
                value={serverInput}
                onChangeText={setServerInput}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="https://elites-api-production.up.railway.app"
                placeholderTextColor="#64748B"
                style={styles.input}
              />
              <Pressable
                onPress={() => void handleSaveServerUrl()}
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
  otpInput: {
    letterSpacing: 6,
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
  },
  devBanner: {
    backgroundColor: '#0F294A',
    borderWidth: 1,
    borderColor: '#3B82F6',
    borderRadius: 10,
    padding: 10,
  },
  devBannerText: {
    color: '#93C5FD',
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  rowActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  linkText: {
    color: '#60A5FA',
    fontSize: 13,
    fontWeight: '600',
  },
  linkDisabled: {
    color: '#64748B',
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
