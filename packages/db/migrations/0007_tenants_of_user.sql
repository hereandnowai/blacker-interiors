-- 0007: the tenant switcher needs "which tenants does this user belong to" before any tenant context exists.
-- SECURITY DEFINER returns only what the switcher shows, and only for active tenants and active memberships.
CREATE FUNCTION platform.tenants_of_user(p_user uuid)
RETURNS TABLE (id uuid, slug text, name text, default_locale text, role_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = platform, app, pg_temp AS $$
  SELECT t.id, t.slug, t.name, t.default_locale, r.key
    FROM app.memberships m
    JOIN platform.tenants t ON t.id = m.tenant_id
    JOIN app.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
   WHERE m.user_id = p_user AND m.status = 'active' AND t.status IN ('trial', 'active')
   ORDER BY t.name
$$;
REVOKE ALL ON FUNCTION platform.tenants_of_user(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.tenants_of_user(uuid) TO designos_app, designos_platform;
