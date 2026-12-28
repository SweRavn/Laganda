-- Where the money goes (D.2, ADR 0083): what the club has chosen for the
-- page its members see. The figures have no table: they are read from the
-- budget's outcomes (ADR 0076).

CREATE TABLE public.money_flow_settings (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  -- Who sees the figures: every member, or those who read the club's budget.
  audience text DEFAULT 'members' NOT NULL
    CONSTRAINT money_flow_settings_audience CHECK (audience IN ('members', 'board')),
  -- How the club's shared costs are divided over its groups.
  sharing text DEFAULT 'none' NOT NULL
    CONSTRAINT money_flow_settings_sharing CHECK (sharing IN ('none', 'members', 'hours', 'shares')),
  -- The board's own words beside the figures.
  comment text CONSTRAINT money_flow_settings_comment
    CHECK (char_length(btrim(comment)) BETWEEN 1 AND 2000),
  -- The first day the members see it: 30 days after the board was told
  -- (worker, money_flow:announce). Null: the board has not been told yet.
  visible_from date,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT money_flow_settings_club_unique UNIQUE (club_id)
);

-- The shares the club writes itself; a group without one takes no part.
CREATE TABLE public.money_flow_shares (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid NOT NULL,
  share integer NOT NULL CONSTRAINT money_flow_shares_share CHECK (share BETWEEN 1 AND 1000),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT money_flow_shares_unique UNIQUE (club_id, group_id),
  CONSTRAINT money_flow_shares_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE
);

SELECT app.enable_tenant_rls('public.money_flow_settings'),
  app.enable_updated_at('public.money_flow_settings'),
  history.enable_history('public.money_flow_settings');
SELECT app.enable_tenant_rls('public.money_flow_shares'),
  app.enable_updated_at('public.money_flow_shares'),
  history.enable_history('public.money_flow_shares');
-- The daily job looks for the clubs whose board has not been told.
CREATE POLICY system_read ON public.money_flow_settings FOR SELECT USING (app.is_system());
