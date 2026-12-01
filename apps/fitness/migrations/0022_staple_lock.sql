-- 0022_staple_lock.sql
-- Staple lock: daily staple portions that auto-fill so users only adjust protein & veg.
-- roti_count: number of rotis/rotlas/bhakris per day
-- rice_cups: cups of cooked rice per day
-- other_g: grams of other staple (idli, dosa, thepla, etc.)
-- other_label: label for the other staple (e.g., "idli", "dosa", "thepla")

ALTER TABLE fitness_profiles ADD COLUMN staple_roti_count INTEGER;
ALTER TABLE fitness_profiles ADD COLUMN staple_rice_cups REAL;
ALTER TABLE fitness_profiles ADD COLUMN staple_other_g INTEGER;
ALTER TABLE fitness_profiles ADD COLUMN staple_other_label TEXT;