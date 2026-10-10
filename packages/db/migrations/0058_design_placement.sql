-- Where a module stands (PRD M4; Phase 3 S5 part 2): against which wall of its room, and how far from the room's
-- corner along that wall. Both are empty for a line that is only listed; with them, the 3D view shows the module
-- where it stands and the design says when it does not fit. The wall is named by its id in the floor plan.
ALTER TABLE app.design_items
  ADD COLUMN wall_key text CHECK (length(wall_key) BETWEEN 1 AND 64),
  ADD COLUMN offset_mm numeric(14, 3) CHECK (offset_mm >= 0),
  ADD CONSTRAINT design_items_placed CHECK ((wall_key IS NULL) = (offset_mm IS NULL));
