-- Pieces that stand free on the floor (Phase 3 V4): a sofa, a table, a chair, a rug. A line of a design stands
-- against a wall (0058), or on the floor of its room: where its middle is, measured from the top left corner of
-- the room's own box on the plan, and how far it is turned, a quarter turn at a time. Never both. Four more kinds
-- of module, for a design's line and for a catalogue item.
ALTER TABLE app.design_items DROP CONSTRAINT design_items_shape_kind_check;
ALTER TABLE app.design_items ADD CONSTRAINT design_items_shape_kind_check
  CHECK (shape_kind IN ('box','wardrobe','loft','base_unit','wall_unit','tall_unit','tv_unit','shoe_rack',
                        'crockery_unit','study_table','cot','panel','sofa','table','chair','rug'));
ALTER TABLE app.catalog_items DROP CONSTRAINT catalog_items_shape_kind_check;
ALTER TABLE app.catalog_items ADD CONSTRAINT catalog_items_shape_kind_check
  CHECK (shape_kind IN ('box','wardrobe','loft','base_unit','wall_unit','tall_unit','tv_unit','shoe_rack',
                        'crockery_unit','study_table','cot','panel','sofa','table','chair','rug'));
ALTER TABLE app.design_items
  ADD COLUMN floor_x_mm numeric(14, 3) CHECK (floor_x_mm >= 0),
  ADD COLUMN floor_y_mm numeric(14, 3) CHECK (floor_y_mm >= 0),
  ADD COLUMN turn_deg smallint CHECK (turn_deg IN (0, 90, 180, 270)),
  ADD CONSTRAINT design_items_on_floor
    CHECK ((floor_x_mm IS NULL) = (floor_y_mm IS NULL) AND (floor_x_mm IS NULL) = (turn_deg IS NULL)),
  ADD CONSTRAINT design_items_one_place CHECK (wall_key IS NULL OR floor_x_mm IS NULL);
