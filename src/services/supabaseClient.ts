/// <reference types="vite/client" />
import { createClient, SupabaseClient } from '@supabase/supabase-js';

export const SUPABASE_AUTH_STORAGE_KEY = 'novelcraft_supabase_auth_v1';

export const NOVELCRAFT_REDIRECT_URLS = {
  devUrl: 'https://ais-dev-zurpaxb2k6gllu5rl4rgnd-450934404140.europe-west2.run.app',
  sharedUrl: 'https://ais-pre-zurpaxb2k6gllu5rl4rgnd-450934404140.europe-west2.run.app',
  localUrl: 'http://localhost:3000',
} as const;

export interface SupabaseEnvInput {
  url?: string;
  anonKey?: string;
}

export interface SupabaseConfigStatus {
  isConfigured: boolean;
  url: string | null;
  projectRef: string | null;
  missingVars: string[];
  validationError: string | null;
  redirectUrls: {
    currentOrigin: string | null;
    devUrl: string;
    sharedUrl: string;
    localUrl: string;
  };
}

let cachedClient: SupabaseClient | null = null;
let cachedSignature: string | null = null;
let testClientOverride: SupabaseClient | null | undefined = undefined;
let testEnvOverride: SupabaseEnvInput | null | undefined = undefined;

function readRawEnv(): SupabaseEnvInput {
  if (testEnvOverride !== undefined) {
    return testEnvOverride || {};
  }

  let viteUrl: string | undefined;
  let viteAnonKey: string | undefined;

  try {
    viteUrl = import.meta.env.VITE_SUPABASE_URL;
    viteAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  } catch {
    // ignore in non-Vite runtimes (e.g., Node/tsx tests where import.meta.env is undefined)
  }

  if (!viteUrl && typeof process !== 'undefined' && process.env) {
    viteUrl = process.env.VITE_SUPABASE_URL;
  }
  if (!viteAnonKey && typeof process !== 'undefined' && process.env) {
    viteAnonKey = process.env.VITE_SUPABASE_ANON_KEY;
  }

  return {
    url: typeof viteUrl === 'string' ? viteUrl.trim() : undefined,
    anonKey: typeof viteAnonKey === 'string' ? viteAnonKey.trim() : undefined,
  };
}

function parseSupabaseUrl(rawUrl: string): { valid: boolean; normalizedUrl: string | null; projectRef: string | null; error: string | null } {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        valid: false,
        normalizedUrl: null,
        projectRef: null,
        error: 'VITE_SUPABASE_URL must start with https:// (or http:// for local Supabase).',
      };
    }
    const normalizedUrl = parsed.origin;
    const hostMatch = parsed.hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    const projectRef = hostMatch ? hostMatch[1] : null;
    return {
      valid: true,
      normalizedUrl,
      projectRef,
      error: null,
    };
  } catch {
    return {
      valid: false,
      normalizedUrl: null,
      projectRef: null,
      error: 'VITE_SUPABASE_URL is not a valid URL.',
    };
  }
}

export function getCurrentAppOrigin(): string | null {
  if (typeof window === 'undefined' || !window.location?.origin) {
    return null;
  }
  const origin = window.location.origin;
  if (!origin || origin === 'null') return null;
  return origin;
}

export function getSupabaseConfigStatus(envInput?: SupabaseEnvInput): SupabaseConfigStatus {
  const env = envInput ?? readRawEnv();
  const rawUrl = env.url?.trim() || '';
  const rawAnonKey = env.anonKey?.trim() || '';

  const missingVars: string[] = [];
  if (!rawUrl) missingVars.push('VITE_SUPABASE_URL');
  if (!rawAnonKey) missingVars.push('VITE_SUPABASE_ANON_KEY');

  const redirectUrls = {
    currentOrigin: getCurrentAppOrigin(),
    devUrl: NOVELCRAFT_REDIRECT_URLS.devUrl,
    sharedUrl: NOVELCRAFT_REDIRECT_URLS.sharedUrl,
    localUrl: NOVELCRAFT_REDIRECT_URLS.localUrl,
  };

  if (missingVars.length > 0) {
    return {
      isConfigured: false,
      url: null,
      projectRef: null,
      missingVars,
      validationError: null,
      redirectUrls,
    };
  }

  const parsed = parseSupabaseUrl(rawUrl);
  if (!parsed.valid || !parsed.normalizedUrl) {
    return {
      isConfigured: false,
      url: null,
      projectRef: null,
      missingVars: [],
      validationError: parsed.error || 'Invalid VITE_SUPABASE_URL.',
      redirectUrls,
    };
  }

  // Guard against accidentally pasting a service_role JWT into client env
  if (isLikelyServiceRoleKey(rawAnonKey)) {
    return {
      isConfigured: false,
      url: parsed.normalizedUrl,
      projectRef: parsed.projectRef,
      missingVars: [],
      validationError:
        'Security block: VITE_SUPABASE_ANON_KEY appears to contain a Supabase service_role key. Use only the public anon/publishable key in frontend configuration.',
      redirectUrls,
    };
  }

  return {
    isConfigured: true,
    url: parsed.normalizedUrl,
    projectRef: parsed.projectRef,
    missingVars: [],
    validationError: null,
    redirectUrls,
  };
}

/**
 * Decodes JWT payload (if JWT-formatted) to ensure a Supabase service_role secret
 * is never accidentally used in browser configuration.
 */
export function isLikelyServiceRoleKey(key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('sb_secret_')) return true;
  const parts = trimmed.split('.');
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const decoded =
      typeof atob === 'function'
        ? atob(padded)
        : typeof Buffer !== 'undefined'
        ? Buffer.from(padded, 'base64').toString('utf8')
        : '';
    if (!decoded) return false;
    const payload = JSON.parse(decoded);
    return payload?.role === 'service_role';
  } catch {
    return false;
  }
}

export function isSupabaseConfigured(): boolean {
  if (testClientOverride !== undefined) {
    return testClientOverride !== null;
  }
  return getSupabaseConfigStatus().isConfigured;
}

export function getSupabaseClient(): SupabaseClient | null {
  if (testClientOverride !== undefined) {
    return testClientOverride;
  }

  const env = readRawEnv();
  const status = getSupabaseConfigStatus(env);
  if (!status.isConfigured || !status.url || !env.anonKey) {
    return null;
  }

  const signature = `${status.url}::${env.anonKey}`;
  if (cachedClient && cachedSignature === signature) {
    return cachedClient;
  }

  cachedClient = createClient(status.url, env.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'pkce',
      storageKey: SUPABASE_AUTH_STORAGE_KEY,
    },
  });
  cachedSignature = signature;
  return cachedClient;
}

export function setSupabaseClientForTest(client: SupabaseClient | null | undefined): void {
  testClientOverride = client;
}

export function setSupabaseEnvForTest(env: SupabaseEnvInput | null | undefined): void {
  testEnvOverride = env;
  cachedClient = null;
  cachedSignature = null;
}

export function resetSupabaseClientForTest(): void {
  testClientOverride = undefined;
  testEnvOverride = undefined;
  cachedClient = null;
  cachedSignature = null;
}
