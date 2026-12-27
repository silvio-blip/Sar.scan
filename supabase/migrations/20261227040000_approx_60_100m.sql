-- Posição aproximada perto da real: desvio determinístico de 80 m
-- (60–100 m), direção roda de hora em hora por utilizador. Antes era
-- round(2 casas) ≈ 1,1 km — longe demais ("mentida"). Exata continua só
-- corrida aceite em comum / location_mode exacto para amigos.
create or replace function public.community_presence_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_consent boolean;
  v_visibility text;
  v_angle double precision;
  v_dist double precision := 80; -- metros
begin
  select tracking_consent, visibility into v_consent, v_visibility
  from public.community_profiles where user_id = new.user_id;
  if not coalesce(v_consent, false) then
    raise exception 'tracking_consent_required' using errcode = '42501';
  end if;
  if v_visibility = 'invisible' or new.visibility = 'invisible' then
    raise exception 'presence_invisible' using errcode = '42501';
  end if;
  if public.community_in_safe_zone(new.user_id, new.lat, new.lng) then
    raise exception 'presence_in_safe_zone' using errcode = '42501';
  end if;
  v_angle := (hashtext(new.user_id::text || ':' ||
    floor(extract(epoch from now()) / 3600)::bigint::text) % 360) * pi() / 180;
  new.approx_lat = new.lat + (v_dist * cos(v_angle)) / 111320.0;
  new.approx_lng = new.lng + (v_dist * sin(v_angle)) /
    (111320.0 * greatest(cos(radians(new.lat)), 0.2));
  new.updated_at = now();
  new.expires_at = now() + interval '60 seconds';
  return new;
end;
$$;
