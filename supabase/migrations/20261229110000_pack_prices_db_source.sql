-- Preços web Sar Scan: fonte única na BD (regra Zerox 2026-12-29).
-- UI lê pack_catalog.web_amount_cents e o servidor relê esta tabela em
-- cada chamada Stripe. Nenhum preço web vive no código nem vem do cliente.

update public.pack_catalog
set web_amount_cents = case id
      when 'weekly' then 460
      when 'monthly' then 1740
      when 'yearly' then 7480
      when 'credits' then 860
      else web_amount_cents
    end,
    currency = 'eur',
    active = true
where id in ('weekly', 'monthly', 'yearly', 'credits');

do $$
begin
  if (select count(*) from public.pack_catalog
       where id in ('weekly', 'monthly', 'yearly', 'credits')
         and active and currency = 'eur' and web_amount_cents > 0) <> 4 then
    raise exception 'pack_catalog incompleto: faltam preços web ativos';
  end if;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.pack_catalog'::regclass
       and conname = 'pack_catalog_web_amount_positive'
  ) then
    alter table public.pack_catalog
      add constraint pack_catalog_web_amount_positive
      check (web_amount_cents > 0);
  end if;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.pack_catalog'::regclass
       and conname = 'pack_catalog_currency_eur'
  ) then
    alter table public.pack_catalog
      add constraint pack_catalog_currency_eur
      check (currency = 'eur');
  end if;
end $$;

alter table public.pack_catalog enable row level security;

drop policy if exists pack_catalog_read on public.pack_catalog;
create policy pack_catalog_read on public.pack_catalog
  for select using (true);

drop policy if exists pack_catalog_admin_write on public.pack_catalog;
create policy pack_catalog_admin_write on public.pack_catalog
  for all
  using (public.has_role(auth.uid(), 'admin'::public.app_role))
  with check (public.has_role(auth.uid(), 'admin'::public.app_role));

-- Leitura pública dos preços; escrita só admin autenticado (policy acima)
-- ou service_role no servidor. Remove grants largos antigos, incluindo
-- TRUNCATE/TRIGGER/REFERENCES em anon/authenticated.
revoke all on public.pack_catalog from anon, authenticated;
grant select on public.pack_catalog to anon, authenticated;
grant insert, update, delete on public.pack_catalog to authenticated;
grant all on public.pack_catalog to service_role;
