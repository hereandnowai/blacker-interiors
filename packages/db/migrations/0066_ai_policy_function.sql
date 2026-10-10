-- A workspace chooses its own AI policy: every approved provider ("on"), Groq only, or none ("off"). The app role
-- cannot write platform.tenants, and the change has to be in the same transaction as its audit event, so it goes
-- through this function: it changes the policy of the current tenant's own row and nothing else. The pilot's
-- switch (ai_enabled) is not touched here; only the platform's owner turns that.
CREATE FUNCTION platform.set_tenant_ai_policy(p_policy text)
RETURNS text LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = platform, pg_temp AS $$
  UPDATE tenants SET ai_policy = p_policy, updated_at = now()
   WHERE id = app.current_tenant()
  RETURNING ai_policy
$$;
REVOKE ALL ON FUNCTION platform.set_tenant_ai_policy(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.set_tenant_ai_policy(text) TO designos_app;
