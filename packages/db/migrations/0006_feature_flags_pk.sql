-- 0006: every table needs a primary key (logical replication, Prisma and operational tooling all assume one).
ALTER TABLE platform.feature_flags ADD COLUMN id uuid PRIMARY KEY DEFAULT gen_random_uuid();
