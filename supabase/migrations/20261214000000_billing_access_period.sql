-- Fim do período pago para quem cancela "no fim do período".
--
-- Fluxo:
--   1. /api/billing/cancel grava aqui a data até a qual o Pro já está pago e
--      inativa a assinatura no Asaas.
--   2. O webhook SUBSCRIPTION_INACTIVATED consulta esta data: se ainda não passou,
--      mantém plan = 'pro' e marca subscription_status = 'canceled'.
--   3. O pg_cron roda todo dia e rebaixa para 'free' quem passou da data.
--
-- Tabela separada de profiles para que o próprio usuário não consiga alterar a data
-- (profiles tem policy de update do próprio registro). Só o service role escreve.

create table if not exists public.billing_access (
  user_id          uuid primary key references public.profiles(id) on delete cascade,
  pro_access_until date not null,
  updated_at       timestamptz not null default now()
);

alter table public.billing_access enable row level security;

-- Leitura do próprio registro (útil para a tela de conta); escrita só via service role.
drop policy if exists "billing_access_select_own" on public.billing_access;
create policy "billing_access_select_own"
  on public.billing_access
  for select
  using (user_id = auth.uid());

revoke insert, update, delete on public.billing_access from anon, authenticated;

-- Rebaixa para Free quem cancelou e já passou do período pago.
create or replace function public.expire_canceled_pro_access()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles p
  set plan = 'free'
  from public.billing_access b
  where b.user_id = p.id
    and p.plan = 'pro'
    and p.subscription_status = 'canceled'
    and b.pro_access_until < (now() at time zone 'America/Sao_Paulo')::date;

  delete from public.billing_access b
  using public.profiles p
  where b.user_id = p.id
    and p.plan = 'free'
    and b.pro_access_until < (now() at time zone 'America/Sao_Paulo')::date;
end;
$$;

revoke all on function public.expire_canceled_pro_access() from public;
revoke all on function public.expire_canceled_pro_access() from anon;
revoke all on function public.expire_canceled_pro_access() from authenticated;
grant execute on function public.expire_canceled_pro_access() to service_role;

-- Agenda todo dia às 03:10 UTC (00:10 em Brasília). Idempotente.
select cron.unschedule('expire-canceled-pro')
where exists (select 1 from cron.job where jobname = 'expire-canceled-pro');

select cron.schedule(
  'expire-canceled-pro',
  '10 3 * * *',
  $$ select public.expire_canceled_pro_access() $$
);
