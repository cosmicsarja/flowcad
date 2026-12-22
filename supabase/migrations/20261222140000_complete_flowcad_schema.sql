-- =============================================================================
-- FlowCAD — Complete Production Supabase Database Schema
-- Migration: 20261222140000_complete_flowcad_schema.sql
--
-- Covers every UI route, tab, sidebar, panel, and button in FlowCAD:
--   • Landing page (/)         → projects, prompt_templates, component_library
--   • Header & Share button    → projects, project_shares, project_versions
--   • Left PipelineStepper     → project_pipeline_stages, project_requirements
--   • Block Diagram tab        → architectures, architecture_nodes, architecture_edges
--   • Schematic tab            → project_components, nets, schematic_nets, project_netlist_snapshots
--   • PCB Layout tab           → pcb_layouts, pcb_traces, pcb_pads, pcb_vias,
--                                pcb_keepouts, pcb_mounting_holes
--   • 3D View tab              → project_3d_settings, project_3d_models
--   • Inspector: Details       → project_components, component_library
--   • Inspector: Verify        → verification_results, verification_checks
--   • Inspector: BOM           → boms, bom_items
--   • Inspector: Alternatives  → project_alternatives
--   • ChatDock                 → chat_history, edit_commands, chat_suggestions
--   • Export page (/export)    → project_exports, export_downloads
--   • Storage                  → bucket "project-artifacts" (GLB, Gerbers, ZIP, STEP, SVG, HTML)
--
-- Safety & Postgres best practices:
--   • Fully idempotent (safe to run multiple times, even on top of existing
--     000_bootstrap / 001_create_tables / 002_align_frontend_schema tables).
--   • Uses PostgreSQL-valid DROP POLICY IF EXISTS + CREATE POLICY (no invalid
--     CREATE POLICY IF NOT EXISTS).
--   • RLS enabled on every public table; owner checks use (select auth.uid())
--     for initPlan caching; read-only public share policies require BOTH
--     is_public = true AND share_enabled = true.
--   • Explicit GRANTs for authenticated / anon / service_role.
--   • Explicit indexes on every foreign key column.
--   • Views use WITH (security_invoker = true).
--   • SECURITY DEFINER functions pin SET search_path = ''.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- Extensions
-- -----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- Utility functions (triggers)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, avatar_url)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name'),
    NEW.raw_user_meta_data ->> 'avatar_url'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 1. PROFILES (auth users, quotas, UI preferences)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id                     uuid        PRIMARY KEY,
  email                  text,
  full_name              text,
  avatar_url             text,
  generations_this_month int         NOT NULL DEFAULT 0,
  month_reset_at         timestamptz NOT NULL DEFAULT date_trunc('month', now()),
  created_at             timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS plan_tier           text        NOT NULL DEFAULT 'free'
    CHECK (plan_tier IN ('free', 'pro', 'team', 'enterprise')),
  ADD COLUMN IF NOT EXISTS monthly_limit       int         NOT NULL DEFAULT 5
    CHECK (monthly_limit >= 0),
  ADD COLUMN IF NOT EXISTS preferred_currency  text        NOT NULL DEFAULT 'INR'
    CHECK (preferred_currency IN ('INR', 'USD', 'EUR')),
  ADD COLUMN IF NOT EXISTS preferred_theme     text        NOT NULL DEFAULT 'light'
    CHECK (preferred_theme IN ('light', 'dark', 'system')),
  ADD COLUMN IF NOT EXISTS default_solder_mask text        NOT NULL DEFAULT 'green'
    CHECK (default_solder_mask IN ('green', 'black', 'blue', 'red', 'purple')),
  ADD COLUMN IF NOT EXISTS updated_at          timestamptz NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Attach profile auto-creation trigger on auth.users if allowed
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'auth' AND table_name = 'users'
  ) THEN
    DROP TRIGGER IF EXISTS trg_create_profile ON auth.users;
    CREATE TRIGGER trg_create_profile
      AFTER INSERT ON auth.users
      FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping auth.users trigger (insufficient privilege)';
END $$;

-- -----------------------------------------------------------------------------
-- 2. PROJECTS (core project record + workspace UI state so projects persist)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.projects (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid,
  prompt        text        NOT NULL DEFAULT '',
  title         text        NOT NULL DEFAULT 'New Project',
  name          text,
  slug          text,
  status        text        NOT NULL DEFAULT 'draft',
  design_state  jsonb       NOT NULL DEFAULT '{}'::jsonb,
  thumbnail_url text,
  share_token   text        UNIQUE DEFAULT encode(gen_random_bytes(16), 'hex'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- Extend projects with every column needed by the workspace, tabs & buttons
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS user_id                uuid,
  ADD COLUMN IF NOT EXISTS name                   text,
  ADD COLUMN IF NOT EXISTS slug                   text,
  ADD COLUMN IF NOT EXISTS summary                text,
  ADD COLUMN IF NOT EXISTS design_state           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS thumbnail_url          text,
  ADD COLUMN IF NOT EXISTS share_token            text        DEFAULT encode(gen_random_bytes(16), 'hex'),
  ADD COLUMN IF NOT EXISTS updated_at             timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS board_width_mm         numeric(8,3)  NOT NULL DEFAULT 60.000,
  ADD COLUMN IF NOT EXISTS board_height_mm        numeric(8,3)  NOT NULL DEFAULT 45.000,
  ADD COLUMN IF NOT EXISTS board_thickness_mm     numeric(5,3)  NOT NULL DEFAULT 1.600,
  ADD COLUMN IF NOT EXISTS layers                 smallint      NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS min_trace_mm           numeric(6,3)  NOT NULL DEFAULT 0.200,
  ADD COLUMN IF NOT EXISTS min_clearance_mm       numeric(6,3)  NOT NULL DEFAULT 0.200,
  ADD COLUMN IF NOT EXISTS bom_total_usd          numeric(12,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS bom_total_inr          numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS confidence_score       smallint      NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS drc_note               text,
  ADD COLUMN IF NOT EXISTS active_stage           text          NOT NULL DEFAULT 'requirements',
  ADD COLUMN IF NOT EXISTS active_canvas_tab      text          NOT NULL DEFAULT 'block',
  ADD COLUMN IF NOT EXISTS active_inspector_tab   text          NOT NULL DEFAULT 'details',
  ADD COLUMN IF NOT EXISTS selected_part_ref      text,
  ADD COLUMN IF NOT EXISTS selected_alternative_id uuid,
  ADD COLUMN IF NOT EXISTS solder_mask_color      text          NOT NULL DEFAULT 'green',
  ADD COLUMN IF NOT EXISTS pcb_view_mode          text          NOT NULL DEFAULT 'copper',
  ADD COLUMN IF NOT EXISTS snap_to_grid           boolean       NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_nets_sidebar      boolean       NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS hidden_nets            text[]        NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN IF NOT EXISTS glb_storage_path       text,
  ADD COLUMN IF NOT EXISTS glb_url                text,
  ADD COLUMN IF NOT EXISTS last_error             text,
  ADD COLUMN IF NOT EXISTS generation_duration_ms int,
  ADD COLUMN IF NOT EXISTS is_public              boolean       NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS share_enabled          boolean       NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_archived            boolean       NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_starred             boolean       NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_opened_at         timestamptz   NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS archived_at            timestamptz;

-- Ensure name mirrors title for legacy rows
UPDATE public.projects SET name = title WHERE name IS NULL AND title IS NOT NULL;
UPDATE public.projects SET title = name WHERE (title IS NULL OR title = '') AND name IS NOT NULL;

-- Replace narrow old status CHECK constraint safely
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.projects'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.projects DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.projects
  ADD CONSTRAINT projects_status_check
    CHECK (status IN ('draft', 'pending', 'generating', 'done', 'failed', 'archived'));

ALTER TABLE public.projects
  DROP CONSTRAINT IF EXISTS projects_layers_check,
  ADD CONSTRAINT projects_layers_check
    CHECK (layers IN (1, 2, 4, 6, 8));

ALTER TABLE public.projects
  DROP CONSTRAINT IF EXISTS projects_confidence_check,
  ADD CONSTRAINT projects_confidence_check
    CHECK (confidence_score BETWEEN 0 AND 100);

ALTER TABLE public.projects
  DROP CONSTRAINT IF EXISTS projects_canvas_tab_check,
  ADD CONSTRAINT projects_canvas_tab_check
    CHECK (active_canvas_tab IN ('block', 'schematic', 'pcb', '3d'));

ALTER TABLE public.projects
  DROP CONSTRAINT IF EXISTS projects_inspector_tab_check,
  ADD CONSTRAINT projects_inspector_tab_check
    CHECK (active_inspector_tab IN ('details', 'verification', 'bom', 'alternatives'));

ALTER TABLE public.projects
  DROP CONSTRAINT IF EXISTS projects_solder_mask_check,
  ADD CONSTRAINT projects_solder_mask_check
    CHECK (solder_mask_color IN ('green', 'black', 'blue', 'red', 'purple'));

ALTER TABLE public.projects
  DROP CONSTRAINT IF EXISTS projects_pcb_view_mode_check,
  ADD CONSTRAINT projects_pcb_view_mode_check
    CHECK (pcb_view_mode IN ('copper', 'objects'));

-- Ensure share_token uniqueness even if table existed without it
CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_share_token_unique
  ON public.projects (share_token)
  WHERE share_token IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_projects_user_updated
  ON public.projects (user_id, updated_at DESC)
  WHERE is_archived = false;
CREATE INDEX IF NOT EXISTS idx_projects_status
  ON public.projects (status);
CREATE INDEX IF NOT EXISTS idx_projects_public_active
  ON public.projects (id)
  WHERE is_public = true AND share_enabled = true;
CREATE INDEX IF NOT EXISTS idx_projects_design_state_gin
  ON public.projects USING gin (design_state jsonb_path_ops);

DROP TRIGGER IF EXISTS trg_projects_updated_at ON public.projects;
CREATE TRIGGER trg_projects_updated_at
  BEFORE UPDATE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. PROJECT VERSIONS (immutable snapshots after generate / edit / reroute)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_versions (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  version_num  int         NOT NULL DEFAULT 1,
  design_state jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.project_versions
  ADD COLUMN IF NOT EXISTS label            text,
  ADD COLUMN IF NOT EXISTS summary          text,
  ADD COLUMN IF NOT EXISTS source           text NOT NULL DEFAULT 'generation'
    CHECK (source IN ('generation', 'edit', 'reroute', 'restore', 'manual')),
  ADD COLUMN IF NOT EXISTS confidence_score smallint
    CHECK (confidence_score IS NULL OR confidence_score BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS bom_total_usd    numeric(12,4),
  ADD COLUMN IF NOT EXISTS created_by       uuid;

CREATE UNIQUE INDEX IF NOT EXISTS idx_project_versions_project_num
  ON public.project_versions (project_id, version_num);
CREATE INDEX IF NOT EXISTS idx_project_versions_project_created
  ON public.project_versions (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_versions_created_by
  ON public.project_versions (created_by);

-- -----------------------------------------------------------------------------
-- 4. PIPELINE STAGES (left PipelineStepper sidebar — 9 stages)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_pipeline_stages (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  stage_id      text        NOT NULL
    CHECK (stage_id IN (
      'requirements', 'architecture', 'components', 'schematic',
      'placement', 'routing', 'verification', '3d', 'export'
    )),
  sort_order    smallint    NOT NULL,
  label         text        NOT NULL,
  short_code    text        NOT NULL,
  status        text        NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'done', 'warning', 'failed', 'skipped')),
  running_label text,
  detail        text,
  progress_pct  smallint    NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  output_json   jsonb       NOT NULL DEFAULT '{}'::jsonb,
  error_message text,
  started_at    timestamptz,
  completed_at  timestamptz,
  duration_ms   int,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, stage_id)
);

CREATE INDEX IF NOT EXISTS idx_pipeline_stages_project_order
  ON public.project_pipeline_stages (project_id, sort_order);

DROP TRIGGER IF EXISTS trg_pipeline_stages_updated_at ON public.project_pipeline_stages;
CREATE TRIGGER trg_pipeline_stages_updated_at
  BEFORE UPDATE ON public.project_pipeline_stages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. REQUIREMENTS (Stage 1 structured output + editable constraints)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_requirements (
  id               uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid          NOT NULL UNIQUE REFERENCES public.projects(id) ON DELETE CASCADE,
  raw_prompt       text          NOT NULL DEFAULT '',
  microcontroller  text,
  power_supply     text,
  power_budget_mw  numeric(10,2),
  operating_temp_c text,
  interfaces       text[]        NOT NULL DEFAULT ARRAY[]::text[],
  items            jsonb         NOT NULL DEFAULT '[]'::jsonb,
  max_width_mm     numeric(8,3)  NOT NULL DEFAULT 100.000,
  max_height_mm    numeric(8,3)  NOT NULL DEFAULT 80.000,
  layers           smallint      NOT NULL DEFAULT 2 CHECK (layers IN (1, 2, 4, 6, 8)),
  min_trace_mm     numeric(6,3)  NOT NULL DEFAULT 0.200,
  min_clearance_mm numeric(6,3)  NOT NULL DEFAULT 0.200,
  notes            text,
  created_at       timestamptz   NOT NULL DEFAULT now(),
  updated_at       timestamptz   NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_requirements_updated_at ON public.project_requirements;
CREATE TRIGGER trg_requirements_updated_at
  BEFORE UPDATE ON public.project_requirements
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. ARCHITECTURES + NODES + EDGES (Block Diagram tab)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.architectures (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  nodes      jsonb       NOT NULL DEFAULT '[]'::jsonb,
  edges      jsonb       NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_architectures_project
  ON public.architectures (project_id);

CREATE TABLE IF NOT EXISTS public.architecture_nodes (
  id         uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid          NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  node_key   text          NOT NULL,
  label      text          NOT NULL,
  sublabel   text,
  kind       text          NOT NULL DEFAULT 'io'
    CHECK (kind IN ('power', 'mcu', 'sensor', 'actuator', 'io', 'passive', 'rf', 'memory')),
  linked_ref text,
  x          numeric(10,2) NOT NULL DEFAULT 0,
  y          numeric(10,2) NOT NULL DEFAULT 0,
  w          numeric(10,2) NOT NULL DEFAULT 160,
  h          numeric(10,2) NOT NULL DEFAULT 64,
  metadata   jsonb         NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz   NOT NULL DEFAULT now(),
  updated_at timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (project_id, node_key)
);

CREATE INDEX IF NOT EXISTS idx_arch_nodes_project
  ON public.architecture_nodes (project_id);

DROP TRIGGER IF EXISTS trg_arch_nodes_updated_at ON public.architecture_nodes;
CREATE TRIGGER trg_arch_nodes_updated_at
  BEFORE UPDATE ON public.architecture_nodes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.architecture_edges (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  from_node_id text        NOT NULL,
  to_node_id   text        NOT NULL,
  net_name     text        NOT NULL,
  signal_type  text        NOT NULL DEFAULT 'signal',
  metadata     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_arch_edges_project
  ON public.architecture_edges (project_id);

-- -----------------------------------------------------------------------------
-- 7. COMPONENT LIBRARY (shared verified parts catalog + datasheets)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.component_library (
  id              uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  mfr_part_number text          UNIQUE NOT NULL,
  lcsc_part_num   text,
  name            text          NOT NULL,
  category        text          NOT NULL DEFAULT 'other',
  description     text,
  manufacturer    text,
  footprint       text,
  package         text,
  sym_kind        text          NOT NULL DEFAULT 'ic',
  pins            smallint      NOT NULL DEFAULT 2,
  unit_cost_usd   numeric(10,4) NOT NULL DEFAULT 0,
  datasheet_url   text,
  specs           jsonb         NOT NULL DEFAULT '[]'::jsonb,
  kicad_symbol    text,
  kicad_footprint text,
  step_model_url  text,
  in_stock        boolean       NOT NULL DEFAULT true,
  is_verified     boolean       NOT NULL DEFAULT true,
  created_at      timestamptz   NOT NULL DEFAULT now(),
  updated_at      timestamptz   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_component_library_category
  ON public.component_library (category);
CREATE INDEX IF NOT EXISTS idx_component_library_lcsc
  ON public.component_library (lcsc_part_num)
  WHERE lcsc_part_num IS NOT NULL;

DROP TRIGGER IF EXISTS trg_component_library_updated_at ON public.component_library;
CREATE TRIGGER trg_component_library_updated_at
  BEFORE UPDATE ON public.component_library
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 8. PROJECT COMPONENTS (Schematic + PCB + Details Inspector)
--    Keeps legacy `components` table intact AND adds full `project_components`
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.components (
  id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid          REFERENCES public.projects(id) ON DELETE CASCADE,
  ref           text          NOT NULL,
  name          text          NOT NULL,
  footprint     text,
  package       text,
  unit_cost     numeric(10,4),
  qty           int           DEFAULT 1,
  justification text,
  specs         jsonb,
  created_at    timestamptz   DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_components_project
  ON public.components (project_id);

CREATE TABLE IF NOT EXISTS public.project_components (
  id              uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid          NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  library_part_id uuid          REFERENCES public.component_library(id) ON DELETE SET NULL,
  ref             text          NOT NULL,
  name            text          NOT NULL,
  value           text,
  package         text,
  footprint       text,
  description     text,
  mfr_part_number text,
  lcsc_part_num   text,
  datasheet_url   text,
  ai_reasoning    text,
  specs           jsonb         NOT NULL DEFAULT '[]'::jsonb,
  qty             int           NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit_cost_usd   numeric(10,4) NOT NULL DEFAULT 0,
  unit_cost_inr   numeric(12,2) NOT NULL DEFAULT 0,
  sym_kind        text          NOT NULL DEFAULT 'ic',
  pins            smallint      NOT NULL DEFAULT 2,
  -- Schematic coordinates (SVG units)
  sx              numeric(10,2) NOT NULL DEFAULT 0,
  sy              numeric(10,2) NOT NULL DEFAULT 0,
  sw              numeric(10,2) NOT NULL DEFAULT 96,
  sh              numeric(10,2) NOT NULL DEFAULT 62,
  -- PCB coordinates (SVG units & physical mm)
  px              numeric(10,2) NOT NULL DEFAULT 0,
  py              numeric(10,2) NOT NULL DEFAULT 0,
  pw              numeric(10,2) NOT NULL DEFAULT 40,
  ph              numeric(10,2) NOT NULL DEFAULT 28,
  x_mm            numeric(10,3),
  y_mm            numeric(10,3),
  w_mm            numeric(10,3),
  h_mm            numeric(10,3),
  z_mm            numeric(8,3)  NOT NULL DEFAULT 1.600,
  rotation_deg    numeric(6,2)  NOT NULL DEFAULT 0,
  side            text          NOT NULL DEFAULT 'top' CHECK (side IN ('top', 'bottom')),
  layer           text          NOT NULL DEFAULT 'F.Cu' CHECK (layer IN ('F.Cu', 'B.Cu')),
  has_drc_warning boolean       NOT NULL DEFAULT false,
  drc_message     text,
  created_at      timestamptz   NOT NULL DEFAULT now(),
  updated_at      timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (project_id, ref)
);

CREATE INDEX IF NOT EXISTS idx_project_components_project
  ON public.project_components (project_id);
CREATE INDEX IF NOT EXISTS idx_project_components_library_part
  ON public.project_components (library_part_id)
  WHERE library_part_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_project_components_updated_at ON public.project_components;
CREATE TRIGGER trg_project_components_updated_at
  BEFORE UPDATE ON public.project_components
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 9. NETS & SCHEMATIC NETLIST (Schematic tab + Netlist export)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.nets (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid REFERENCES public.projects(id) ON DELETE CASCADE,
  from_ref   text NOT NULL,
  to_ref     text NOT NULL,
  net_name   text NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nets_project
  ON public.nets (project_id);

CREATE TABLE IF NOT EXISTS public.schematic_nets (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  net_name     text        NOT NULL,
  from_ref     text        NOT NULL,
  to_ref       text        NOT NULL,
  from_pin     text,
  to_pin       text,
  net_class    text        NOT NULL DEFAULT 'Default',
  is_hidden    boolean     NOT NULL DEFAULT false,
  waypoints    jsonb       NOT NULL DEFAULT '[]'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_schematic_nets_project
  ON public.schematic_nets (project_id);
CREATE INDEX IF NOT EXISTS idx_schematic_nets_name
  ON public.schematic_nets (project_id, net_name);

CREATE TABLE IF NOT EXISTS public.project_netlist_snapshots (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  version_id      uuid        REFERENCES public.project_versions(id) ON DELETE SET NULL,
  format          text        NOT NULL DEFAULT 'kicad' CHECK (format IN ('kicad', 'spice', 'json')),
  netlist_content text        NOT NULL,
  net_count       int         NOT NULL DEFAULT 0,
  node_count      int         NOT NULL DEFAULT 0,
  erc_status      text        NOT NULL DEFAULT 'pending',
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_netlist_snapshots_project
  ON public.project_netlist_snapshots (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_netlist_snapshots_version
  ON public.project_netlist_snapshots (version_id)
  WHERE version_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 10. PCB LAYOUT GEOMETRY (PCB Layout tab + Auto-Layout reroute)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pcb_layouts (
  id                 uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id         uuid         NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  version_id         uuid         REFERENCES public.project_versions(id) ON DELETE SET NULL,
  board_w_mm         numeric(8,3) NOT NULL DEFAULT 60.000,
  board_h_mm         numeric(8,3) NOT NULL DEFAULT 45.000,
  layers             smallint     NOT NULL DEFAULT 2 CHECK (layers IN (1, 2, 4, 6, 8)),
  data_source        text         NOT NULL DEFAULT 'computed' CHECK (data_source IN ('kicad', 'computed')),
  trace_widths_mm    jsonb        NOT NULL DEFAULT '{"Default":0.25,"Power":0.5,"RF":0.3}'::jsonb,
  net_index          jsonb        NOT NULL DEFAULT '{}'::jsonb,
  unrouted_airwires  int          NOT NULL DEFAULT 0,
  routed_pct         numeric(5,2) NOT NULL DEFAULT 100.00,
  is_current         boolean      NOT NULL DEFAULT true,
  kicad_pcb_path     text,
  raw_layout_json    jsonb        NOT NULL DEFAULT '{}'::jsonb,
  created_at         timestamptz  NOT NULL DEFAULT now(),
  updated_at         timestamptz  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pcb_layouts_project
  ON public.pcb_layouts (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pcb_layouts_current
  ON public.pcb_layouts (project_id)
  WHERE is_current = true;
CREATE INDEX IF NOT EXISTS idx_pcb_layouts_version
  ON public.pcb_layouts (version_id)
  WHERE version_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_pcb_layouts_updated_at ON public.pcb_layouts;
CREATE TRIGGER trg_pcb_layouts_updated_at
  BEFORE UPDATE ON public.pcb_layouts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.pcb_traces (
  id         uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  layout_id  uuid          NOT NULL REFERENCES public.pcb_layouts(id) ON DELETE CASCADE,
  project_id uuid          NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  net_name   text          NOT NULL,
  layer      text          NOT NULL DEFAULT 'F.Cu',
  x1_mm      numeric(10,4) NOT NULL,
  y1_mm      numeric(10,4) NOT NULL,
  x2_mm      numeric(10,4) NOT NULL,
  y2_mm      numeric(10,4) NOT NULL,
  width_mm   numeric(6,4)  NOT NULL DEFAULT 0.2500
);

CREATE INDEX IF NOT EXISTS idx_pcb_traces_layout  ON public.pcb_traces (layout_id);
CREATE INDEX IF NOT EXISTS idx_pcb_traces_project ON public.pcb_traces (project_id);

CREATE TABLE IF NOT EXISTS public.pcb_pads (
  id         uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  layout_id  uuid          NOT NULL REFERENCES public.pcb_layouts(id) ON DELETE CASCADE,
  project_id uuid          NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  ref        text          NOT NULL,
  pad_num    text          NOT NULL,
  net_name   text          NOT NULL DEFAULT '',
  layer      text          NOT NULL DEFAULT 'F.Cu',
  shape      text          NOT NULL DEFAULT 'rect',
  x_mm       numeric(10,4) NOT NULL,
  y_mm       numeric(10,4) NOT NULL,
  w_mm       numeric(8,4)  NOT NULL,
  h_mm       numeric(8,4)  NOT NULL,
  drill_mm   numeric(8,4)
);

CREATE INDEX IF NOT EXISTS idx_pcb_pads_layout  ON public.pcb_pads (layout_id);
CREATE INDEX IF NOT EXISTS idx_pcb_pads_project ON public.pcb_pads (project_id);

CREATE TABLE IF NOT EXISTS public.pcb_vias (
  id         uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  layout_id  uuid          NOT NULL REFERENCES public.pcb_layouts(id) ON DELETE CASCADE,
  project_id uuid          NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  net_name   text          NOT NULL DEFAULT '',
  x_mm       numeric(10,4) NOT NULL,
  y_mm       numeric(10,4) NOT NULL,
  outer_mm   numeric(8,4)  NOT NULL DEFAULT 0.6000,
  drill_mm   numeric(8,4)  NOT NULL DEFAULT 0.3000,
  from_layer text          NOT NULL DEFAULT 'F.Cu',
  to_layer   text          NOT NULL DEFAULT 'B.Cu'
);

CREATE INDEX IF NOT EXISTS idx_pcb_vias_layout  ON public.pcb_vias (layout_id);
CREATE INDEX IF NOT EXISTS idx_pcb_vias_project ON public.pcb_vias (project_id);

CREATE TABLE IF NOT EXISTS public.pcb_keepouts (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  layout_id  uuid        NOT NULL REFERENCES public.pcb_layouts(id) ON DELETE CASCADE,
  project_id uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  label      text        NOT NULL,
  layer      text        NOT NULL DEFAULT 'F.Cu',
  polygon    jsonb       NOT NULL, -- [[x_mm, y_mm], ...]
  reason     text
);

CREATE INDEX IF NOT EXISTS idx_pcb_keepouts_layout  ON public.pcb_keepouts (layout_id);
CREATE INDEX IF NOT EXISTS idx_pcb_keepouts_project ON public.pcb_keepouts (project_id);

CREATE TABLE IF NOT EXISTS public.pcb_mounting_holes (
  id         uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  layout_id  uuid          NOT NULL REFERENCES public.pcb_layouts(id) ON DELETE CASCADE,
  project_id uuid          NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  label      text,
  x_mm       numeric(10,4) NOT NULL,
  y_mm       numeric(10,4) NOT NULL,
  drill_mm   numeric(8,4)  NOT NULL DEFAULT 3.2000,
  pad_mm     numeric(8,4)  NOT NULL DEFAULT 6.0000,
  is_plated  boolean       NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_pcb_holes_layout  ON public.pcb_mounting_holes (layout_id);
CREATE INDEX IF NOT EXISTS idx_pcb_holes_project ON public.pcb_mounting_holes (project_id);

-- -----------------------------------------------------------------------------
-- 11. VERIFICATION RESULTS & CHECKS (Verify tab + Export confidence card)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.verification_results (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid        REFERENCES public.projects(id) ON DELETE CASCADE,
  checks     jsonb       NOT NULL DEFAULT '[]'::jsonb,
  confidence int,
  drc_note   text,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_verification_project
  ON public.verification_results (project_id);

CREATE TABLE IF NOT EXISTS public.verification_checks (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  verification_id uuid        NOT NULL REFERENCES public.verification_results(id) ON DELETE CASCADE,
  project_id      uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  check_name      text        NOT NULL,
  category        text        NOT NULL DEFAULT 'general'
    CHECK (category IN ('electrical', 'power', 'connectivity', 'erc', 'drc', 'manufacturing', 'thermal', 'general')),
  status          text        NOT NULL CHECK (status IN ('PASS', 'WARNING', 'FAIL', 'RUNNING')),
  score           smallint    NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
  violation_count int         NOT NULL DEFAULT 0,
  note            text,
  details         jsonb       NOT NULL DEFAULT '[]'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_verification_checks_ver
  ON public.verification_checks (verification_id);
CREATE INDEX IF NOT EXISTS idx_verification_checks_project
  ON public.verification_checks (project_id);

-- -----------------------------------------------------------------------------
-- 12. BOM SNAPSHOTS & LINE ITEMS (BOM tab + CSV Export)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.boms (
  id         uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid          REFERENCES public.projects(id) ON DELETE CASCADE,
  bom_csv    text          NOT NULL DEFAULT '',
  total_cost numeric(12,4) NOT NULL DEFAULT 0,
  created_at timestamptz   DEFAULT now()
);

ALTER TABLE public.boms
  ADD COLUMN IF NOT EXISTS currency      text          NOT NULL DEFAULT 'USD'
    CHECK (currency IN ('USD', 'INR', 'EUR')),
  ADD COLUMN IF NOT EXISTS total_usd     numeric(12,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_inr     numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exchange_rate numeric(10,4) NOT NULL DEFAULT 84.0000,
  ADD COLUMN IF NOT EXISTS line_count    int           NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_boms_project
  ON public.boms (project_id);

CREATE TABLE IF NOT EXISTS public.bom_items (
  id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  bom_id        uuid          NOT NULL REFERENCES public.boms(id) ON DELETE CASCADE,
  project_id    uuid          NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  ref           text          NOT NULL,
  name          text          NOT NULL,
  package       text,
  qty           int           NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit_cost_usd numeric(10,4) NOT NULL DEFAULT 0,
  total_usd     numeric(12,4) NOT NULL DEFAULT 0,
  total_inr     numeric(12,2) NOT NULL DEFAULT 0,
  lcsc_part_num text,
  mfr_part_num  text,
  datasheet_url text,
  sourcing_note text,
  created_at    timestamptz   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_bom_items_bom     ON public.bom_items (bom_id);
CREATE INDEX IF NOT EXISTS idx_bom_items_project ON public.bom_items (project_id);

-- -----------------------------------------------------------------------------
-- 13. DESIGN ALTERNATIVES (Alts tab — Design A / B / C + selection button)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_alternatives (
  id              uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid          NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  code            text          NOT NULL, -- e.g. 'A', 'B', 'C'
  title           text          NOT NULL,
  tag             text          NOT NULL, -- e.g. 'Cheapest', 'Low power', 'Smallest'
  cost_usd        numeric(12,4) NOT NULL DEFAULT 0,
  cost_inr        numeric(12,2) NOT NULL DEFAULT 0,
  power_mw        numeric(10,2),
  board_width_mm  numeric(8,3),
  board_height_mm numeric(8,3),
  layers          smallint      NOT NULL DEFAULT 2,
  part_count      int           NOT NULL DEFAULT 0,
  notes           text,
  is_recommended  boolean       NOT NULL DEFAULT false,
  is_selected     boolean       NOT NULL DEFAULT false,
  design_snapshot jsonb         NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz   NOT NULL DEFAULT now(),
  updated_at      timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (project_id, code)
);

CREATE INDEX IF NOT EXISTS idx_alternatives_project
  ON public.project_alternatives (project_id);

DROP TRIGGER IF EXISTS trg_alternatives_updated_at ON public.project_alternatives;
CREATE TRIGGER trg_alternatives_updated_at
  BEFORE UPDATE ON public.project_alternatives
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 14. CHAT HISTORY & CONVERSATIONAL EDIT COMMANDS (ChatDock)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.chat_history (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid        REFERENCES public.projects(id) ON DELETE CASCADE,
  role       text        NOT NULL CHECK (role IN ('user', 'system', 'assistant')),
  content    text        NOT NULL,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.chat_history
  ADD COLUMN IF NOT EXISTS message_type    text  NOT NULL DEFAULT 'text'
    CHECK (message_type IN ('text', 'status', 'warning', 'error', 'command', 'result')),
  ADD COLUMN IF NOT EXISTS metadata        jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS suggestion_used text,
  ADD COLUMN IF NOT EXISTS created_by      uuid;

CREATE INDEX IF NOT EXISTS idx_chat_history_project_created
  ON public.chat_history (project_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.edit_commands (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id        uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  chat_message_id   uuid        REFERENCES public.chat_history(id) ON DELETE SET NULL,
  command_text      text        NOT NULL,
  intent            text        NOT NULL DEFAULT 'edit'
    CHECK (intent IN ('generate', 'edit', 'move', 'resize', 'replace', 'add', 'remove', 'reroute', 'export', 'other')),
  status            text        NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'applied', 'failed', 'reverted')),
  target_refs       text[]      NOT NULL DEFAULT ARRAY[]::text[],
  parsed_params     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  before_version_id uuid        REFERENCES public.project_versions(id) ON DELETE SET NULL,
  after_version_id  uuid        REFERENCES public.project_versions(id) ON DELETE SET NULL,
  error_message     text,
  duration_ms       int,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_edit_commands_project
  ON public.edit_commands (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_edit_commands_chat
  ON public.edit_commands (chat_message_id)
  WHERE chat_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_edit_commands_before_ver
  ON public.edit_commands (before_version_id)
  WHERE before_version_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_edit_commands_after_ver
  ON public.edit_commands (after_version_id)
  WHERE after_version_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 15. 3D VIEW SETTINGS & MODELS (ThreeDView tab — mask swatches, camera, GLB)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_3d_settings (
  project_id        uuid        PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
  solder_mask_color text        NOT NULL DEFAULT 'green'
    CHECK (solder_mask_color IN ('green', 'black', 'blue', 'red', 'purple')),
  camera_preset     text        NOT NULL DEFAULT 'iso'
    CHECK (camera_preset IN ('iso', 'top', 'bottom', 'side', 'custom')),
  camera_position   jsonb       NOT NULL DEFAULT '{}'::jsonb,
  camera_target     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  auto_rotate       boolean     NOT NULL DEFAULT false,
  wireframe         boolean     NOT NULL DEFAULT false,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_3d_settings_updated_at ON public.project_3d_settings;
CREATE TRIGGER trg_3d_settings_updated_at
  BEFORE UPDATE ON public.project_3d_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.project_3d_models (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  version_id      uuid        REFERENCES public.project_versions(id) ON DELETE SET NULL,
  format          text        NOT NULL CHECK (format IN ('glb', 'gltf', 'step', 'stl')),
  storage_path    text,
  public_url      text,
  source          text        NOT NULL DEFAULT 'kicad' CHECK (source IN ('kicad', 'procedural', 'uploaded')),
  size_bytes      bigint,
  component_count int         NOT NULL DEFAULT 0,
  board_w_mm      numeric(8,3),
  board_h_mm      numeric(8,3),
  thickness_mm    numeric(5,3),
  is_current      boolean     NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_3d_models_project
  ON public.project_3d_models (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_3d_models_version
  ON public.project_3d_models (version_id)
  WHERE version_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 16. SHARE LINKS (header Share button)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_shares (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  token        text        NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(16), 'hex'),
  permission   text        NOT NULL DEFAULT 'view' CHECK (permission IN ('view', 'comment', 'clone')),
  label        text,
  view_count   int         NOT NULL DEFAULT 0,
  expires_at   timestamptz,
  revoked_at   timestamptz,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_project_shares_project
  ON public.project_shares (project_id);
CREATE INDEX IF NOT EXISTS idx_project_shares_active_token
  ON public.project_shares (token)
  WHERE revoked_at IS NULL;

-- -----------------------------------------------------------------------------
-- 17. EXPORTS & DOWNLOAD LOG (/export page — 8 artifacts + fab ZIP)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_exports (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  version_id    uuid        REFERENCES public.project_versions(id) ON DELETE SET NULL,
  artifact_name text        NOT NULL,
  artifact_key  text        NOT NULL
    CHECK (artifact_key IN (
      'schematic', 'pcb_layout', 'netlist', 'gerbers',
      'drill', 'bom', 'model_3d', 'design_report', 'fab_bundle'
    )),
  file_name     text        NOT NULL,
  format        text        NOT NULL, -- 'PDF','SVG','KICAD','NET','ZIP','CSV','STEP','HTML','GLB'
  mime_type     text,
  storage_path  text,
  public_url    text,
  size_bytes    bigint      NOT NULL DEFAULT 0,
  sha256        text,
  status        text        NOT NULL DEFAULT 'ready' CHECK (status IN ('pending', 'generating', 'ready', 'failed')),
  error_message text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, artifact_key)
);

CREATE INDEX IF NOT EXISTS idx_project_exports_project
  ON public.project_exports (project_id);
CREATE INDEX IF NOT EXISTS idx_project_exports_version
  ON public.project_exports (version_id)
  WHERE version_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_project_exports_updated_at ON public.project_exports;
CREATE TRIGGER trg_project_exports_updated_at
  BEFORE UPDATE ON public.project_exports
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.export_downloads (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  export_id     uuid        REFERENCES public.project_exports(id) ON DELETE SET NULL,
  artifact_name text        NOT NULL,
  downloaded_by uuid,
  downloaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_export_downloads_project
  ON public.export_downloads (project_id, downloaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_export_downloads_export
  ON public.export_downloads (export_id)
  WHERE export_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 18. PROMPT TEMPLATES & CHAT SUGGESTIONS (Landing page & ChatDock pills)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.prompt_templates (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text        UNIQUE NOT NULL,
  title       text        NOT NULL,
  category    text        NOT NULL DEFAULT 'general',
  prompt_text text        NOT NULL,
  board_hint  text,
  sort_order  smallint    NOT NULL DEFAULT 0,
  is_featured boolean     NOT NULL DEFAULT true,
  is_active   boolean     NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.chat_suggestions (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  label       text        UNIQUE NOT NULL,
  intent      text        NOT NULL DEFAULT 'edit',
  context     text        NOT NULL DEFAULT 'workspace',
  sort_order  smallint    NOT NULL DEFAULT 0,
  is_active   boolean     NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Seed landing page examples & chat pills (idempotent)
INSERT INTO public.prompt_templates (slug, title, category, prompt_text, board_hint, sort_order, is_featured)
VALUES
  (
    'esp32-irrigation',
    'ESP32 Smart Irrigation Controller',
    'iot',
    'Design an ESP32-based smart irrigation controller with soil moisture sensor, DHT22 temp/humidity sensor, 12V relay driver, USB-C 5V power, and 3.3V LDO regulator.',
    '48 × 36 mm · 2L',
    1,
    true
  ),
  (
    'led-blinker',
    '555 LED Blinker',
    'starter',
    'Design a simple NE555 timer LED blinker PCB powered by 5V USB-C with adjustable potentiometer speed control and status indicator.',
    '30 × 25 mm · 2L',
    2,
    true
  ),
  (
    'bme280-weather-station',
    'BME280 Weather Station',
    'sensor',
    'Design a compact low-power ESP32-C3 BME280 weather station with I2C OLED display header, LiPo battery charger, and 3.3V buck regulator.',
    '45 × 35 mm · 2L',
    3,
    true
  )
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.chat_suggestions (label, intent, context, sort_order)
VALUES
  ('Make the board 20% smaller', 'resize', 'workspace', 1),
  ('Move U1 to the center', 'move', 'workspace', 2),
  ('Replace U2 with TPS62203', 'replace', 'workspace', 3),
  ('Add a status LED on GPIO2', 'add', 'workspace', 4),
  ('Move USB-C to the left edge', 'move', 'workspace', 5),
  ('Switch to a 4-layer stackup', 'edit', 'workspace', 6),
  ('Reduce BOM cost by 15%', 'edit', 'workspace', 7)
ON CONFLICT (label) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 19. VIEWS (security_invoker = true so RLS always applies!)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_project_summaries
WITH (security_invoker = true) AS
SELECT
  p.id,
  p.user_id,
  COALESCE(NULLIF(p.name, ''), p.title) AS display_name,
  p.title,
  p.slug,
  p.prompt,
  p.status,
  p.board_width_mm,
  p.board_height_mm,
  p.layers,
  p.bom_total_usd,
  p.bom_total_inr,
  p.confidence_score,
  p.active_stage,
  p.active_canvas_tab,
  p.solder_mask_color,
  p.is_public,
  p.share_enabled,
  p.is_starred,
  p.is_archived,
  p.thumbnail_url,
  p.glb_url,
  p.created_at,
  p.updated_at,
  p.last_opened_at,
  (SELECT count(*) FROM public.project_components pc WHERE pc.project_id = p.id) AS part_count,
  (SELECT count(*) FROM public.schematic_nets sn WHERE sn.project_id = p.id)     AS net_count,
  (SELECT count(*) FROM public.project_versions pv WHERE pv.project_id = p.id)   AS version_count,
  (SELECT count(*) FROM public.project_exports pe WHERE pe.project_id = p.id)    AS export_count,
  (SELECT count(*) FROM public.project_pipeline_stages ps
    WHERE ps.project_id = p.id AND ps.status IN ('done', 'warning'))             AS stages_done_count
FROM public.projects p;

-- -----------------------------------------------------------------------------
-- 20. HELPER RPC FUNCTIONS (safe search_path, atomic updates)
-- -----------------------------------------------------------------------------

-- Atomically save a new immutable version snapshot (prevents version_num race)
CREATE OR REPLACE FUNCTION public.record_project_version(
  p_project_id       uuid,
  p_design_state     jsonb,
  p_source           text DEFAULT 'generation',
  p_label            text DEFAULT NULL,
  p_summary          text DEFAULT NULL,
  p_confidence_score smallint DEFAULT NULL,
  p_bom_total_usd    numeric DEFAULT NULL
)
RETURNS public.project_versions
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_next_num int;
  v_row      public.project_versions;
BEGIN
  -- Serialize version numbering per project
  PERFORM 1 FROM public.projects WHERE id = p_project_id FOR UPDATE;

  SELECT COALESCE(MAX(version_num), 0) + 1
    INTO v_next_num
    FROM public.project_versions
   WHERE project_id = p_project_id;

  INSERT INTO public.project_versions (
    project_id, version_num, design_state, source, label,
    summary, confidence_score, bom_total_usd, created_by
  )
  VALUES (
    p_project_id, v_next_num, p_design_state, p_source, p_label,
    p_summary, p_confidence_score, p_bom_total_usd, (select auth.uid())
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- Lightweight UI state save (active tabs, selected part, mask color, hidden nets)
CREATE OR REPLACE FUNCTION public.touch_project_ui_state(
  p_project_id           uuid,
  p_active_stage         text DEFAULT NULL,
  p_active_canvas_tab    text DEFAULT NULL,
  p_active_inspector_tab text DEFAULT NULL,
  p_selected_part_ref    text DEFAULT NULL,
  p_clear_selected       boolean DEFAULT false,
  p_solder_mask_color    text DEFAULT NULL,
  p_pcb_view_mode        text DEFAULT NULL,
  p_snap_to_grid         boolean DEFAULT NULL,
  p_show_nets_sidebar    boolean DEFAULT NULL,
  p_hidden_nets          text[] DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.projects
     SET active_stage         = COALESCE(p_active_stage, active_stage),
         active_canvas_tab    = COALESCE(p_active_canvas_tab, active_canvas_tab),
         active_inspector_tab = COALESCE(p_active_inspector_tab, active_inspector_tab),
         selected_part_ref    = CASE
                                  WHEN p_clear_selected THEN NULL
                                  ELSE COALESCE(p_selected_part_ref, selected_part_ref)
                                END,
         solder_mask_color    = COALESCE(p_solder_mask_color, solder_mask_color),
         pcb_view_mode        = COALESCE(p_pcb_view_mode, pcb_view_mode),
         snap_to_grid         = COALESCE(p_snap_to_grid, snap_to_grid),
         show_nets_sidebar    = COALESCE(p_show_nets_sidebar, show_nets_sidebar),
         hidden_nets          = COALESCE(p_hidden_nets, hidden_nets),
         last_opened_at       = now()
   WHERE id = p_project_id;
END;
$$;

-- Initialize the 9 default PipelineStepper stages for a new project
CREATE OR REPLACE FUNCTION public.init_project_pipeline_stages(p_project_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.project_pipeline_stages (project_id, stage_id, sort_order, label, short_code, status)
  VALUES
    (p_project_id, 'requirements', 1, 'Requirement Extraction', 'REQ',  'pending'),
    (p_project_id, 'architecture', 2, 'Architecture',           'ARCH', 'pending'),
    (p_project_id, 'components',   3, 'Components',             'BOM',  'pending'),
    (p_project_id, 'schematic',    4, 'Schematic',              'SCH',  'pending'),
    (p_project_id, 'placement',    5, 'Placement',              'PLC',  'pending'),
    (p_project_id, 'routing',      6, 'Routing',                'RTE',  'pending'),
    (p_project_id, 'verification', 7, 'Verification',           'VRF',  'pending'),
    (p_project_id, '3d',           8, '3D View',                '3D',   'pending'),
    (p_project_id, 'export',       9, 'Export',                 'EXP',  'pending')
  ON CONFLICT (project_id, stage_id) DO NOTHING;
END;
$$;

-- -----------------------------------------------------------------------------
-- 21. ROW LEVEL SECURITY (RLS) + EXPLICIT GRANTS
-- -----------------------------------------------------------------------------

-- Enable RLS on every public table
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'profiles',
    'projects',
    'project_versions',
    'project_pipeline_stages',
    'project_requirements',
    'architectures',
    'architecture_nodes',
    'architecture_edges',
    'component_library',
    'components',
    'project_components',
    'nets',
    'schematic_nets',
    'project_netlist_snapshots',
    'pcb_layouts',
    'pcb_traces',
    'pcb_pads',
    'pcb_vias',
    'pcb_keepouts',
    'pcb_mounting_holes',
    'verification_results',
    'verification_checks',
    'boms',
    'bom_items',
    'project_alternatives',
    'chat_history',
    'edit_commands',
    'project_3d_settings',
    'project_3d_models',
    'project_shares',
    'project_exports',
    'export_downloads',
    'prompt_templates',
    'chat_suggestions'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- Drop any legacy overly-permissive policies before installing strict ones
DO $$
DECLARE
  t text;
  old_pol text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'profiles', 'projects', 'project_versions',
    'architectures', 'components', 'nets',
    'verification_results', 'boms', 'chat_history'
  ]
  LOOP
    FOREACH old_pol IN ARRAY ARRAY[
      'anon_all_' || t,
      'service_role_all',
      'users_own_' || t,
      'users_own_profile',
      'users_own_versions'
    ]
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', old_pol, t);
    END LOOP;
  END LOOP;
END $$;

-- profiles: users can read/insert/update only their own profile
DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
DROP POLICY IF EXISTS "profiles_service_role_all" ON public.profiles;

CREATE POLICY "profiles_select_own"
  ON public.profiles FOR SELECT TO authenticated
  USING (id = (select auth.uid()));

CREATE POLICY "profiles_insert_own"
  ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (id = (select auth.uid()));

CREATE POLICY "profiles_update_own"
  ON public.profiles FOR UPDATE TO authenticated
  USING (id = (select auth.uid()))
  WITH CHECK (id = (select auth.uid()));

CREATE POLICY "profiles_service_role_all"
  ON public.profiles FOR ALL TO service_role
  USING (true) WITH CHECK (true);

-- projects: owner full CRUD, public read if explicitly shared, service_role full
DROP POLICY IF EXISTS "projects_select_own_or_shared" ON public.projects;
DROP POLICY IF EXISTS "projects_insert_own"           ON public.projects;
DROP POLICY IF EXISTS "projects_update_own"           ON public.projects;
DROP POLICY IF EXISTS "projects_delete_own"           ON public.projects;
DROP POLICY IF EXISTS "projects_service_role_all"     ON public.projects;

CREATE POLICY "projects_select_own_or_shared"
  ON public.projects FOR SELECT TO anon, authenticated
  USING (
    (is_public = true AND share_enabled = true)
    OR user_id = (select auth.uid())
  );

CREATE POLICY "projects_insert_own"
  ON public.projects FOR INSERT TO authenticated
  WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "projects_update_own"
  ON public.projects FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "projects_delete_own"
  ON public.projects FOR DELETE TO authenticated
  USING (user_id = (select auth.uid()));

CREATE POLICY "projects_service_role_all"
  ON public.projects FOR ALL TO service_role
  USING (true) WITH CHECK (true);

-- Generic owner + public-share RLS for every project-scoped child table
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'project_versions',
    'project_pipeline_stages',
    'project_requirements',
    'architectures',
    'architecture_nodes',
    'architecture_edges',
    'components',
    'project_components',
    'nets',
    'schematic_nets',
    'project_netlist_snapshots',
    'pcb_layouts',
    'pcb_traces',
    'pcb_pads',
    'pcb_vias',
    'pcb_keepouts',
    'pcb_mounting_holes',
    'verification_results',
    'verification_checks',
    'boms',
    'bom_items',
    'project_alternatives',
    'chat_history',
    'edit_commands',
    'project_3d_settings',
    'project_3d_models',
    'project_shares',
    'project_exports',
    'export_downloads'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_own_or_shared', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert_own', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update_own', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete_own', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_service_role_all', t);

    -- Read: owner OR explicitly shared public project (never expose share tokens publicly)
    IF t = 'project_shares' THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = %I.project_id AND p.user_id = (select auth.uid())))',
        t || '_select_own_or_shared', t, t
      );
    ELSE
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = %I.project_id AND ((p.is_public = true AND p.share_enabled = true) OR p.user_id = (select auth.uid()))))',
        t || '_select_own_or_shared', t, t
      );
    END IF;

    -- Insert / Update / Delete: authenticated project owner only
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = %I.project_id AND p.user_id = (select auth.uid())))',
      t || '_insert_own', t, t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = %I.project_id AND p.user_id = (select auth.uid()))) WITH CHECK (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = %I.project_id AND p.user_id = (select auth.uid())))',
      t || '_update_own', t, t, t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = %I.project_id AND p.user_id = (select auth.uid())))',
      t || '_delete_own', t, t
    );

    -- Backend service role full access
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
      t || '_service_role_all', t
    );
  END LOOP;
END $$;

-- Catalog & seed tables: public read-only, service_role write
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['component_library', 'prompt_templates', 'chat_suggestions']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_public_read', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_service_role_all', t);

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO anon, authenticated USING (true)',
      t || '_public_read', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
      t || '_service_role_all', t
    );
  END LOOP;
END $$;

-- Explicit schema & table grants for Data API
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT SELECT ON public.component_library, public.prompt_templates, public.chat_suggestions
  TO anon, authenticated;

GRANT SELECT ON public.projects, public.project_versions, public.project_pipeline_stages,
  public.project_requirements, public.architectures, public.architecture_nodes,
  public.architecture_edges, public.components, public.project_components,
  public.nets, public.schematic_nets, public.project_netlist_snapshots,
  public.pcb_layouts, public.pcb_traces, public.pcb_pads, public.pcb_vias,
  public.pcb_keepouts, public.pcb_mounting_holes, public.verification_results,
  public.verification_checks, public.boms, public.bom_items,
  public.project_alternatives, public.chat_history, public.edit_commands,
  public.project_3d_settings, public.project_3d_models, public.project_exports,
  public.export_downloads, public.v_project_summaries
  TO anon, authenticated;

GRANT SELECT ON public.profiles, public.project_shares TO authenticated;

GRANT INSERT, UPDATE, DELETE ON public.profiles, public.projects, public.project_versions,
  public.project_pipeline_stages, public.project_requirements, public.architectures,
  public.architecture_nodes, public.architecture_edges, public.components,
  public.project_components, public.nets, public.schematic_nets,
  public.project_netlist_snapshots, public.pcb_layouts, public.pcb_traces,
  public.pcb_pads, public.pcb_vias, public.pcb_keepouts, public.pcb_mounting_holes,
  public.verification_results, public.verification_checks, public.boms,
  public.bom_items, public.project_alternatives, public.chat_history,
  public.edit_commands, public.project_3d_settings, public.project_3d_models,
  public.project_shares, public.project_exports, public.export_downloads
  TO authenticated;

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON FUNCTION public.record_project_version(uuid, jsonb, text, text, text, smallint, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.touch_project_ui_state(uuid, text, text, text, text, boolean, text, text, boolean, boolean, text[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.init_project_pipeline_stages(uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 22. STORAGE BUCKET FOR PROJECT ARTIFACTS (GLB, Gerbers, ZIP, STEP, SVG, HTML)
--     Path convention: {user_id}/{project_id}/{artifact_file}
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'project-artifacts',
      'project-artifacts',
      false,
      52428800, -- 50 MB per artifact
      ARRAY[
        'model/gltf-binary',
        'model/gltf+json',
        'model/step',
        'application/zip',
        'application/pdf',
        'image/svg+xml',
        'image/png',
        'text/csv',
        'text/html',
        'text/plain',
        'application/octet-stream'
      ]
    )
    ON CONFLICT (id) DO NOTHING;

    DROP POLICY IF EXISTS "artifacts_owner_select" ON storage.objects;
    DROP POLICY IF EXISTS "artifacts_owner_insert" ON storage.objects;
    DROP POLICY IF EXISTS "artifacts_owner_update" ON storage.objects;
    DROP POLICY IF EXISTS "artifacts_owner_delete" ON storage.objects;

    CREATE POLICY "artifacts_owner_select"
      ON storage.objects FOR SELECT TO authenticated
      USING (
        bucket_id = 'project-artifacts'
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    CREATE POLICY "artifacts_owner_insert"
      ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'project-artifacts'
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    CREATE POLICY "artifacts_owner_update"
      ON storage.objects FOR UPDATE TO authenticated
      USING (
        bucket_id = 'project-artifacts'
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      )
      WITH CHECK (
        bucket_id = 'project-artifacts'
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    CREATE POLICY "artifacts_owner_delete"
      ON storage.objects FOR DELETE TO authenticated
      USING (
        bucket_id = 'project-artifacts'
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping storage.objects policies (insufficient privilege)';
END $$;

COMMIT;
