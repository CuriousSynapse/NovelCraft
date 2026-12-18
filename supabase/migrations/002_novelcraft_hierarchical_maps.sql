-- ============================================================================
-- NovelCraft — Additive Cloud Sync Schema: Hierarchical World Maps (Milestone 1)
-- ============================================================================
-- Strictly additive migration. Preserves all existing tables, rows, triggers,
-- and RLS policies created by 001_novelcraft_cloud_sync.sql.
--
-- Creates three user-scoped, book-isolated entity tables:
--   1. public.world_maps     (visual maps referencing binary blobs in asset_blobs)
--   2. public.map_locations  (independent hierarchical location records)
--   3. public.map_markers    (normalized 0..1 markers linking maps <-> locations)
--
-- Safe to run multiple times (idempotent).
-- ============================================================================

-- Ensure updated_at helper trigger function exists (also defined in 001)
CREATE OR REPLACE FUNCTION public.novelcraft_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- 1. World Maps (book-scoped visual map metadata; binary image lives in asset_blobs)
CREATE TABLE IF NOT EXISTS public.world_maps (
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

-- 2. Map Locations (independent book-scoped hierarchical locations)
CREATE TABLE IF NOT EXISTS public.map_locations (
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

-- 3. Map Markers (normalized 0..1 map pins referencing independent locations)
CREATE TABLE IF NOT EXISTS public.map_markers (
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

-- Incremental delta & book-scoped lookup indexes
CREATE INDEX IF NOT EXISTS idx_world_maps_user_updated
  ON public.world_maps (user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_world_maps_user_book
  ON public.world_maps (user_id, book_id);

CREATE INDEX IF NOT EXISTS idx_map_locations_user_updated
  ON public.map_locations (user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_map_locations_user_book
  ON public.map_locations (user_id, book_id);

CREATE INDEX IF NOT EXISTS idx_map_markers_user_updated
  ON public.map_markers (user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_map_markers_user_book
  ON public.map_markers (user_id, book_id);

-- Automatic updated_at triggers
DROP TRIGGER IF EXISTS trg_world_maps_updated_at ON public.world_maps;
CREATE TRIGGER trg_world_maps_updated_at
  BEFORE UPDATE ON public.world_maps
  FOR EACH ROW EXECUTE FUNCTION public.novelcraft_set_updated_at();

DROP TRIGGER IF EXISTS trg_map_locations_updated_at ON public.map_locations;
CREATE TRIGGER trg_map_locations_updated_at
  BEFORE UPDATE ON public.map_locations
  FOR EACH ROW EXECUTE FUNCTION public.novelcraft_set_updated_at();

DROP TRIGGER IF EXISTS trg_map_markers_updated_at ON public.map_markers;
CREATE TRIGGER trg_map_markers_updated_at
  BEFORE UPDATE ON public.map_markers
  FOR EACH ROW EXECUTE FUNCTION public.novelcraft_set_updated_at();

-- Strict Row Level Security (private per authenticated user)
ALTER TABLE public.world_maps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.world_maps FORCE ROW LEVEL SECURITY;

ALTER TABLE public.map_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.map_locations FORCE ROW LEVEL SECURITY;

ALTER TABLE public.map_markers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.map_markers FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "world_maps_owner_all" ON public.world_maps;
CREATE POLICY "world_maps_owner_all"
  ON public.world_maps
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "map_locations_owner_all" ON public.map_locations;
CREATE POLICY "map_locations_owner_all"
  ON public.map_locations
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "map_markers_owner_all" ON public.map_markers;
CREATE POLICY "map_markers_owner_all"
  ON public.map_markers
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Table grants for authenticated users (matching 001_novelcraft_cloud_sync.sql)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.world_maps TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.map_locations TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.map_markers TO authenticated;
