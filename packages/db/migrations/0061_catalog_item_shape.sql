-- How a catalogue item is built and what size it usually is (Phase 3 V2; P3-Q4): its kind (a wardrobe, a base
-- unit, a study table) and its usual width, depth and height in millimetres. A line of a design that is picked
-- from the catalogue starts with these; the 3D view and the renders are drawn from them. No price depends on
-- them: an item is still priced by what the quote measures.
ALTER TABLE app.catalog_items
  ADD COLUMN shape_kind text
    CHECK (shape_kind IN ('box','wardrobe','loft','base_unit','wall_unit','tall_unit','tv_unit','shoe_rack',
                          'crockery_unit','study_table','cot','panel')),
  ADD COLUMN usual_width_mm numeric(14, 3) CHECK (usual_width_mm > 0),
  ADD COLUMN usual_depth_mm numeric(14, 3) CHECK (usual_depth_mm > 0),
  ADD COLUMN usual_height_mm numeric(14, 3) CHECK (usual_height_mm > 0);
