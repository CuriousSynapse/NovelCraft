-- ============================================================================
-- NovelCraft Personal Accounts & Cross-Device Cloud Synchronization Schema
-- Migration: 001_novelcraft_cloud_sync.sql
--
-- Safe to run multiple times (idempotent) in the Supabase SQL Editor.
-- Security:
--   - Every table enforces Row Level Security (RLS) strictly bound to auth.uid().
--   - Binary assets live in a PRIVATE Storage bucket ("novelcraft-assets")
--     isolated by top-level folder "<auth.uid()>/...".
--   - API keys (Gemini, DeepSeek, Fish Audio) are NEVER stored in these tables.
-- ============================================================================

-- 1. Helper Trigger Function: Server-authoritative updated_at timestamp
-- Using server NOW() avoids cross-device clock skew during incremental delta sync.
CREATE OR REPLACE FUNCTION public.novelcraft_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- 2. User Profiles Table
CREATE TABLE IF NOT EXISTS public.user_profiles (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  display_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_user_profiles_updated_at ON public.user_profiles;
CREATE TRIGGER trg_user_profiles_updated_at
  BEFORE INSERT OR UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.novelcraft_set_updated_at();

-- Auto-create profile row when a new auth user signs up
CREATE OR REPLACE FUNCTION public.novelcraft_handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.user_profiles (user_id, email, display_name)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(
      NULLIF(TRIM(NEW.raw_user_meta_data ->> 'display_name'), ''),
      NULLIF(TRIM(NEW.raw_user_meta_data ->> 'full_name'), ''),
      NULLIF(TRIM(NEW.raw_user_meta_data ->> 'name'), ''),
      SPLIT_PART(COALESCE(NEW.email, ''), '@', 1)
    )
  )
  ON CONFLICT (user_id) DO UPDATE
    SET email = EXCLUDED.email,
        display_name = COALESCE(EXCLUDED.display_name, public.user_profiles.display_name),
        updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_novelcraft ON auth.users;
CREATE TRIGGER on_auth_user_created_novelcraft
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.novelcraft_handle_new_user();

-- 3. Core Workspace Sync Tables (Preserving exact client IDs, book boundaries, versions & tombstones)

-- 3a. Books
CREATE TABLE IF NOT EXISTS public.books (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  title TEXT,
  payload JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  client_updated_at BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  last_device_id TEXT,
  PRIMARY KEY (user_id, id)
);

-- 3b. Stories (Conversation history, Story Bible, Story Memory, continuation state)
CREATE TABLE IF NOT EXISTS public.stories (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  book_id TEXT,
  payload JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  client_updated_at BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  last_device_id TEXT,
  PRIMARY KEY (user_id, id)
);

-- 3c. Imported Sources (Raw transcripts & source backups)
CREATE TABLE IF NOT EXISTS public.imported_sources (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  book_id TEXT,
  payload JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  client_updated_at BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  last_device_id TEXT,
  PRIMARY KEY (user_id, id)
);

-- 3d. Characters (Profiles, expressions, age appearances, outfits, seasonal outerwear metadata)
CREATE TABLE IF NOT EXISTS public.characters (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  book_id TEXT,
  is_shared BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  client_updated_at BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  last_device_id TEXT,
  PRIMARY KEY (user_id, id)
);

-- 3e. Backgrounds (Scene background library metadata, categories, locations, lighting)
CREATE TABLE IF NOT EXISTS public.backgrounds (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  book_id TEXT,
  is_shared BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  client_updated_at BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  last_device_id TEXT,
  PRIMARY KEY (user_id, id)
);

-- 3f. Scenes (Saved scene compositions & placements)
CREATE TABLE IF NOT EXISTS public.scenes (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  book_id TEXT,
  payload JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  client_updated_at BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  last_device_id TEXT,
  PRIMARY KEY (user_id, id)
);

-- 3g. Diary Entries (Book-scoped Personal Diary)
CREATE TABLE IF NOT EXISTS public.diary_entries (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  book_id TEXT,
  payload JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  client_updated_at BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  last_device_id TEXT,
  PRIMARY KEY (user_id, id)
);

-- 3h. Interactions (Type A & Type B interaction assets metadata)
CREATE TABLE IF NOT EXISTS public.interactions (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  book_id TEXT,
  is_shared BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  client_updated_at BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  last_device_id TEXT,
  PRIMARY KEY (user_id, id)
);

-- 3i. Custom Fonts (Metadata referencing binary font files in Storage)
CREATE TABLE IF NOT EXISTS public.custom_fonts (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  payload JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  client_updated_at BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  last_device_id TEXT,
  PRIMARY KEY (user_id, id)
);

-- 3j. User Settings (Non-secret global settings only — API keys are stripped client-side)
CREATE TABLE IF NOT EXISTS public.user_settings (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  payload JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  client_updated_at BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  last_device_id TEXT,
  PRIMARY KEY (user_id, id)
);

-- 3k. User Preferences (Syncable NovelCraft UI/voice/category/player-profile preferences)
CREATE TABLE IF NOT EXISTS public.user_preferences (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  payload JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  client_updated_at BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  last_device_id TEXT,
  PRIMARY KEY (user_id, id)
);

-- 4. Binary Asset Blob Registry (Links logical blob_id -> deduplicated private Storage path)
CREATE TABLE IF NOT EXISTS public.asset_blobs (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  blob_id TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size BIGINT NOT NULL DEFAULT 0,
  version BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  last_device_id TEXT,
  PRIMARY KEY (user_id, blob_id)
);

-- 5. Recoverable Workspace Snapshot Registry
CREATE TABLE IF NOT EXISTS public.workspace_snapshots (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  label TEXT NOT NULL,
  reason TEXT NOT NULL,
  counts JSONB NOT NULL DEFAULT '{}'::jsonb,
  storage_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  device_id TEXT,
  PRIMARY KEY (user_id, id)
);

-- 6. Indexes for Fast Incremental Delta Pulls & Deduplication
CREATE INDEX IF NOT EXISTS idx_books_user_updated ON public.books (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_stories_user_updated ON public.stories (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_stories_user_book ON public.stories (user_id, book_id);
CREATE INDEX IF NOT EXISTS idx_imported_sources_user_updated ON public.imported_sources (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_imported_sources_user_book ON public.imported_sources (user_id, book_id);
CREATE INDEX IF NOT EXISTS idx_characters_user_updated ON public.characters (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_characters_user_book ON public.characters (user_id, book_id);
CREATE INDEX IF NOT EXISTS idx_backgrounds_user_updated ON public.backgrounds (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_backgrounds_user_book ON public.backgrounds (user_id, book_id);
CREATE INDEX IF NOT EXISTS idx_scenes_user_updated ON public.scenes (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_scenes_user_book ON public.scenes (user_id, book_id);
CREATE INDEX IF NOT EXISTS idx_diary_entries_user_updated ON public.diary_entries (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_diary_entries_user_book ON public.diary_entries (user_id, book_id);
CREATE INDEX IF NOT EXISTS idx_interactions_user_updated ON public.interactions (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_interactions_user_book ON public.interactions (user_id, book_id);
CREATE INDEX IF NOT EXISTS idx_custom_fonts_user_updated ON public.custom_fonts (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_settings_user_updated ON public.user_settings (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_preferences_user_updated ON public.user_preferences (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_asset_blobs_user_updated ON public.asset_blobs (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_asset_blobs_user_sha256 ON public.asset_blobs (user_id, sha256);
CREATE INDEX IF NOT EXISTS idx_workspace_snapshots_user_created ON public.workspace_snapshots (user_id, created_at DESC);

-- 7. Attach Server-Authoritative updated_at Triggers to All Sync Tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'books',
    'stories',
    'imported_sources',
    'characters',
    'backgrounds',
    'scenes',
    'diary_entries',
    'interactions',
    'custom_fonts',
    'user_settings',
    'user_preferences',
    'asset_blobs',
    'workspace_snapshots'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.novelcraft_set_updated_at();',
      tbl,
      tbl
    );
  END LOOP;
END $$;

-- 8. Enable & Force Strict Row Level Security (RLS) on Every Table
-- No user can ever read, insert, update, or delete another user's records.
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'user_profiles',
    'books',
    'stories',
    'imported_sources',
    'characters',
    'backgrounds',
    'scenes',
    'diary_entries',
    'interactions',
    'custom_fonts',
    'user_settings',
    'user_preferences',
    'asset_blobs',
    'workspace_snapshots'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', tbl);

    EXECUTE format('DROP POLICY IF EXISTS "novelcraft_%I_select_own" ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "novelcraft_%I_select_own" ON public.%I FOR SELECT TO authenticated USING (auth.uid() = user_id);',
      tbl, tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS "novelcraft_%I_insert_own" ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "novelcraft_%I_insert_own" ON public.%I FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);',
      tbl, tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS "novelcraft_%I_update_own" ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "novelcraft_%I_update_own" ON public.%I FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);',
      tbl, tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS "novelcraft_%I_delete_own" ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "novelcraft_%I_delete_own" ON public.%I FOR DELETE TO authenticated USING (auth.uid() = user_id);',
      tbl, tbl
    );
  END LOOP;
END $$;

-- 9. Private Supabase Storage Bucket for Binary Assets (Images, Outfits, Fonts, Snapshots)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'novelcraft-assets',
  'novelcraft-assets',
  FALSE,
  52428800, -- 50 MB per object
  ARRAY[
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'image/avif',
    'image/svg+xml',
    'font/ttf',
    'font/otf',
    'font/woff',
    'font/woff2',
    'application/font-woff',
    'application/font-woff2',
    'application/x-font-ttf',
    'application/x-font-opentype',
    'application/octet-stream',
    'application/json',
    'application/x-ndjson'
  ]
)
ON CONFLICT (id) DO UPDATE
  SET public = FALSE,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 10. Strict Storage RLS Policies: Each user can only access "<auth.uid()>/..."
DROP POLICY IF EXISTS "novelcraft_storage_select_own" ON storage.objects;
CREATE POLICY "novelcraft_storage_select_own"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'novelcraft-assets'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "novelcraft_storage_insert_own" ON storage.objects;
CREATE POLICY "novelcraft_storage_insert_own"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'novelcraft-assets'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "novelcraft_storage_update_own" ON storage.objects;
CREATE POLICY "novelcraft_storage_update_own"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'novelcraft-assets'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'novelcraft-assets'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "novelcraft_storage_delete_own" ON storage.objects;
CREATE POLICY "novelcraft_storage_delete_own"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'novelcraft-assets'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
