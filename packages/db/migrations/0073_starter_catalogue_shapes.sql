-- The starter catalogue's modules say what kind of piece each is (Phase 3: a first furnishing by rule). A design
-- that is furnished by rule takes the firm's own catalogue item for each kind of piece, so that its first
-- estimate has the firm's rate. Workspaces that were given the starter catalogue before items had a kind get it
-- here, by the starter's own codes; an item whose kind someone has set already is left as it is.
UPDATE app.catalog_items i
   SET shape_kind = s.kind
  FROM (VALUES ('K-LOFT','loft'), ('K-WALL','wall_unit'), ('K-BASE','base_unit'), ('K-TALL','tall_unit'),
               ('WARDROBE','wardrobe'), ('TV-UNIT','tv_unit'), ('SHOE-RACK','shoe_rack'), ('STUDY','study_table'))
       AS s(code, kind)
 WHERE i.code = s.code AND i.category = 'module' AND i.shape_kind IS NULL;
