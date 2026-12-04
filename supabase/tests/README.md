# Database rule tests

Runs the full purchase → gate → batch → sorting → production → bag → close →
bill → sale scenario against a plain PostgreSQL 15/16, as different staff roles,
and checks every control rule (24 "must refuse" checks).

```bash
createdb ecorec_test
psql -d ecorec_test -f supabase/tests/00_supabase_stub.sql   # fake auth schema/roles (NOT for Supabase)
psql -d ecorec_test -f database-schema.sql
psql -d ecorec_test -f supabase/migrations/002_core_upgrade.sql
psql -d ecorec_test -f supabase/tests/10_scenario.sql        # every line marked PASS; script stops on any failure
```
Never run the stub file on the real Supabase project.
