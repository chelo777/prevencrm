-- 062_profile_privilege_guard.sql — el navegador no puede cambiar rol, cuenta
-- ni las columnas de control de un perfil.
--
-- El problema (GHSA-fg5p-2qc3-jmxr en el proyecto original, sus migraciones
-- 034/047/055, que este fork nunca recibió): la policy `profiles_update` solo
-- exige `auth.uid() = user_id`. La RLS decide QUÉ FILAS, no QUÉ COLUMNAS, así
-- que cualquier asesor podía, desde el navegador:
--
--   UPDATE profiles SET account_role = 'owner' WHERE user_id = auth.uid();
--   UPDATE profiles SET blocked = false, lead_cap = 9999, allowed_modules = ...
--
-- La solución: un trigger que rechaza esos cambios cuando quien escribe es el
-- rol `authenticated` (el navegador). Los escritores legítimos no se ven
-- afectados: las RPC de miembros (set_member_*, remove_account_member,
-- redeem_invitation, transfer_account_ownership, handle_new_user) son SECURITY
-- DEFINER de `postgres`, y el servidor escribe como `service_role`.
--
-- OJO: la función NO debe ser SECURITY DEFINER (current_user pasaría a ser el
-- dueño y el control no vería al navegador). Si alguna vez se agrega una RPC
-- que no sea DEFINER y deba escribir estas columnas, hay que revisar esto.

CREATE OR REPLACE FUNCTION public.enforce_profile_privilege_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'Los perfiles los crea el alta de usuario; no se insertan directamente'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.account_role IS DISTINCT FROM OLD.account_role
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.allowed_modules IS DISTINCT FROM OLD.allowed_modules
     OR NEW.blocked IS DISTINCT FROM OLD.blocked
     OR NEW.lead_cap IS DISTINCT FROM OLD.lead_cap
     OR NEW.is_lead_buyer IS DISTINCT FROM OLD.is_lead_buyer
     OR NEW.receiving_leads IS DISTINCT FROM OLD.receiving_leads
     OR NEW.receiving_since IS DISTINCT FROM OLD.receiving_since
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'Rol, cuenta y permisos del perfil solo se cambian desde Miembros'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_profile_privilege_columns() OWNER TO postgres;

DROP TRIGGER IF EXISTS enforce_profile_privilege_columns ON public.profiles;
CREATE TRIGGER enforce_profile_privilege_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_privilege_columns();

-- El alta la hace handle_new_user (DEFINER): la policy de INSERT sobraba.
DROP POLICY IF EXISTS profiles_insert ON public.profiles;

-- Mismo criterio para la identidad de la cuenta: el dueño solo cambia con
-- transfer_account_ownership.
CREATE OR REPLACE FUNCTION public.enforce_account_identity_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
      OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at)
     AND current_user = 'authenticated'
  THEN
    RAISE EXCEPTION 'El dueño de la cuenta solo se cambia con la transferencia de propiedad'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_account_identity_columns() OWNER TO postgres;

DROP TRIGGER IF EXISTS enforce_account_identity_columns ON public.accounts;
CREATE TRIGGER enforce_account_identity_columns
  BEFORE UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_account_identity_columns();

-- Funciones internas SECURITY DEFINER: solo el servidor. Estaban ejecutables
-- por `anon` (sin sesión) por el GRANT a PUBLIC que Postgres da por defecto.
REVOKE ALL ON FUNCTION public._bcast_bump(UUID, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._bcast_bump(UUID, TEXT, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.recompute_broadcast_counts(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recompute_broadcast_counts(UUID) TO service_role;

REVOKE ALL ON FUNCTION public.record_webhook_failure(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_webhook_failure(UUID, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.merge_duplicate_contacts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_duplicate_contacts() TO service_role;

-- La llama el alta de fuentes con la sesión del admin: sigue para `authenticated`.
REVOKE EXECUTE ON FUNCTION public.ensure_leads_prepaga_pipeline(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_leads_prepaga_pipeline(UUID, UUID) TO authenticated, service_role;

-- Las RPC de miembros y el borrado de leads validan el rol adentro, pero nadie
-- sin sesión tiene por qué llamarlas.
REVOKE EXECUTE ON FUNCTION public.delete_lead(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.set_member_role(UUID, account_role_enum) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.set_member_modules(UUID, TEXT[]) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.set_member_blocked(UUID, BOOLEAN) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.set_member_cap(UUID, INTEGER) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.set_member_receiving(UUID, BOOLEAN) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.reset_member_cycle(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.remove_account_member(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.transfer_account_ownership(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_lead(UUID), public.set_member_role(UUID, account_role_enum),
  public.set_member_modules(UUID, TEXT[]), public.set_member_blocked(UUID, BOOLEAN),
  public.set_member_cap(UUID, INTEGER), public.set_member_receiving(UUID, BOOLEAN),
  public.reset_member_cycle(UUID), public.remove_account_member(UUID),
  public.transfer_account_ownership(UUID) TO authenticated, service_role;
