import assert from 'node:assert/strict';
import type { AuthChangeEvent, Session, SupabaseClient, User } from '@supabase/supabase-js';
import {
  getSupabaseConfigStatus,
  isLikelyServiceRoleKey,
  NOVELCRAFT_REDIRECT_URLS,
  resetSupabaseClientForTest,
  setSupabaseClientForTest,
  setSupabaseEnvForTest,
} from '../src/services/supabaseClient';
import {
  authService,
  formatAuthError,
  mapSupabaseUser,
  OAUTH_CALLBACK_PATH,
  OAUTH_POPUP_MESSAGE_TYPE,
  validateEmailInput,
  validatePasswordInput,
} from '../src/services/authService';

interface TestCase {
  name: string;
  run: () => Promise<void> | void;
}

const tests: TestCase[] = [];
function test(name: string, run: () => Promise<void> | void) {
  tests.push({ name, run });
}

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.signature_placeholder`;
}

function makeFakeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'user-1111-2222',
    aud: 'authenticated',
    role: 'authenticated',
    email: 'writer@example.com',
    email_confirmed_at: '2026-12-09T10:00:00Z',
    phone: '',
    confirmed_at: '2026-12-09T10:00:00Z',
    last_sign_in_at: '2026-12-09T11:00:00Z',
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: { display_name: 'Story Writer', full_name: 'Story Writer' },
    identities: [],
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-09T11:00:00Z',
    ...overrides,
  } as User;
}

function makeFakeSession(user: User): Session {
  return {
    access_token: 'access-token-test',
    refresh_token: 'refresh-token-test',
    expires_in: 3600,
    token_type: 'bearer',
    user,
  } as Session;
}

interface MockAuthHarness {
  client: SupabaseClient;
  calls: Record<string, any[]>;
  emitAuthChange: (event: AuthChangeEvent, session: Session | null) => void;
  setHandlers: (overrides: Partial<MockAuthHandlers>) => void;
}

interface MockAuthHandlers {
  getSession: () => Promise<{ data: { session: Session | null }; error: any }>;
  signUp: (args: any) => Promise<{ data: { user: User | null; session: Session | null }; error: any }>;
  signInWithPassword: (args: any) => Promise<{ data: { user: User | null; session: Session | null }; error: any }>;
  signInWithOAuth: (args: any) => Promise<{ data: { provider: string; url: string; flowId?: string }; error: any }>;
  exchangeCodeForSession: (
    code: string,
    options?: any
  ) => Promise<{ data: { user: User | null; session: Session | null }; error: any }>;
  resetPasswordForEmail: (email: string, options: any) => Promise<{ data: {}; error: any }>;
  updateUser: (attrs: any) => Promise<{ data: { user: User | null }; error: any }>;
  resend: (args: any) => Promise<{ data: {}; error: any }>;
  signOut: (opts?: any) => Promise<{ error: any }>;
}

function createMockSupabaseAuth(initialSession: Session | null = null): MockAuthHarness {
  const calls: Record<string, any[]> = {
    getSession: [],
    signUp: [],
    signInWithPassword: [],
    signInWithOAuth: [],
    exchangeCodeForSession: [],
    resetPasswordForEmail: [],
    updateUser: [],
    resend: [],
    signOut: [],
  };

  let authCallback: ((event: AuthChangeEvent, session: Session | null) => void) | null = null;
  let currentUser = initialSession?.user ?? null;

  const handlers: MockAuthHandlers = {
    getSession: async () => ({ data: { session: initialSession }, error: null }),
    signUp: async (args) => {
      const user = makeFakeUser({
        email: args.email,
        email_confirmed_at: undefined,
        confirmed_at: undefined,
        user_metadata: args.options?.data || {},
      });
      return { data: { user, session: null }, error: null };
    },
    signInWithPassword: async (args) => {
      const user = makeFakeUser({ email: args.email });
      currentUser = user;
      return { data: { user, session: makeFakeSession(user) }, error: null };
    },
    signInWithOAuth: async (args) => ({
      data: {
        provider: args.provider,
        url: 'https://demo123.supabase.co/auth/v1/authorize?provider=google',
        flowId: 'flow-test-123',
      },
      error: null,
    }),
    exchangeCodeForSession: async () => {
      const user = makeFakeUser({
        email: 'google.writer@example.com',
        app_metadata: { provider: 'google', providers: ['google'] },
        user_metadata: { full_name: 'Google Writer' },
      });
      currentUser = user;
      return { data: { user, session: makeFakeSession(user) }, error: null };
    },
    resetPasswordForEmail: async () => ({ data: {}, error: null }),
    updateUser: async (attrs) => {
      const updated = makeFakeUser({
        ...(currentUser || {}),
        user_metadata: {
          ...(currentUser?.user_metadata || {}),
          ...(attrs.data || {}),
        },
      });
      currentUser = updated;
      return { data: { user: updated }, error: null };
    },
    resend: async () => ({ data: {}, error: null }),
    signOut: async () => {
      currentUser = null;
      return { error: null };
    },
  };

  const client = {
    auth: {
      getSession: async () => {
        calls.getSession.push([]);
        return handlers.getSession();
      },
      onAuthStateChange: (cb: (event: AuthChangeEvent, session: Session | null) => void) => {
        authCallback = cb;
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                authCallback = null;
              },
            },
          },
        };
      },
      signUp: async (args: any) => {
        calls.signUp.push(args);
        return handlers.signUp(args);
      },
      signInWithPassword: async (args: any) => {
        calls.signInWithPassword.push(args);
        return handlers.signInWithPassword(args);
      },
      signInWithOAuth: async (args: any) => {
        calls.signInWithOAuth.push(args);
        return handlers.signInWithOAuth(args);
      },
      exchangeCodeForSession: async (code: string, options?: any) => {
        calls.exchangeCodeForSession.push({ code, options });
        return handlers.exchangeCodeForSession(code, options);
      },
      resetPasswordForEmail: async (email: string, options?: any) => {
        calls.resetPasswordForEmail.push({ email, options });
        return handlers.resetPasswordForEmail(email, options);
      },
      updateUser: async (attrs: any) => {
        calls.updateUser.push(attrs);
        return handlers.updateUser(attrs);
      },
      resend: async (args: any) => {
        calls.resend.push(args);
        return handlers.resend(args);
      },
      signOut: async (opts?: any) => {
        calls.signOut.push(opts);
        return handlers.signOut(opts);
      },
    },
  } as unknown as SupabaseClient;

  return {
    client,
    calls,
    emitAuthChange: (event, session) => {
      authCallback?.(event, session);
    },
    setHandlers: (overrides) => {
      Object.assign(handlers, overrides);
    },
  };
}

function cleanupTestEnv() {
  resetSupabaseClientForTest();
  authService.resetForTest();
}

test('1. Reports unconfigured cleanly when Supabase env vars are missing', () => {
  cleanupTestEnv();
  const status = getSupabaseConfigStatus({ url: '', anonKey: '' });
  assert.equal(status.isConfigured, false);
  assert.deepEqual(status.missingVars, ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY']);
  assert.equal(status.validationError, null);
  assert.equal(status.redirectUrls.devUrl, NOVELCRAFT_REDIRECT_URLS.devUrl);
  assert.equal(status.redirectUrls.sharedUrl, NOVELCRAFT_REDIRECT_URLS.sharedUrl);
});

test('2. Rejects malformed VITE_SUPABASE_URL and blocks accidental service_role key', () => {
  cleanupTestEnv();
  const badUrl = getSupabaseConfigStatus({ url: 'not-a-url', anonKey: 'sb_publishable_abc' });
  assert.equal(badUrl.isConfigured, false);
  assert.match(badUrl.validationError || '', /not a valid URL/i);

  const serviceRoleJwt = makeFakeJwt({ role: 'service_role', ref: 'demo' });
  assert.equal(isLikelyServiceRoleKey(serviceRoleJwt), true);
  assert.equal(isLikelyServiceRoleKey('sb_secret_123456'), true);

  const anonJwt = makeFakeJwt({ role: 'anon', ref: 'demo' });
  assert.equal(isLikelyServiceRoleKey(anonJwt), false);

  const blocked = getSupabaseConfigStatus({
    url: 'https://demo123.supabase.co',
    anonKey: serviceRoleJwt,
  });
  assert.equal(blocked.isConfigured, false);
  assert.match(blocked.validationError || '', /service_role/i);

  const valid = getSupabaseConfigStatus({
    url: 'https://demo123.supabase.co',
    anonKey: anonJwt,
  });
  assert.equal(valid.isConfigured, true);
  assert.equal(valid.projectRef, 'demo123');
});

test('3. Input validation & friendly auth error normalization', () => {
  assert.ok(validateEmailInput(''));
  assert.ok(validateEmailInput('not-an-email'));
  assert.equal(validateEmailInput('user@example.com'), null);

  assert.ok(validatePasswordInput(''));
  assert.ok(validatePasswordInput('short'));
  assert.equal(validatePasswordInput('StrongPass123!'), null);

  assert.match(formatAuthError({ message: 'Invalid login credentials' }), /Incorrect email or password/i);
  assert.match(formatAuthError({ message: 'Email not confirmed' }), /not been verified/i);
  assert.match(formatAuthError({ message: 'User already registered' }), /already exists/i);
  assert.match(formatAuthError({ message: 'Unsupported provider: provider is not enabled' }), /Google Sign-In is not enabled/i);
  assert.match(formatAuthError({ message: 'Failed to fetch' }), /local workspace remains safe offline/i);
});

test('4. Restores persisted session on initialization and maps user metadata cleanly', async () => {
  cleanupTestEnv();
  const user = makeFakeUser({
    email: 'reader@hogwarts.edu',
    app_metadata: { provider: 'google' },
    user_metadata: { full_name: 'Hermione G.', avatar_url: 'https://example.com/a.png' },
  });
  const harness = createMockSupabaseAuth(makeFakeSession(user));
  setSupabaseEnvForTest({
    url: 'https://demo123.supabase.co',
    anonKey: makeFakeJwt({ role: 'anon' }),
  });
  setSupabaseClientForTest(harness.client);

  const state = await authService.initialize();
  assert.equal(state.status, 'signed_in');
  assert.equal(state.user?.email, 'reader@hogwarts.edu');
  assert.equal(state.user?.displayName, 'Hermione G.');
  assert.equal(state.user?.provider, 'google');
  assert.equal(state.user?.emailVerified, true);
  assert.equal(state.user?.avatarUrl, 'https://example.com/a.png');
  assert.equal(mapSupabaseUser(null), null);
});

test('5. Email sign-up validates input, trims email, and reports email verification requirement', async () => {
  cleanupTestEnv();
  const harness = createMockSupabaseAuth(null);
  setSupabaseEnvForTest({
    url: 'https://demo123.supabase.co',
    anonKey: makeFakeJwt({ role: 'anon' }),
  });
  setSupabaseClientForTest(harness.client);
  await authService.initialize();

  const badEmail = await authService.signUpWithEmail({
    email: 'bad-email',
    password: 'Password123!',
  });
  assert.equal(badEmail.ok, false);
  assert.equal(harness.calls.signUp.length, 0);

  const shortPass = await authService.signUpWithEmail({
    email: 'new@example.com',
    password: '123',
  });
  assert.equal(shortPass.ok, false);
  assert.equal(harness.calls.signUp.length, 0);

  const res = await authService.signUpWithEmail({
    email: '  NewWriter@Example.com ',
    password: 'Password123!',
    displayName: 'New Writer',
  });
  assert.equal(res.ok, true);
  assert.equal(res.needsEmailVerification, true);
  assert.equal(harness.calls.signUp.length, 1);
  assert.equal(harness.calls.signUp[0].email, 'newwriter@example.com');
  assert.equal(harness.calls.signUp[0].options.data.display_name, 'New Writer');
  assert.ok(harness.calls.signUp[0].options.emailRedirectTo);
});

test('6. Email sign-in updates auth state and handles invalid credentials gracefully', async () => {
  cleanupTestEnv();
  const harness = createMockSupabaseAuth(null);
  setSupabaseEnvForTest({
    url: 'https://demo123.supabase.co',
    anonKey: makeFakeJwt({ role: 'anon' }),
  });
  setSupabaseClientForTest(harness.client);
  await authService.initialize();

  const observed: string[] = [];
  const unsub = authService.subscribe((s) => observed.push(s.status));

  harness.setHandlers({
    signInWithPassword: async () => ({
      data: { user: null, session: null },
      error: { message: 'Invalid login credentials' },
    }),
  });
  const failRes = await authService.signInWithEmail({
    email: 'user@example.com',
    password: 'wrong-password',
  });
  assert.equal(failRes.ok, false);
  assert.match(failRes.error || '', /Incorrect email or password/i);
  assert.equal(authService.getState().status, 'signed_out');

  harness.setHandlers({
    signInWithPassword: async (args) => {
      const user = makeFakeUser({ email: args.email });
      return { data: { user, session: makeFakeSession(user) }, error: null };
    },
  });
  const okRes = await authService.signInWithEmail({
    email: 'user@example.com',
    password: 'CorrectPassword123',
  });
  assert.equal(okRes.ok, true);
  assert.equal(authService.getState().status, 'signed_in');
  assert.equal(authService.getState().user?.email, 'user@example.com');
  assert.ok(observed.includes('signed_in'));
  unsub();
});

test('7. Standalone Google OAuth preserves top-level redirect flow unchanged', async () => {
  cleanupTestEnv();
  const harness = createMockSupabaseAuth(null);
  setSupabaseEnvForTest({
    url: 'https://demo123.supabase.co',
    anonKey: makeFakeJwt({ role: 'anon' }),
  });
  setSupabaseClientForTest(harness.client);
  await authService.initialize();

  const res = await authService.signInWithGoogle();
  assert.equal(res.ok, true);
  assert.equal(harness.calls.signInWithOAuth.length, 1);
  assert.equal(harness.calls.signInWithOAuth[0].provider, 'google');
  assert.ok(harness.calls.signInWithOAuth[0].options.redirectTo);
  assert.equal(harness.calls.signInWithOAuth[0].options.skipBrowserRedirect, undefined);
  assert.equal(harness.calls.exchangeCodeForSession.length, 0);
});

test('8. Password reset, PASSWORD_RECOVERY event, password update, verification resend, and display name edit', async () => {
  cleanupTestEnv();
  const user = makeFakeUser({ email: 'writer@example.com' });
  const harness = createMockSupabaseAuth(makeFakeSession(user));
  setSupabaseEnvForTest({
    url: 'https://demo123.supabase.co',
    anonKey: makeFakeJwt({ role: 'anon' }),
  });
  setSupabaseClientForTest(harness.client);
  await authService.initialize();

  const resetRes = await authService.sendPasswordResetEmail('writer@example.com');
  assert.equal(resetRes.ok, true);
  assert.equal(harness.calls.resetPasswordForEmail.length, 1);

  harness.emitAuthChange('PASSWORD_RECOVERY', makeFakeSession(user));
  assert.equal(authService.getState().isPasswordRecovery, true);

  const updatePassRes = await authService.updatePassword('BrandNewPassword99!');
  assert.equal(updatePassRes.ok, true);
  assert.equal(authService.getState().isPasswordRecovery, false);

  const resendRes = await authService.resendVerificationEmail('writer@example.com');
  assert.equal(resendRes.ok, true);
  assert.equal(harness.calls.resend.length, 1);
  assert.equal(harness.calls.resend[0].type, 'signup');

  const renameRes = await authService.updateDisplayName('Rowan Sterling');
  assert.equal(renameRes.ok, true);
  assert.equal(authService.getState().user?.displayName, 'Rowan Sterling');
});

test('9. Sign-out transitions cleanly to signed_out using local scope without touching local data', async () => {
  cleanupTestEnv();
  const user = makeFakeUser();
  const harness = createMockSupabaseAuth(makeFakeSession(user));
  setSupabaseEnvForTest({
    url: 'https://demo123.supabase.co',
    anonKey: makeFakeJwt({ role: 'anon' }),
  });
  setSupabaseClientForTest(harness.client);
  await authService.initialize();
  assert.equal(authService.getState().status, 'signed_in');

  const signOutRes = await authService.signOut();
  assert.equal(signOutRes.ok, true);
  assert.equal(authService.getState().status, 'signed_out');
  assert.equal(authService.getState().user, null);
  assert.equal(harness.calls.signOut.length, 1);
  assert.deepEqual(harness.calls.signOut[0], { scope: 'local' });
});

function createMockBrowserIframeEnv(origin: string) {
  const messageListeners = new Set<(event: any) => void>();
  const openedPopups: Array<{
    url: string;
    name: string;
    features: string;
    closed: boolean;
    navigatedUrls: string[];
    focused: boolean;
    location: { href: string; replace: (nextUrl: string) => void };
    close: () => void;
    focus: () => void;
  }> = [];

  let blockNextPopup = false;

  const mockWindow: any = {
    location: { origin },
    screenX: 0,
    screenY: 0,
    outerWidth: 1280,
    outerHeight: 800,
    top: { isParentHost: true },
    addEventListener: (eventName: string, fn: (event: any) => void) => {
      if (eventName === 'message') messageListeners.add(fn);
    },
    removeEventListener: (eventName: string, fn: (event: any) => void) => {
      if (eventName === 'message') messageListeners.delete(fn);
    },
    open: (url: string, name: string, features: string) => {
      if (blockNextPopup) return null;
      const popup = {
        url,
        name,
        features,
        closed: false,
        navigatedUrls: [url],
        focused: false,
        location: {
          href: url,
          replace(nextUrl: string) {
            this.href = nextUrl;
            popup.navigatedUrls.push(nextUrl);
          },
        },
        close() {
          this.closed = true;
        },
        focus() {
          this.focused = true;
        },
      };
      openedPopups.push(popup);
      return popup;
    },
  };
  mockWindow.self = mockWindow;

  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = mockWindow;

  return {
    mockWindow,
    openedPopups,
    getListenerCount: () => messageListeners.size,
    setBlockNextPopup: (val: boolean) => {
      blockNextPopup = val;
    },
    dispatchMessage: (event: { origin: string; source: any; data: any }) => {
      for (const fn of Array.from(messageListeners)) {
        fn(event);
      }
    },
    restore: () => {
      if (prevWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window = prevWindow;
      }
    },
  };
}

test('10. Iframe Google OAuth uses popup PKCE, enforces origin+source validation, and deduplicates callbacks', async () => {
  cleanupTestEnv();
  const previewOrigin = NOVELCRAFT_REDIRECT_URLS.devUrl;
  const env = createMockBrowserIframeEnv(previewOrigin);

  try {
    const harness = createMockSupabaseAuth(null);
    setSupabaseEnvForTest({
      url: 'https://demo123.supabase.co',
      anonKey: makeFakeJwt({ role: 'anon' }),
    });
    setSupabaseClientForTest(harness.client);
    await authService.initialize();

    const signInPromise = authService.signInWithGoogle({
      timeoutMs: 2000,
      closePollIntervalMs: 25,
      closeGraceMs: 20,
    });

    // Wait a tick so signInWithOAuth resolves and arms listener + navigates popup
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(env.openedPopups.length, 1);
    const popup = env.openedPopups[0];
    assert.equal(popup.navigatedUrls[0], 'about:blank');
    assert.equal(popup.navigatedUrls[1], 'https://demo123.supabase.co/auth/v1/authorize?provider=google');
    assert.equal(harness.calls.signInWithOAuth.length, 1);
    assert.equal(harness.calls.signInWithOAuth[0].options.skipBrowserRedirect, true);
    assert.equal(
      harness.calls.signInWithOAuth[0].options.redirectTo,
      `${previewOrigin}${OAUTH_CALLBACK_PATH}`
    );
    assert.equal(env.getListenerCount(), 1);

    // 1. Spoofed origin (even sibling *.run.app) MUST be rejected
    env.dispatchMessage({
      origin: 'https://evil-sibling.europe-west2.run.app',
      source: popup,
      data: { type: OAUTH_POPUP_MESSAGE_TYPE, code: 'spoofed-code-1' },
    });
    // 2. Same origin but wrong event.source MUST be rejected
    env.dispatchMessage({
      origin: previewOrigin,
      source: { otherWindow: true },
      data: { type: OAUTH_POPUP_MESSAGE_TYPE, code: 'spoofed-code-2' },
    });
    assert.equal(harness.calls.exchangeCodeForSession.length, 0);

    // 3. Valid exact origin + exact popup source succeeds; duplicate callback is ignored
    env.dispatchMessage({
      origin: previewOrigin,
      source: popup,
      data: { type: OAUTH_POPUP_MESSAGE_TYPE, code: 'valid-pkce-code-777' },
    });
    env.dispatchMessage({
      origin: previewOrigin,
      source: popup,
      data: { type: OAUTH_POPUP_MESSAGE_TYPE, code: 'duplicate-code-888' },
    });

    const result = await signInPromise;
    assert.equal(result.ok, true);
    assert.equal(result.user?.email, 'google.writer@example.com');
    assert.equal(authService.getState().status, 'signed_in');
    assert.equal(harness.calls.exchangeCodeForSession.length, 1);
    assert.equal(harness.calls.exchangeCodeForSession[0].code, 'valid-pkce-code-777');
    assert.deepEqual(harness.calls.exchangeCodeForSession[0].options, { flowId: 'flow-test-123' });
    assert.equal(popup.closed, true);
    assert.equal(env.getListenerCount(), 0);
  } finally {
    env.restore();
  }
});

test('11. Iframe Google OAuth handles popup blocked, user close, OAuth error, timeout, and manual cancel without hanging', async () => {
  cleanupTestEnv();
  const previewOrigin = NOVELCRAFT_REDIRECT_URLS.devUrl;
  const env = createMockBrowserIframeEnv(previewOrigin);

  try {
    const harness = createMockSupabaseAuth(null);
    setSupabaseEnvForTest({
      url: 'https://demo123.supabase.co',
      anonKey: makeFakeJwt({ role: 'anon' }),
    });
    setSupabaseClientForTest(harness.client);
    await authService.initialize();

    // Case A: Popup blocked
    env.setBlockNextPopup(true);
    const blockedRes = await authService.signInWithGoogle();
    assert.equal(blockedRes.ok, false);
    assert.match(blockedRes.error || '', /popup was blocked/i);
    assert.equal(harness.calls.signInWithOAuth.length, 0);
    assert.equal(env.getListenerCount(), 0);
    env.setBlockNextPopup(false);

    // Case B: User closes popup manually before completion
    const closedPromise = authService.signInWithGoogle({
      timeoutMs: 2000,
      closePollIntervalMs: 20,
      closeGraceMs: 20,
    });
    await new Promise((r) => setTimeout(r, 20));
    env.openedPopups[env.openedPopups.length - 1].close();
    const closedRes = await closedPromise;
    assert.equal(closedRes.ok, false);
    assert.match(closedRes.error || '', /closed before authentication completed/i);
    assert.equal(env.getListenerCount(), 0);

    // Case C: OAuth error returned in callback (access_denied)
    const errorPromise = authService.signInWithGoogle({
      timeoutMs: 2000,
      closePollIntervalMs: 20,
      closeGraceMs: 20,
    });
    await new Promise((r) => setTimeout(r, 20));
    const errorPopup = env.openedPopups[env.openedPopups.length - 1];
    env.dispatchMessage({
      origin: previewOrigin,
      source: errorPopup,
      data: {
        type: OAUTH_POPUP_MESSAGE_TYPE,
        code: null,
        error: 'access_denied',
        errorDescription: 'The user denied access',
      },
    });
    const errorRes = await errorPromise;
    assert.equal(errorRes.ok, false);
    assert.match(errorRes.error || '', /cancelled/i);
    assert.equal(errorPopup.closed, true);
    assert.equal(env.getListenerCount(), 0);

    // Case D: Timeout cleanly closes popup and unregisters listener
    const timeoutRes = await authService.signInWithGoogle({
      timeoutMs: 60,
      closePollIntervalMs: 20,
      closeGraceMs: 10,
    });
    assert.equal(timeoutRes.ok, false);
    assert.match(timeoutRes.error || '', /timed out/i);
    assert.equal(env.openedPopups[env.openedPopups.length - 1].closed, true);
    assert.equal(env.getListenerCount(), 0);

    // Case E: Manual cancel closes popup and leaves zero listeners
    const cancelPromise = authService.signInWithGoogle({
      timeoutMs: 2000,
      closePollIntervalMs: 20,
      closeGraceMs: 20,
    });
    await new Promise((r) => setTimeout(r, 20));
    authService.cancelPendingGoogleSignIn();
    const cancelRes = await cancelPromise;
    assert.equal(cancelRes.ok, false);
    assert.match(cancelRes.error || '', /cancelled/i);
    assert.equal(env.openedPopups[env.openedPopups.length - 1].closed, true);
    assert.equal(env.getListenerCount(), 0);
  } finally {
    env.restore();
  }
});

test('12. Preview popup PKCE keeps verifier & session in iframe storage partition without disturbing existing local data', async () => {
  cleanupTestEnv();
  const previewOrigin = NOVELCRAFT_REDIRECT_URLS.devUrl;
  const env = createMockBrowserIframeEnv(previewOrigin);

  // Simulated iframe-partitioned localStorage containing existing workspace keys
  const iframeStorage = new Map<string, string>([
    ['novelcraft_active_book_id', 'book-existing-hogwarts'],
    ['novelcraft_custom_pref', 'preserve-me'],
  ]);
  const storageAdapter = {
    getItem: (key: string) => iframeStorage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      iframeStorage.set(key, value);
    },
    removeItem: (key: string) => {
      iframeStorage.delete(key);
    },
  };

  // Use real @supabase/supabase-js createClient with custom fetch intercepting only the PKCE token exchange
  const { createClient } = await import('@supabase/supabase-js');
  const { SUPABASE_AUTH_STORAGE_KEY } = await import('../src/services/supabaseClient');

  const captured: { tokenRequestBody: Record<string, unknown> | null } = {
    tokenRequestBody: null,
  };
  const fakeUser = makeFakeUser({
    email: 'partition.test@example.com',
    app_metadata: { provider: 'google', providers: ['google'] },
    user_metadata: { full_name: 'Partition Writer' },
  });

  const realClient = createClient('https://demo123.supabase.co', makeFakeJwt({ role: 'anon' }), {
    auth: {
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: 'pkce',
      storageKey: SUPABASE_AUTH_STORAGE_KEY,
      storage: storageAdapter,
    },
    global: {
      fetch: async (input: any, init?: any) => {
        const url = typeof input === 'string' ? input : input?.url || '';
        if (url.includes('/auth/v1/token') && url.includes('grant_type=pkce')) {
          captured.tokenRequestBody = JSON.parse(String(init?.body || '{}'));
          return new Response(
            JSON.stringify({
              access_token: 'real-pkce-access-token',
              token_type: 'bearer',
              expires_in: 3600,
              refresh_token: 'real-pkce-refresh-token',
              user: fakeUser,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    },
  });

  try {
    setSupabaseEnvForTest({
      url: 'https://demo123.supabase.co',
      anonKey: makeFakeJwt({ role: 'anon' }),
    });
    setSupabaseClientForTest(realClient);
    await authService.initialize();

    const signInPromise = authService.signInWithGoogle({
      timeoutMs: 2000,
      closePollIntervalMs: 25,
      closeGraceMs: 20,
    });

    await new Promise((r) => setTimeout(r, 30));

    // PKCE code_verifier MUST be stored inside the iframe's own storage partition
    const storedVerifierRaw = iframeStorage.get(`${SUPABASE_AUTH_STORAGE_KEY}-code-verifier`);
    assert.ok(storedVerifierRaw && storedVerifierRaw.length >= 43, 'PKCE code_verifier must exist in iframe storage');
    const storedVerifier = JSON.parse(storedVerifierRaw);

    const popup = env.openedPopups[0];
    assert.ok(popup.navigatedUrls[1].includes('https://demo123.supabase.co/auth/v1/authorize'));
    assert.ok(popup.navigatedUrls[1].includes('code_challenge_method=s256'));
    assert.ok(
      popup.navigatedUrls[1].includes(encodeURIComponent(`${previewOrigin}${OAUTH_CALLBACK_PATH}`))
    );

    env.dispatchMessage({
      origin: previewOrigin,
      source: popup,
      data: { type: OAUTH_POPUP_MESSAGE_TYPE, code: 'pkce-auth-code-partition-1' },
    });

    const result = await signInPromise;
    assert.equal(result.ok, true);
    assert.equal(authService.getState().status, 'signed_in');
    assert.equal(authService.getState().user?.email, 'partition.test@example.com');

    // Verify PKCE token exchange sent the exact auth code + iframe's code_verifier
    assert.ok(captured.tokenRequestBody, 'PKCE token exchange request must have been sent');
    assert.equal(captured.tokenRequestBody.auth_code, 'pkce-auth-code-partition-1');
    assert.equal(captured.tokenRequestBody.code_verifier, storedVerifier);

    // Verify Supabase session was persisted in the iframe's own storage partition
    const savedSessionRaw = iframeStorage.get(SUPABASE_AUTH_STORAGE_KEY);
    assert.ok(savedSessionRaw, 'Session must be stored in iframe storage partition');
    const savedSession = JSON.parse(savedSessionRaw);
    assert.equal(savedSession.access_token, 'real-pkce-access-token');

    // Verify existing workspace keys were never cleared or modified
    assert.equal(iframeStorage.get('novelcraft_active_book_id'), 'book-existing-hogwarts');
    assert.equal(iframeStorage.get('novelcraft_custom_pref'), 'preserve-me');
  } finally {
    env.restore();
  }
});

async function runAll() {
  let passed = 0;
  for (const t of tests) {
    try {
      await t.run();
      console.log(`PASS: ${t.name}`);
      passed++;
    } catch (err) {
      console.error(`FAIL: ${t.name}`);
      console.error(err);
      process.exitCode = 1;
    } finally {
      cleanupTestEnv();
    }
  }
  console.log(`\nPhase 2 Auth Tests: ${passed}/${tests.length} passed.`);
}

runAll();
