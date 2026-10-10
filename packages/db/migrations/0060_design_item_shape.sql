-- How a line of a design is built and where it hangs (Phase 3 V2): what kind of module it is (a wardrobe has
-- doors and a skirting, a base unit a countertop), how far its foot is from the floor (a loft, a wall unit), and
-- its finish as a colour. The 3D view and the renders are drawn from these; no price depends on them.
ALTER TABLE app.design_items
  ADD COLUMN shape_kind text NOT NULL DEFAULT 'box'
    CHECK (shape_kind IN ('box','wardrobe','loft','base_unit','wall_unit','tall_unit','tv_unit','shoe_rack',
                          'crockery_unit','study_table','cot','panel')),
  ADD COLUMN floor_mm numeric(14, 3) CHECK (floor_mm >= 0),
  ADD COLUMN finish text CHECK (finish ~ '^#[0-9a-f]{6}$');
