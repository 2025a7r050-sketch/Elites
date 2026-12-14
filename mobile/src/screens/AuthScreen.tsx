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
import {
  GoogleSignin,
  isCancelledResponse,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from '@react-native-google-signin/google-signin';
import {
  getGoogleWebClientId,
  getServerUrl,
  setGoogleWebClientId,
  setServerUrl,
} from '../config/serverConfig';
import { useAuth } from '../context/AuthContext';
import { ApiClientError } from '../services/apiClient';

type AuthStep = 'email' | 'otp' | 'profile';

export function AuthScreen() {
  const { requestOtp, verifyOtp, completeProfile, signInWithGoogle } = useAuth();
  const [step, setStep] = useState<AuthStep>('email');
  const [email, setEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [onboardingToken, setOnboardingToken] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [serverInput, setServerInput] = useState('');
  const [googleClientIdInput, setGoogleClientIdInput] = useState('');
  const [configuredGoogleClientId, setConfiguredGoogleClientId] = useState('');
  const [showServerPanel, setShowServerPanel] = useState(false);
  const [serverStatus, setServerStatus] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);

  const isBusy = submitting || googleSubmitting;

  useEffect(() => {
    void getServerUrl().then(setServerInput);
    void getGoogleWebClientId().then((id) => {
      setGoogleClientIdInput(id);
      setConfiguredGoogleClientId(id);
    });
  }, []);

  useEffect(() => {
    if (configuredGoogleClientId) {
      GoogleSignin.configure({ webClientId: configuredGoogleClientId });
    }
  }, [configuredGoogleClientId]);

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
      const savedUrl = await setServerUrl(serverInput);
      setServerInput(savedUrl);
      const savedGoogleClientId = await setGoogleWebClientId(googleClientIdInput);
      setGoogleClientIdInput(savedGoogleClientId);
      setConfiguredGoogleClientId(savedGoogleClientId);
      if (savedGoogleClientId) {
        GoogleSignin.configure({ webClientId: savedGoogleClientId });
      }
      const res = await fetch(`${savedUrl}/health/live`);
      if (res.ok) {
        setServerStatus(
          savedGoogleClientId
            ? 'Connected to Elites backend (Google Sign-In configured)'
            : 'Connected to Elites backend',
        );
      } else {
        setServerStatus(`Saved, but health check returned ${res.status}`);
      }
    } catch (err) {
      setServerStatus(
        err instanceof Error ? err.message : 'Unable to save settings or reach server URL',
      );
    }
  }, [googleClientIdInput, serverInput]);

  const handleGoogleSignIn = useCallback(async () => {
    if (isBusy) return;
    setErrorMessage(null);
    setGoogleSubmitting(true);
    try {
      let activeWebClientId = configuredGoogleClientId;
      if (showServerPanel) {
        if (serverInput.trim()) {
          const savedUrl = await setServerUrl(serverInput);
          setServerInput(savedUrl);
        }
        activeWebClientId = await setGoogleWebClientId(googleClientIdInput);
        setGoogleClientIdInput(activeWebClientId);
        setConfiguredGoogleClientId(activeWebClientId);
      } else if (!activeWebClientId) {
        activeWebClientId = await getGoogleWebClientId();
        if (activeWebClientId) {
          setConfiguredGoogleClientId(activeWebClientId);
        }
      }

      if (!activeWebClientId) {
        setErrorMessage(
          'Google Sign-In is not configured yet. Expand "Configure Server & Google Auth" below to set your Google Web Client ID, or bake EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID into the build.',
        );
        return;
      }

      GoogleSignin.configure({ webClientId: activeWebClientId });
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const response = await GoogleSignin.signIn();

      if (isCancelledResponse(response) || !isSuccessResponse(response)) {
        return;
      }

      const idToken = response.data.idToken;
      if (!idToken) {
        setErrorMessage(
          'Google did not return an ID token. Verify your Google Web Client ID configuration.',
        );
        return;
      }

      await signInWithGoogle(idToken);
    } catch (err) {
      if (isErrorWithCode(err)) {
        if (err.code === statusCodes.SIGN_IN_CANCELLED) {
          return;
        }
        if (err.code === statusCodes.IN_PROGRESS) {
          setErrorMessage('Google Sign-In is already in progress.');
          return;
        }
        if (err.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
          setErrorMessage(
            'Google Play Services is unavailable or outdated on this device.',
          );
          return;
        }
        if (err.code === '10') {
          setErrorMessage(
            'Google Sign-In configuration error (DEVELOPER_ERROR). Verify your Android OAuth SHA-1 fingerprint and Google Web Client ID.',
          );
          return;
        }
      }

      setErrorMessage(
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : 'Unable to sign in with Google',
      );
    } finally {
      setGoogleSubmitting(false);
    }
  }, [
    configuredGoogleClientId,
    googleClientIdInput,
    isBusy,
    serverInput,
    showServerPanel,
    signInWithGoogle,
  ]);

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
              Sign in with Google or email OTP
            </Text>
          </View>

          <View style={styles.card}>
            {step === 'email' ? (
              <>
                <Pressable
                  onPress={() => void handleGoogleSignIn()}
                  disabled={isBusy}
                  style={({ pressed }) => [
                    styles.googleBtn,
                    isBusy ? styles.btnDisabled : null,
                    pressed ? styles.pressed : null,
                  ]}
                >
                  {googleSubmitting ? (
                    <ActivityIndicator color="#0F172A" />
                  ) : (
                    <View style={styles.googleBtnContent}>
                      <View style={styles.googleBadge}>
                        <Text style={styles.googleBadgeText}>G</Text>
                      </View>
                      <Text style={styles.googleBtnText}>Continue with Google</Text>
                    </View>
                  )}
                </Pressable>

                <View style={styles.dividerRow}>
                  <View style={styles.dividerLine} />
                  <Text style={styles.dividerText}>or</Text>
                  <View style={styles.dividerLine} />
                </View>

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
                  disabled={isBusy}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    isBusy ? styles.btnDisabled : null,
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
                ? 'Hide Server & Google Auth Settings'
                : 'Configure Server & Google Auth'}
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

              <Text style={styles.label}>Google Web Client ID (Optional)</Text>
              <Text style={styles.helperText}>
                Required for native Android Google Sign-In if not baked via
                EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID. Use the Web application OAuth Client
                ID from Google Cloud Console.
              </Text>
              <TextInput
                value={googleClientIdInput}
                onChangeText={setGoogleClientIdInput}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="1234567890-abcdef.apps.googleusercontent.com"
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
  googleBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleBtnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  googleBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleBadgeText: {
    color: '#2563EB',
    fontSize: 13,
    fontWeight: '800',
  },
  googleBtnText: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '700',
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 2,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#334155',
  },
  dividerText: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '600',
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
