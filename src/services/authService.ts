import type { AuthChangeEvent, Session, SupabaseClient, User } from '@supabase/supabase-js';
import {
  getCurrentAppOrigin,
  getSupabaseClient,
  getSupabaseConfigStatus,
  NOVELCRAFT_REDIRECT_URLS,
  SupabaseConfigStatus,
} from './supabaseClient';

export type AuthStatus = 'unconfigured' | 'loading' | 'signed_out' | 'signed_in';

export interface AccountUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  provider: string;
  emailVerified: boolean;
  createdAt: string | null;
  lastSignInAt: string | null;
}

export interface AuthState {
  status: AuthStatus;
  user: AccountUser | null;
  session: Session | null;
  isPasswordRecovery: boolean;
  configStatus: SupabaseConfigStatus;
  lastError: string | null;
}

export interface AuthActionResult {
  ok: boolean;
  message?: string;
  error?: string;
  needsEmailVerification?: boolean;
  user?: AccountUser | null;
}

export type AuthStateListener = (state: AuthState) => void;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD_LENGTH = 8;

export function mapSupabaseUser(user: User | null | undefined): AccountUser | null {
  if (!user || !user.id) return null;
  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const appMeta = (user.app_metadata || {}) as Record<string, unknown>;

  const email = typeof user.email === 'string' ? user.email : '';
  const rawDisplayName =
    (typeof meta.display_name === 'string' && meta.display_name.trim()) ||
    (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
    (typeof meta.name === 'string' && meta.name.trim()) ||
    (email ? email.split('@')[0] : 'NovelCraft Writer');

  const avatarUrl =
    (typeof meta.avatar_url === 'string' && meta.avatar_url.trim()) ||
    (typeof meta.picture === 'string' && meta.picture.trim()) ||
    null;

  const provider =
    (typeof appMeta.provider === 'string' && appMeta.provider) ||
    (Array.isArray(user.identities) && user.identities[0]?.provider) ||
    'email';

  const emailVerified = Boolean(user.email_confirmed_at || user.confirmed_at || provider === 'google');

  return {
    id: user.id,
    email,
    displayName: rawDisplayName,
    avatarUrl,
    provider,
    emailVerified,
    createdAt: user.created_at || null,
    lastSignInAt: user.last_sign_in_at || null,
  };
}

export const OAUTH_CALLBACK_PATH = '/auth/callback';
export const OAUTH_POPUP_MESSAGE_TYPE = 'NOVELCRAFT_OAUTH_CALLBACK';
export const OAUTH_POPUP_TIMEOUT_MS = 180_000;
const OAUTH_POPUP_CLOSE_POLL_MS = 400;
const OAUTH_POPUP_CLOSE_GRACE_MS = 350;

export interface GoogleSignInOptions {
  timeoutMs?: number;
  closePollIntervalMs?: number;
  closeGraceMs?: number;
}

interface OAuthCallbackMessagePayload {
  type?: unknown;
  code?: unknown;
  error?: unknown;
  errorDescription?: unknown;
}

export function getAuthRedirectUrl(): string {
  const origin = getCurrentAppOrigin();
  if (origin) {
    return origin;
  }
  return NOVELCRAFT_REDIRECT_URLS.sharedUrl;
}

export function getOAuthPopupRedirectUrl(): string {
  const base = getAuthRedirectUrl().replace(/\/+$/, '');
  return `${base}${OAUTH_CALLBACK_PATH}`;
}

export function isRunningInsideIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function validateEmailInput(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed) return 'Please enter your email address.';
  if (!EMAIL_PATTERN.test(trimmed)) return 'Please enter a valid email address.';
  return null;
}

export function validatePasswordInput(password: string): string | null {
  if (!password) return 'Please enter a password.';
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
  }
  return null;
}

export function formatAuthError(error: unknown, fallback = 'Authentication request failed.'): string {
  const raw =
    typeof error === 'string'
      ? error
      : error && typeof error === 'object' && 'message' in error && typeof (error as any).message === 'string'
      ? (error as any).message
      : '';

  const lower = raw.toLowerCase();
  if (!raw) return fallback;
  if (lower.includes('invalid login credentials') || lower.includes('invalid credentials')) {
    return 'Incorrect email or password. Please check your credentials and try again.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Your email address has not been verified yet. Check your inbox or request a new verification link below.';
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'An account with this email already exists. Try signing in or resetting your password instead.';
  }
  if (lower.includes('password should be at least') || lower.includes('weak password')) {
    return `Please choose a stronger password (at least ${MIN_PASSWORD_LENGTH} characters).`;
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Too many attempts in a short time. Please wait a minute before trying again.';
  }
  if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) {
    return 'Google Sign-In is not enabled in your Supabase project yet. Enable Google under Supabase Auth -> Providers.';
  }
  if (lower.includes('access_denied') || lower.includes('user denied') || lower.includes('cancelled')) {
    return 'Google Sign-In was cancelled.';
  }
  if (lower.includes('code verifier') || lower.includes('pkce') || lower.includes('invalid grant')) {
    return 'Sign-in verification expired or could not be matched to this preview session. Please try again.';
  }
  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('network request failed')) {
    return 'Unable to reach Supabase right now. Your local workspace remains safe offline—try again when connected.';
  }
  return raw;
}

class AuthService {
  private state: AuthState = this.createInitialState();
  private listeners = new Set<AuthStateListener>();
  private initialized = false;
  private initPromise: Promise<AuthState> | null = null;
  private authUnsubscribe: (() => void) | null = null;
  private activeOAuthCancel: ((reason: 'cancelled' | 'superseded') => void) | null = null;

  private createInitialState(): AuthState {
    const configStatus = getSupabaseConfigStatus();
    const client = getSupabaseClient();
    const configured = Boolean(client);
    return {
      status: configured ? 'loading' : 'unconfigured',
      user: null,
      session: null,
      isPasswordRecovery: false,
      configStatus,
      lastError: configStatus.validationError,
    };
  }

  private setState(patch: Partial<AuthState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch (err) {
        console.error('[NovelCraft Auth] Listener error:', err);
      }
    }
  }

  getState(): AuthState {
    return this.state;
  }

  subscribe(listener: AuthStateListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    if (!this.initialized) {
      void this.initialize();
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  async initialize(clientOverride?: SupabaseClient | null): Promise<AuthState> {
    if (this.initialized && !clientOverride) {
      return this.state;
    }
    if (this.initPromise && !clientOverride) {
      return this.initPromise;
    }

    const run = async (): Promise<AuthState> => {
      const configStatus = getSupabaseConfigStatus();
      const client = clientOverride !== undefined ? clientOverride : getSupabaseClient();

      if (!client) {
        this.initialized = true;
        this.setState({
          status: 'unconfigured',
          user: null,
          session: null,
          isPasswordRecovery: false,
          configStatus,
          lastError: configStatus.validationError,
        });
        return this.state;
      }

      this.setState({ status: 'loading', configStatus, lastError: null });

      try {
        const { data, error } = await client.auth.getSession();
        if (error) {
          this.setState({
            status: 'signed_out',
            user: null,
            session: null,
            lastError: formatAuthError(error, 'Could not restore your session.'),
          });
        } else {
          const session = data?.session ?? null;
          const mappedUser = mapSupabaseUser(session?.user);
          this.setState({
            status: mappedUser ? 'signed_in' : 'signed_out',
            user: mappedUser,
            session,
            lastError: null,
          });
        }

        if (this.authUnsubscribe) {
          this.authUnsubscribe();
          this.authUnsubscribe = null;
        }

        const { data: listenerData } = client.auth.onAuthStateChange(
          (event: AuthChangeEvent, session: Session | null) => {
            const mappedUser = mapSupabaseUser(session?.user);
            const isRecovery = event === 'PASSWORD_RECOVERY';

            if (event === 'SIGNED_OUT') {
              this.setState({
                status: 'signed_out',
                user: null,
                session: null,
                isPasswordRecovery: false,
                lastError: null,
              });
              return;
            }

            this.setState({
              status: mappedUser ? 'signed_in' : 'signed_out',
              user: mappedUser,
              session,
              isPasswordRecovery: isRecovery ? true : event === 'USER_UPDATED' ? false : this.state.isPasswordRecovery,
              lastError: null,
            });
          }
        );

        this.authUnsubscribe = () => {
          listenerData?.subscription?.unsubscribe();
        };
        this.initialized = true;
      } catch (err) {
        this.initialized = true;
        this.setState({
          status: 'signed_out',
          user: null,
          session: null,
          lastError: formatAuthError(err, 'Could not initialize authentication.'),
        });
      }

      return this.state;
    };

    this.initPromise = run().finally(() => {
      this.initPromise = null;
    });
    return this.initPromise;
  }

  async signUpWithEmail(params: {
    email: string;
    password: string;
    displayName?: string;
  }): Promise<AuthActionResult> {
    const emailErr = validateEmailInput(params.email);
    if (emailErr) return { ok: false, error: emailErr };

    const passErr = validatePasswordInput(params.password);
    if (passErr) return { ok: false, error: passErr };

    const client = getSupabaseClient();
    if (!client) {
      return {
        ok: false,
        error: 'Cloud accounts are not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY first.',
      };
    }

    const cleanEmail = params.email.trim().toLowerCase();
    const cleanName = params.displayName?.trim() || cleanEmail.split('@')[0];

    try {
      const { data, error } = await client.auth.signUp({
        email: cleanEmail,
        password: params.password,
        options: {
          emailRedirectTo: getAuthRedirectUrl(),
          data: {
            display_name: cleanName,
            full_name: cleanName,
          },
        },
      });

      if (error) {
        return { ok: false, error: formatAuthError(error, 'Could not create account.') };
      }

      const mappedUser = mapSupabaseUser(data?.user);
      const hasSession = Boolean(data?.session && mappedUser);
      const needsEmailVerification = !hasSession;

      if (hasSession && data.session) {
        this.setState({
          status: 'signed_in',
          user: mappedUser,
          session: data.session,
          isPasswordRecovery: false,
          lastError: null,
        });
      }

      return {
        ok: true,
        user: mappedUser,
        needsEmailVerification,
        message: needsEmailVerification
          ? `Account created! Please check ${cleanEmail} and click the verification link to complete sign-in.`
          : 'Account created and signed in.',
      };
    } catch (err) {
      return { ok: false, error: formatAuthError(err, 'Could not create account.') };
    }
  }

  async signInWithEmail(params: { email: string; password: string }): Promise<AuthActionResult> {
    const emailErr = validateEmailInput(params.email);
    if (emailErr) return { ok: false, error: emailErr };
    if (!params.password) return { ok: false, error: 'Please enter your password.' };

    const client = getSupabaseClient();
    if (!client) {
      return {
        ok: false,
        error: 'Cloud accounts are not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY first.',
      };
    }

    try {
      const { data, error } = await client.auth.signInWithPassword({
        email: params.email.trim().toLowerCase(),
        password: params.password,
      });

      if (error) {
        return { ok: false, error: formatAuthError(error, 'Could not sign in.') };
      }

      const mappedUser = mapSupabaseUser(data?.user ?? data?.session?.user);
      this.setState({
        status: mappedUser ? 'signed_in' : 'signed_out',
        user: mappedUser,
        session: data?.session ?? null,
        isPasswordRecovery: false,
        lastError: null,
      });

      return {
        ok: true,
        user: mappedUser,
        message: 'Signed in successfully.',
      };
    } catch (err) {
      return { ok: false, error: formatAuthError(err, 'Could not sign in.') };
    }
  }

  cancelPendingGoogleSignIn(): void {
    if (this.activeOAuthCancel) {
      const cancel = this.activeOAuthCancel;
      this.activeOAuthCancel = null;
      cancel('cancelled');
    }
  }

  async signInWithGoogle(options?: GoogleSignInOptions): Promise<AuthActionResult> {
    const client = getSupabaseClient();
    if (!client) {
      return {
        ok: false,
        error: 'Cloud accounts are not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY first.',
      };
    }

    // Standalone / deployed browser tabs continue using the exact existing top-level redirect flow unchanged.
    if (!isRunningInsideIframe()) {
      try {
        const redirectTo = getAuthRedirectUrl();
        const { error } = await client.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo,
            queryParams: {
              access_type: 'offline',
              prompt: 'select_account',
            },
          },
        });

        if (error) {
          return { ok: false, error: formatAuthError(error, 'Could not start Google Sign-In.') };
        }

        return {
          ok: true,
          message: 'Redirecting to Google Sign-In...',
        };
      } catch (err) {
        return { ok: false, error: formatAuthError(err, 'Could not start Google Sign-In.') };
      }
    }

    return this.signInWithGooglePopupInIframe(client, options);
  }

  private async signInWithGooglePopupInIframe(
    client: SupabaseClient,
    options?: GoogleSignInOptions
  ): Promise<AuthActionResult> {
    if (typeof window === 'undefined' || typeof window.open !== 'function') {
      return {
        ok: false,
        error: 'Popup sign-in is unavailable in this environment. Please use Email & Password below.',
      };
    }

    const expectedOrigin = getCurrentAppOrigin();
    if (!expectedOrigin) {
      return {
        ok: false,
        error: 'Unable to determine the preview origin for Google Sign-In. Please use Email & Password below.',
      };
    }

    // Cancel any previous pending popup sign-in to prevent duplicate listeners or orphan popups.
    if (this.activeOAuthCancel) {
      const previousCancel = this.activeOAuthCancel;
      this.activeOAuthCancel = null;
      previousCancel('superseded');
    }

    // Open a blank popup synchronously inside the user click gesture so browsers do not block it.
    // Never open a container route here—'about:blank' makes no network request and is immediately
    // replaced with Supabase's external authorize URL.
    const width = 520;
    const height = 680;
    const screenX = typeof window.screenX === 'number' ? window.screenX : 0;
    const screenY = typeof window.screenY === 'number' ? window.screenY : 0;
    const outerWidth = typeof window.outerWidth === 'number' && window.outerWidth > 0 ? window.outerWidth : 1024;
    const outerHeight = typeof window.outerHeight === 'number' && window.outerHeight > 0 ? window.outerHeight : 768;
    const left = Math.max(0, Math.round(screenX + (outerWidth - width) / 2));
    const top = Math.max(0, Math.round(screenY + (outerHeight - height) / 2));
    const features = `width=${width},height=${height},left=${left},top=${top},popup=yes,resizable=yes,scrollbars=yes`;

    let popup: Window | null = null;
    try {
      popup = window.open('about:blank', 'novelcraft_google_oauth', features);
    } catch {
      popup = null;
    }

    if (!popup) {
      return {
        ok: false,
        error:
          'Google Sign-In popup was blocked by your browser. Please allow popups for this preview and try again, or sign in with Email & Password below.',
      };
    }

    const closePopupSafely = () => {
      try {
        if (popup && !popup.closed) {
          popup.close();
        }
      } catch {
        // ignore cross-origin or browser close restrictions
      }
    };

    let authUrl: string;
    let pkceFlowId: string | undefined;

    try {
      const redirectTo = `${expectedOrigin.replace(/\/+$/, '')}${OAUTH_CALLBACK_PATH}`;
      const { data, error } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          skipBrowserRedirect: true,
          queryParams: {
            access_type: 'offline',
            prompt: 'select_account',
          },
        },
      });

      if (error || !data?.url) {
        closePopupSafely();
        return {
          ok: false,
          error: formatAuthError(error, 'Could not start Google Sign-In.'),
        };
      }

      const parsedAuthUrl = new URL(data.url);
      if (parsedAuthUrl.protocol !== 'https:' && parsedAuthUrl.protocol !== 'http:') {
        closePopupSafely();
        return {
          ok: false,
          error: 'Invalid Google Sign-In URL returned by authentication service.',
        };
      }

      authUrl = data.url;
      const maybeFlowId = (data as { flowId?: unknown }).flowId;
      if (typeof maybeFlowId === 'string' && maybeFlowId.trim()) {
        pkceFlowId = maybeFlowId.trim();
      }
    } catch (err) {
      closePopupSafely();
      return { ok: false, error: formatAuthError(err, 'Could not start Google Sign-In.') };
    }

    const timeoutMs = Math.max(50, options?.timeoutMs ?? OAUTH_POPUP_TIMEOUT_MS);
    const closePollIntervalMs = Math.max(15, options?.closePollIntervalMs ?? OAUTH_POPUP_CLOSE_POLL_MS);
    const closeGraceMs = Math.max(0, options?.closeGraceMs ?? OAUTH_POPUP_CLOSE_GRACE_MS);

    const callbackOutcome = await new Promise<
      | { kind: 'code'; code: string }
      | { kind: 'error'; error: string }
      | { kind: 'closed' }
      | { kind: 'timeout' }
      | { kind: 'cancelled' }
      | { kind: 'superseded' }
    >((resolve) => {
      let settled = false;
      let pollTimer: ReturnType<typeof setInterval> | null = null;
      let graceTimer: ReturnType<typeof setTimeout> | null = null;
      let timeoutTimer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
          window.removeEventListener('message', handleMessage);
        }
        if (pollTimer !== null) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        if (graceTimer !== null) {
          clearTimeout(graceTimer);
          graceTimer = null;
        }
        if (timeoutTimer !== null) {
          clearTimeout(timeoutTimer);
          timeoutTimer = null;
        }
        if (this.activeOAuthCancel === cancelFlow) {
          this.activeOAuthCancel = null;
        }
      };

      const finish = (
        outcome:
          | { kind: 'code'; code: string }
          | { kind: 'error'; error: string }
          | { kind: 'closed' }
          | { kind: 'timeout' }
          | { kind: 'cancelled' }
          | { kind: 'superseded' },
        shouldClosePopup: boolean
      ) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (shouldClosePopup) {
          closePopupSafely();
        }
        resolve(outcome);
      };

      const cancelFlow = (reason: 'cancelled' | 'superseded') => {
        finish({ kind: reason }, true);
      };

      const handleMessage = (event: MessageEvent) => {
        if (settled) return;
        // Strict validation: exact same origin AND exact popup window handle.
        if (event.origin !== expectedOrigin) return;
        if (event.source !== popup) return;

        const payload = event.data as OAuthCallbackMessagePayload | null;
        if (!payload || typeof payload !== 'object' || payload.type !== OAUTH_POPUP_MESSAGE_TYPE) {
          return;
        }

        const rawError =
          typeof payload.errorDescription === 'string' && payload.errorDescription.trim()
            ? payload.errorDescription.trim()
            : typeof payload.error === 'string' && payload.error.trim()
            ? payload.error.trim()
            : '';
        if (rawError) {
          finish({ kind: 'error', error: rawError }, true);
          return;
        }

        const code = typeof payload.code === 'string' ? payload.code.trim() : '';
        if (!code) {
          finish(
            {
              kind: 'error',
              error: 'Google Sign-In returned an incomplete callback response. Please try again.',
            },
            true
          );
          return;
        }

        finish({ kind: 'code', code }, true);
      };

      this.activeOAuthCancel = cancelFlow;
      window.addEventListener('message', handleMessage);

      // Navigate popup directly to Supabase -> Google authorize URL after listener is armed.
      try {
        if (popup.location && typeof popup.location.replace === 'function') {
          popup.location.replace(authUrl);
        } else {
          popup.location.href = authUrl;
        }
        popup.focus?.();
      } catch (navErr) {
        finish(
          {
            kind: 'error',
            error: formatAuthError(navErr, 'Could not open Google Sign-In in the popup window.'),
          },
          true
        );
        return;
      }

      timeoutTimer = setTimeout(() => {
        finish({ kind: 'timeout' }, true);
      }, timeoutMs);

      pollTimer = setInterval(() => {
        if (settled) return;
        let isClosed = false;
        try {
          isClosed = Boolean(popup?.closed);
        } catch {
          isClosed = false;
        }
        if (isClosed && graceTimer === null) {
          // Brief grace period so a postMessage queued immediately before popup.close() still wins.
          graceTimer = setTimeout(() => {
            finish({ kind: 'closed' }, false);
          }, closeGraceMs);
        }
      }, closePollIntervalMs);
    });

    if (callbackOutcome.kind === 'superseded') {
      return { ok: false, error: 'A newer Google Sign-In attempt was started.' };
    }
    if (callbackOutcome.kind === 'cancelled') {
      return { ok: false, error: 'Google Sign-In was cancelled.' };
    }
    if (callbackOutcome.kind === 'timeout') {
      return { ok: false, error: 'Google Sign-In timed out. Please try again.' };
    }
    if (callbackOutcome.kind === 'closed') {
      return {
        ok: false,
        error:
          'Google Sign-In window was closed before authentication completed. Please try again or sign in with Email & Password below.',
      };
    }
    if (callbackOutcome.kind === 'error') {
      return {
        ok: false,
        error: formatAuthError(callbackOutcome.error, 'Google Sign-In could not be completed.'),
      };
    }

    // Complete PKCE token exchange INSIDE the iframe so the iframe's partitioned localStorage
    // PKCE code_verifier is used and the resulting session stays in the preview's own partition.
    try {
      const { data, error } = await client.auth.exchangeCodeForSession(
        callbackOutcome.code,
        pkceFlowId ? ({ flowId: pkceFlowId } as any) : undefined
      );

      if (error) {
        return {
          ok: false,
          error: formatAuthError(error, 'Could not complete Google Sign-In.'),
        };
      }

      const session = data?.session ?? null;
      const mappedUser = mapSupabaseUser(data?.user ?? session?.user);
      if (mappedUser) {
        this.setState({
          status: 'signed_in',
          user: mappedUser,
          session,
          isPasswordRecovery: false,
          lastError: null,
        });
      }

      return {
        ok: true,
        user: mappedUser,
        message: 'Signed in with Google.',
      };
    } catch (err) {
      return {
        ok: false,
        error: formatAuthError(err, 'Could not complete Google Sign-In.'),
      };
    }
  }

  async sendPasswordResetEmail(email: string): Promise<AuthActionResult> {
    const emailErr = validateEmailInput(email);
    if (emailErr) return { ok: false, error: emailErr };

    const client = getSupabaseClient();
    if (!client) {
      return {
        ok: false,
        error: 'Cloud accounts are not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY first.',
      };
    }

    try {
      const { error } = await client.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
        redirectTo: getAuthRedirectUrl(),
      });
      if (error) {
        return { ok: false, error: formatAuthError(error, 'Could not send password reset email.') };
      }
      return {
        ok: true,
        message: `Password reset instructions have been sent to ${email.trim().toLowerCase()}.`,
      };
    } catch (err) {
      return { ok: false, error: formatAuthError(err, 'Could not send password reset email.') };
    }
  }

  async updatePassword(newPassword: string): Promise<AuthActionResult> {
    const passErr = validatePasswordInput(newPassword);
    if (passErr) return { ok: false, error: passErr };

    const client = getSupabaseClient();
    if (!client) {
      return { ok: false, error: 'Cloud accounts are not configured yet.' };
    }

    try {
      const { data, error } = await client.auth.updateUser({ password: newPassword });
      if (error) {
        return { ok: false, error: formatAuthError(error, 'Could not update password.') };
      }
      const mappedUser = mapSupabaseUser(data?.user);
      this.setState({
        user: mappedUser ?? this.state.user,
        isPasswordRecovery: false,
        lastError: null,
      });
      return {
        ok: true,
        user: mappedUser ?? this.state.user,
        message: 'Your password has been updated.',
      };
    } catch (err) {
      return { ok: false, error: formatAuthError(err, 'Could not update password.') };
    }
  }

  async resendVerificationEmail(email: string): Promise<AuthActionResult> {
    const emailErr = validateEmailInput(email);
    if (emailErr) return { ok: false, error: emailErr };

    const client = getSupabaseClient();
    if (!client) {
      return { ok: false, error: 'Cloud accounts are not configured yet.' };
    }

    try {
      const { error } = await client.auth.resend({
        type: 'signup',
        email: email.trim().toLowerCase(),
        options: {
          emailRedirectTo: getAuthRedirectUrl(),
        },
      });
      if (error) {
        return { ok: false, error: formatAuthError(error, 'Could not resend verification email.') };
      }
      return {
        ok: true,
        message: `Verification email resent to ${email.trim().toLowerCase()}.`,
      };
    } catch (err) {
      return { ok: false, error: formatAuthError(err, 'Could not resend verification email.') };
    }
  }

  async updateDisplayName(displayName: string): Promise<AuthActionResult> {
    const clean = displayName.trim();
    if (!clean) {
      return { ok: false, error: 'Display name cannot be empty.' };
    }
    if (clean.length > 80) {
      return { ok: false, error: 'Display name must be 80 characters or fewer.' };
    }

    const client = getSupabaseClient();
    if (!client) {
      return { ok: false, error: 'Cloud accounts are not configured yet.' };
    }

    try {
      const { data, error } = await client.auth.updateUser({
        data: {
          display_name: clean,
          full_name: clean,
        },
      });
      if (error) {
        return { ok: false, error: formatAuthError(error, 'Could not update display name.') };
      }
      const mappedUser = mapSupabaseUser(data?.user);
      this.setState({
        user: mappedUser ?? this.state.user,
        lastError: null,
      });
      return {
        ok: true,
        user: mappedUser ?? this.state.user,
        message: 'Display name updated.',
      };
    } catch (err) {
      return { ok: false, error: formatAuthError(err, 'Could not update display name.') };
    }
  }

  /**
   * Signs out the current Supabase session without touching local IndexedDB
   * books, characters, assets, or LocalStorage preferences.
   */
  async signOut(): Promise<AuthActionResult> {
    const client = getSupabaseClient();
    if (!client) {
      this.setState({
        status: 'unconfigured',
        user: null,
        session: null,
        isPasswordRecovery: false,
      });
      return { ok: true, message: 'Signed out.' };
    }

    try {
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) {
        return { ok: false, error: formatAuthError(error, 'Could not sign out cleanly.') };
      }
      this.setState({
        status: 'signed_out',
        user: null,
        session: null,
        isPasswordRecovery: false,
        lastError: null,
      });
      return {
        ok: true,
        message: 'Signed out. Your local books and assets remain safely stored on this device.',
      };
    } catch (err) {
      return { ok: false, error: formatAuthError(err, 'Could not sign out cleanly.') };
    }
  }

  clearPasswordRecoveryFlag(): void {
    if (this.state.isPasswordRecovery) {
      this.setState({ isPasswordRecovery: false });
    }
  }

  resetForTest(): void {
    this.cancelPendingGoogleSignIn();
    if (this.authUnsubscribe) {
      this.authUnsubscribe();
      this.authUnsubscribe = null;
    }
    this.initialized = false;
    this.initPromise = null;
    this.listeners.clear();
    this.state = this.createInitialState();
  }
}

export const authService = new AuthService();
