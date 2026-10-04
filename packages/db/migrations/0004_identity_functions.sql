-- 0004: identity resolution used by the API BEFORE a tenant context exists (a token is verified first, then the user is found).
-- SECURITY DEFINER keeps platform.users fenced for the app role: it can only ask "who is this token's subject".

-- Finds the user for a verified Keycloak subject. First login: links the subject to a pre-provisioned user with the same
-- verified email. A user that already has a different subject is never re-linked (prevents account takeover by email).
CREATE FUNCTION platform.resolve_user_for_login(p_sub text, p_email text, p_email_verified boolean)
RETURNS TABLE (id uuid, email text) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = platform, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  SELECT u.id INTO v_id FROM users u WHERE u.keycloak_sub = p_sub AND u.status = 'active';
  IF v_id IS NULL AND p_email_verified AND p_email IS NOT NULL THEN
    UPDATE users u SET keycloak_sub = p_sub, updated_at = now()
     WHERE lower(u.email) = lower(p_email) AND u.keycloak_sub IS NULL AND u.status = 'active'
     RETURNING u.id INTO v_id;
  END IF;
  IF v_id IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT u.id, u.email FROM users u WHERE u.id = v_id;
END $$;

CREATE FUNCTION platform.platform_role_of(p_user uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = platform, pg_temp AS $$
  SELECT pu.role FROM platform_users pu
   WHERE pu.user_id = p_user AND (pu.role = 'super_admin' OR pu.support_access_expires_at > now())
$$;

REVOKE ALL ON FUNCTION platform.resolve_user_for_login(text, text, boolean), platform.platform_role_of(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.resolve_user_for_login(text, text, boolean), platform.platform_role_of(uuid) TO designos_app, designos_platform;
