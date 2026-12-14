import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Mail,
  Lock,
  User,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  LogOut,
  RefreshCw,
  KeyRound,
  Cloud,
  CloudOff,
  Copy,
  Check,
  Edit3,
  ArrowLeft,
  History,
} from 'lucide-react';
import {
  AuthState,
  authService,
  isRunningInsideIframe,
  MIN_PASSWORD_LENGTH,
} from '../../services/authService';

import {
  CloudSyncStatusSnapshot,
  getSyncStatusDisplay,
} from '../../services/cloudSyncEngine';

interface AccountModalProps {
  authState: AuthState;
  syncStatus?: CloudSyncStatusSnapshot;
  onClose: () => void;
  onOpenMigrationModal?: () => void;
  onOpenConflictModal?: () => void;
  onOpenSnapshotsModal?: () => void;
  onSyncNow?: () => Promise<void> | void;
}

type AuthFormMode = 'signin' | 'signup' | 'reset';

const GoogleMark: React.FC = () => (
  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M12 10.2v3.9h5.5c-.24 1.25-.95 2.31-2.02 3.02l3.27 2.54c1.9-1.75 3-4.33 3-7.4 0-.71-.06-1.4-.18-2.06H12z"
    />
    <path
      fill="#34A853"
      d="M12 22c2.7 0 4.97-.9 6.62-2.44l-3.27-2.54c-.9.6-2.06.96-3.35.96-2.58 0-4.76-1.74-5.54-4.08H3.08v2.62A10 10 0 0 0 12 22z"
    />
    <path
      fill="#4A90E2"
      d="M6.46 13.9a5.98 5.98 0 0 1 0-3.8V7.48H3.08a10 10 0 0 0 0 9.04l3.38-2.62z"
    />
    <path
      fill="#FBBC05"
      d="M12 6.02c1.47 0 2.79.5 3.83 1.5l2.87-2.87C16.96 3.03 14.7 2 12 2a10 10 0 0 0-8.92 5.48l3.38 2.62C7.24 7.76 9.42 6.02 12 6.02z"
    />
  </svg>
);

export const AccountModal: React.FC<AccountModalProps> = ({
  authState,
  syncStatus,
  onClose,
  onOpenMigrationModal,
  onOpenConflictModal,
  onOpenSnapshotsModal,
  onSyncNow,
}) => {
  const [mode, setMode] = useState<AuthFormMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  const [isEditingName, setIsEditingName] = useState(false);
  const [editNameValue, setEditNameValue] = useState(authState.user?.displayName || '');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGooglePopupWaiting, setIsGooglePopupWaiting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const inIframe = isRunningInsideIframe();

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setEditNameValue(authState.user?.displayName || '');
  }, [authState.user?.displayName]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const clearFeedback = () => {
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
    } catch {
      // clipboard may be blocked in restricted contexts
    }
  };

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setIsSubmitting(true);
    const result = await authService.signInWithEmail({ email, password });
    setIsSubmitting(false);
    if (!result.ok) {
      setErrorMessage(result.error || 'Unable to sign in.');
      if ((result.error || '').toLowerCase().includes('not been verified')) {
        setPendingVerificationEmail(email.trim().toLowerCase());
      }
      return;
    }
    setPassword('');
    setPendingVerificationEmail(null);
    setSuccessMessage(result.message || 'Signed in successfully.');
  };

  const handleEmailSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (password !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }
    setIsSubmitting(true);
    const result = await authService.signUpWithEmail({
      email,
      password,
      displayName,
    });
    setIsSubmitting(false);
    if (!result.ok) {
      setErrorMessage(result.error || 'Unable to create account.');
      return;
    }
    setPassword('');
    setConfirmPassword('');
    if (result.needsEmailVerification) {
      setPendingVerificationEmail(email.trim().toLowerCase());
    }
    setSuccessMessage(result.message || 'Account created.');
  };

  const handleGoogleSignIn = async () => {
    clearFeedback();
    setIsSubmitting(true);
    if (inIframe) {
      setIsGooglePopupWaiting(true);
    }
    const result = await authService.signInWithGoogle();
    if (!isMountedRef.current) return;
    setIsGooglePopupWaiting(false);
    setIsSubmitting(false);
    if (!result.ok) {
      setErrorMessage(result.error || 'Unable to complete Google Sign-In.');
      return;
    }
    setSuccessMessage(result.message || (inIframe ? 'Signed in with Google.' : 'Redirecting to Google...'));
  };

  const handleCancelGooglePopup = () => {
    authService.cancelPendingGoogleSignIn();
  };

  const handlePasswordResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setIsSubmitting(true);
    const result = await authService.sendPasswordResetEmail(email);
    setIsSubmitting(false);
    if (!result.ok) {
      setErrorMessage(result.error || 'Unable to send password reset link.');
      return;
    }
    setSuccessMessage(result.message || 'Password reset email sent.');
  };

  const handleCompletePasswordRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setErrorMessage(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }
    setIsSubmitting(true);
    const result = await authService.updatePassword(newPassword);
    setIsSubmitting(false);
    if (!result.ok) {
      setErrorMessage(result.error || 'Unable to update password.');
      return;
    }
    setNewPassword('');
    setConfirmNewPassword('');
    setSuccessMessage(result.message || 'Password updated successfully.');
  };

  const handleResendVerification = async (targetEmail: string) => {
    clearFeedback();
    setIsSubmitting(true);
    const result = await authService.resendVerificationEmail(targetEmail);
    setIsSubmitting(false);
    if (!result.ok) {
      setErrorMessage(result.error || 'Could not resend verification email.');
      return;
    }
    setSuccessMessage(result.message || 'Verification email sent.');
  };

  const handleSaveDisplayName = async () => {
    clearFeedback();
    setIsSubmitting(true);
    const result = await authService.updateDisplayName(editNameValue);
    setIsSubmitting(false);
    if (!result.ok) {
      setErrorMessage(result.error || 'Could not update display name.');
      return;
    }
    setIsEditingName(false);
    setSuccessMessage(result.message || 'Display name updated.');
  };

  const handleSignOut = async () => {
    clearFeedback();
    setIsSubmitting(true);
    const result = await authService.signOut();
    setIsSubmitting(false);
    if (!result.ok) {
      setErrorMessage(result.error || 'Could not sign out.');
      return;
    }
    setSuccessMessage(result.message || 'Signed out.');
  };

  const user = authState.user;
  const userInitials = (user?.displayName || user?.email || 'NC')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="novelcraft-account-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-950/80 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              {authState.status === 'signed_in' ? (
                <Cloud className="w-5 h-5" />
              ) : authState.status === 'unconfigured' ? (
                <CloudOff className="w-5 h-5 text-slate-400" />
              ) : (
                <User className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2
                id="novelcraft-account-modal-title"
                className="text-base font-semibold text-slate-100"
              >
                {authState.isPasswordRecovery
                  ? 'Set New Password'
                  : authState.status === 'signed_in'
                  ? 'Personal Account'
                  : authState.status === 'unconfigured'
                  ? 'Cloud Account Setup'
                  : 'Sign In to NovelCraft'}
              </h2>
              <p className="text-xs text-slate-400">
                {authState.status === 'signed_in'
                  ? 'Connected for cross-device workspace sync'
                  : authState.status === 'unconfigured'
                  ? 'Currently running in local-only browser mode'
                  : 'Sync your books, characters, scenes, and assets across devices'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label="Close account modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-4">
          {/* Alerts */}
          {(errorMessage || authState.lastError) && (
            <div className="p-3.5 rounded-xl bg-red-950/70 border border-red-800/80 text-red-200 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div className="space-y-1.5 flex-1">
                <p className="leading-relaxed">{errorMessage || authState.lastError}</p>
                {pendingVerificationEmail && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => handleResendVerification(pendingVerificationEmail)}
                    className="text-amber-300 hover:text-amber-200 underline font-medium cursor-pointer"
                  >
                    Resend verification email to {pendingVerificationEmail}
                  </button>
                )}
              </div>
            </div>
          )}

          {successMessage && (
            <div className="p-3.5 rounded-xl bg-emerald-950/70 border border-emerald-800/80 text-emerald-200 text-xs flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div className="space-y-1.5 flex-1">
                <p className="leading-relaxed">{successMessage}</p>
                {pendingVerificationEmail && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => handleResendVerification(pendingVerificationEmail)}
                    className="text-emerald-300 hover:text-emerald-100 underline font-medium cursor-pointer"
                  >
                    Did not receive it? Resend verification email
                  </button>
                )}
              </div>
            </div>
          )}

          {/* STATE 1: Loading */}
          {authState.status === 'loading' && (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-slate-400 text-sm">
              <RefreshCw className="w-6 h-6 animate-spin text-amber-400" />
              <span>Checking account session...</span>
            </div>
          )}

          {/* STATE 2: Password Recovery */}
          {authState.status !== 'loading' && authState.isPasswordRecovery && (
            <form onSubmit={handleCompletePasswordRecovery} className="space-y-4">
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs leading-relaxed">
                You followed a password recovery link. Enter a new password (at least{' '}
                {MIN_PASSWORD_LENGTH} characters) to finish securing your account.
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">New Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                    required
                    minLength={MIN_PASSWORD_LENGTH}
                    className="w-full pl-9 pr-10 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Confirm New Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="Re-enter your new password"
                    required
                    minLength={MIN_PASSWORD_LENGTH}
                    className="w-full pl-9 pr-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 py-2.5 px-4 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-sm rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-2"
                >
                  {isSubmitting ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <KeyRound className="w-4 h-4" />
                  )}
                  <span>Save New Password</span>
                </button>
                <button
                  type="button"
                  onClick={() => authService.clearPasswordRecoveryFlag()}
                  className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* STATE 3: Supabase Not Configured Yet */}
          {authState.status === 'unconfigured' && !authState.isPasswordRecovery && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <div className="flex items-center gap-2 text-amber-300 text-sm font-medium">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Local-Only Mode Active</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Your books, stories, characters, outfits, and scene assets are safely stored in
                  this browser&apos;s IndexedDB. To enable personal accounts and cross-device cloud
                  sync, connect your Supabase project with these public client variables:
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                  1. Required Environment Variables
                </p>
                {(['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'] as const).map((envKey) => (
                  <div
                    key={envKey}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800"
                  >
                    <code className="text-xs text-amber-300 font-mono">{envKey}</code>
                    <button
                      type="button"
                      onClick={() => handleCopy(envKey, envKey)}
                      className="text-xs text-slate-400 hover:text-slate-200 flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === envKey ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="text-emerald-400">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                ))}
                <p className="text-[11px] text-slate-500">
                  Use only your Supabase Project URL and public anon/publishable key. Never put{' '}
                  <code className="text-slate-400">service_role</code> keys in client variables.
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                  2. Supabase Auth Redirect URLs
                </p>
                {[
                  { label: 'Development App URL', value: authState.configStatus.redirectUrls.devUrl },
                  { label: 'Shared App URL', value: authState.configStatus.redirectUrls.sharedUrl },
                  { label: 'Local Dev URL', value: authState.configStatus.redirectUrls.localUrl },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-[10px] text-slate-500">{item.label}</p>
                      <p className="text-xs text-slate-300 font-mono truncate">{item.value}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(item.label, item.value)}
                      className="shrink-0 p-1.5 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer"
                      title={`Copy ${item.label}`}
                    >
                      {copiedKey === item.label ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                ))}
              </div>

              {onOpenSnapshotsModal && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSnapshotsModal();
                  }}
                  className="w-full py-2.5 px-3 bg-slate-950 hover:bg-slate-800 text-amber-300 border border-slate-800 text-xs font-semibold rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Manage Local Recovery Snapshots</span>
                </button>
              )}
            </div>
          )}

          {/* STATE 4: Signed Out (Sign In / Create Account / Reset Password) */}
          {authState.status === 'signed_out' && !authState.isPasswordRecovery && (
            <div className="space-y-4">
              {mode !== 'reset' && (
                <>
                  {/* Mode Toggle */}
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-950 rounded-xl border border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('signin');
                        clearFeedback();
                      }}
                      className={`py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                        mode === 'signin'
                          ? 'bg-amber-500 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('signup');
                        clearFeedback();
                      }}
                      className={`py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                        mode === 'signup'
                          ? 'bg-amber-500 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Create Account
                    </button>
                  </div>

                  {/* Google Sign-In */}
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={handleGoogleSignIn}
                      className="w-full py-2.5 px-4 bg-slate-100 hover:bg-white disabled:opacity-60 text-slate-900 font-semibold text-sm rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-2.5 shadow-sm"
                    >
                      {isGooglePopupWaiting ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin text-slate-700" />
                          <span>Complete sign-in in Google popup…</span>
                        </>
                      ) : (
                        <>
                          <GoogleMark />
                          <span>Continue with Google</span>
                        </>
                      )}
                    </button>
                    {inIframe && isGooglePopupWaiting && (
                      <div className="flex items-center justify-center gap-2 text-[11px] text-slate-400">
                        <span>Finish signing in via the popup window.</span>
                        <button
                          type="button"
                          onClick={handleCancelGooglePopup}
                          className="text-amber-400 hover:text-amber-300 underline cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                    {inIframe && !isGooglePopupWaiting && (
                      <p className="text-[11px] text-slate-500 text-center">
                        In preview mode, Google Sign-In opens in a secure popup window. If popups
                        are blocked, allow popups for this preview or use Email &amp; Password below.
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-[11px] text-slate-500">
                    <div className="h-px flex-1 bg-slate-800" />
                    <span>or continue with email</span>
                    <div className="h-px flex-1 bg-slate-800" />
                  </div>
                </>
              )}

              {/* Sign In Form */}
              {mode === 'signin' && (
                <form onSubmit={handleEmailSignIn} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-300">
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        autoComplete="email"
                        required
                        className="w-full pl-9 pr-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-medium text-slate-300">Password</label>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('reset');
                          clearFeedback();
                        }}
                        className="text-xs text-amber-400 hover:text-amber-300 cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        autoComplete="current-password"
                        required
                        className="w-full pl-9 pr-10 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full py-2.5 px-4 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-sm rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-2"
                  >
                    {isSubmitting && <RefreshCw className="w-4 h-4 animate-spin" />}
                    <span>Sign In</span>
                  </button>
                </form>
              )}

              {/* Sign Up Form */}
              {mode === 'signup' && (
                <form onSubmit={handleEmailSignUp} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-300">
                      Display Name (optional)
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="How your account appears"
                        autoComplete="name"
                        maxLength={80}
                        className="w-full pl-9 pr-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-300">
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        autoComplete="email"
                        required
                        className="w-full pl-9 pr-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-300">Password</label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                        autoComplete="new-password"
                        required
                        minLength={MIN_PASSWORD_LENGTH}
                        className="w-full pl-9 pr-10 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-300">
                      Confirm Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter your password"
                        autoComplete="new-password"
                        required
                        minLength={MIN_PASSWORD_LENGTH}
                        className="w-full pl-9 pr-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full py-2.5 px-4 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-sm rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-2"
                  >
                    {isSubmitting && <RefreshCw className="w-4 h-4 animate-spin" />}
                    <span>Create Personal Account</span>
                  </button>
                </form>
              )}

              {/* Reset Password Form */}
              {mode === 'reset' && (
                <form onSubmit={handlePasswordResetRequest} className="space-y-3.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('signin');
                      clearFeedback();
                    }}
                    className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to Sign In</span>
                  </button>

                  <p className="text-xs text-slate-400 leading-relaxed">
                    Enter your account email and we will send you a secure password reset link.
                  </p>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-300">
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        autoComplete="email"
                        required
                        className="w-full pl-9 pr-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full py-2.5 px-4 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-sm rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-2"
                  >
                    {isSubmitting ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <KeyRound className="w-4 h-4" />
                    )}
                    <span>Send Password Reset Link</span>
                  </button>
                </form>
              )}

              {/* Non-destructive safety assurance */}
              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 flex items-start gap-2.5 text-[11px] text-slate-400">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  Signing in never deletes or overwrites your existing local books, stories, or
                  assets. You will review your workspace before any cloud sync occurs.
                </span>
              </div>
            </div>
          )}

          {/* STATE 5: Signed In */}
          {authState.status === 'signed_in' && user && !authState.isPasswordRecovery && (
            <div className="space-y-4">
              {/* Profile Card */}
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex items-start gap-3.5">
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.displayName}
                    className="w-12 h-12 rounded-xl object-cover border border-slate-700 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-300 font-bold text-base shrink-0">
                    {userInitials || 'NC'}
                  </div>
                )}

                <div className="flex-1 min-w-0 space-y-1.5">
                  {isEditingName ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={editNameValue}
                        onChange={(e) => setEditNameValue(e.target.value)}
                        maxLength={80}
                        className="flex-1 px-2.5 py-1 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-amber-500"
                      />
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={handleSaveDisplayName}
                        className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-lg cursor-pointer"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditingName(false);
                          setEditNameValue(user.displayName);
                        }}
                        className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-slate-100 truncate">
                        {user.displayName}
                      </p>
                      <button
                        type="button"
                        onClick={() => setIsEditingName(true)}
                        className="p-1 rounded text-slate-500 hover:text-slate-200 hover:bg-slate-800 cursor-pointer"
                        title="Edit display name"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <p className="text-xs text-slate-400 truncate">{user.email}</p>

                  <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 capitalize">
                      {user.provider === 'google' ? 'Google Sign-In' : 'Email Account'}
                    </span>
                    {user.emailVerified ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        <CheckCircle2 className="w-3 h-3" />
                        Verified
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        Unverified
                        {user.email && (
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => handleResendVerification(user.email)}
                            className="underline hover:text-amber-200 cursor-pointer"
                          >
                            Resend
                          </button>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Workspace Sync Readiness & Live Controls */}
              <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-200">Cross-Device Cloud Sync</span>
                  <span
                    className={`font-medium ${
                      syncStatus?.status === 'conflict' || syncStatus?.status === 'pending'
                        ? 'text-amber-400'
                        : syncStatus?.status === 'error'
                        ? 'text-red-400'
                        : syncStatus?.status === 'offline'
                        ? 'text-slate-400'
                        : syncStatus?.status === 'syncing'
                        ? 'text-sky-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    {syncStatus ? getSyncStatusDisplay(syncStatus).label : 'Ready'}
                  </span>
                </div>
                {syncStatus?.lastSyncAt && (
                  <p className="text-[11px] text-slate-500">
                    Last synced: {new Date(syncStatus.lastSyncAt).toLocaleString()}
                  </p>
                )}
                <div className="flex flex-wrap gap-2 pt-0.5">
                  {onSyncNow && syncStatus?.status !== 'needs_migration' && (
                    <button
                      type="button"
                      disabled={syncStatus?.status === 'syncing' || !syncStatus?.isOnline}
                      onClick={() => void onSyncNow()}
                      className="flex-1 py-2 px-3 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 text-emerald-300 border border-emerald-500/30 text-xs font-semibold rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          syncStatus?.status === 'syncing' ? 'animate-spin' : ''
                        }`}
                      />
                      <span>{syncStatus?.status === 'syncing' ? 'Syncing...' : 'Sync Now'}</span>
                    </button>
                  )}

                  {onOpenConflictModal && (syncStatus?.conflictCount || 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenConflictModal();
                      }}
                      className="flex-1 py-2 px-3 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>Resolve Conflicts ({syncStatus?.conflictCount})</span>
                    </button>
                  )}

                  {onOpenSnapshotsModal && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSnapshotsModal();
                      }}
                      className="w-full py-2 px-3 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 text-xs font-semibold rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <History className="w-3.5 h-3.5 text-amber-400" />
                      <span>Workspace Recovery Snapshots</span>
                    </button>
                  )}

                  {onOpenMigrationModal && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenMigrationModal();
                      }}
                      className="w-full py-2 px-3 bg-slate-900 hover:bg-slate-800 text-amber-300 border border-slate-700 text-xs font-semibold rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <Cloud className="w-3.5 h-3.5" />
                      <span>Cloud Workspace Migration &amp; Verification</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-between gap-3 pt-1">
                {user.provider !== 'google' && user.email ? (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={async () => {
                      clearFeedback();
                      setIsSubmitting(true);
                      const res = await authService.sendPasswordResetEmail(user.email);
                      setIsSubmitting(false);
                      if (res.ok) setSuccessMessage(res.message || 'Reset email sent.');
                      else setErrorMessage(res.error || 'Could not send reset email.');
                    }}
                    className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-medium rounded-xl transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                    <span>Reset Password</span>
                  </button>
                ) : (
                  <div />
                )}

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleSignOut}
                  className="px-4 py-2 bg-red-950/70 hover:bg-red-900/80 disabled:opacity-50 text-red-200 border border-red-800/80 text-xs font-semibold rounded-xl transition-colors cursor-pointer flex items-center gap-1.5"
                >
                  {isSubmitting ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <LogOut className="w-3.5 h-3.5" />
                  )}
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
