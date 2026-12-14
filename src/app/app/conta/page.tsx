import Link from 'next/link'
import { SubscribeButtons } from '@/components/billing/SubscribeButtons'
import { ManageSubscription } from '@/components/billing/ManageSubscription'
import { CancelSubscription } from '@/components/billing/CancelSubscription'
import { LinkedAccounts } from '@/components/account/LinkedAccounts'
import { getDisplayName } from '@/lib/greetings'
import { requireUser, isGoogleLinked } from '@/lib/auth/profile'
import { signOut } from '@/app/(auth)/actions'
import { Button } from '@/components/ui/Button'
import { Shield, Settings, LogOut } from 'lucide-react'

export default async function ContaPage() {
  const [profile, googleLinked] = await Promise.all([
    requireUser(),
    isGoogleLinked(),
  ])

  const isAdmin = profile.role === 'admin'

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-white">Minha Conta</h1>
        <p className="mt-1 text-slate-400">Gerencie suas informações e assinatura</p>
      </div>

      {/* Info do usuário */}
      <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-slate-800/50 to-slate-900/50 p-6 backdrop-blur-sm">
        <h2 className="mb-4 text-lg font-semibold text-white">Informações Pessoais</h2>
        <div className="space-y-3">
          <div>
            <div className="text-xs text-slate-400">Nome</div>
            <div className="text-sm font-medium text-white">
              {getDisplayName(profile)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Email</div>
            <div className="text-sm font-medium text-white">{profile.email || 'N/A'}</div>
          </div>
        </div>
      </div>

      {/* Contas vinculadas (Google, etc) */}
      <LinkedAccounts isGoogleLinked={googleLinked} userEmail={profile.email} />

      {/* Info do plano */}
      <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-slate-800/50 to-slate-900/50 p-6 backdrop-blur-sm">
        <h2 className="mb-4 text-lg font-semibold text-white">Plano Atual</h2>
        <div className="space-y-3">
          <div>
            <div className="text-xs text-slate-400">Plano</div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold uppercase text-white">{profile.plan ?? 'FREE'}</span>
              {profile.plan === 'pro' && (
                <span className="rounded-full bg-gradient-to-r from-amber-500 to-orange-500 px-2 py-0.5 text-xs font-bold text-white">
                  PRO
                </span>
              )}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Status</div>
            <div className="text-sm text-white">
              {profile.subscription_status === 'active'
                ? '✓ Ativo'
                : profile.subscription_status === 'canceled' && profile.plan === 'pro'
                  ? 'Cancelada, Pro até o fim do período pago'
                  : profile.subscription_status === 'past_due'
                    ? 'Pagamento pendente'
                    : 'Sem assinatura'}
            </div>
          </div>
          {profile.plan !== 'pro' && (
            <>
              <div>
                <div className="text-xs text-slate-400">Simulações salvas no histórico (FREE/mês)</div>
                <div className="text-sm font-medium text-white">{profile.simulations_remaining}</div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Comparações CLT × PJ restantes (FREE/mês)</div>
                <div className="text-sm font-medium text-white">{profile.comparisons_remaining}</div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Análises de compatibilidade restantes (FREE/mês)</div>
                <div className="text-sm font-medium text-white">{profile.compatibility_checks_remaining}</div>
              </div>
              {profile.quota_reset_at && (
                <div>
                  <div className="text-xs text-slate-400">Renovação das quotas</div>
                  <div className="text-sm font-medium text-white">
                    {new Intl.DateTimeFormat('pt-BR', {
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    }).format(new Date(profile.quota_reset_at))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Créditos avulsos (FREE) */}
      {profile.plan !== 'pro' && (
        <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-slate-800/50 to-slate-900/50 p-6 backdrop-blur-sm">
          <h2 className="mb-2 text-lg font-semibold text-white">Comprar créditos avulsos</h2>
          <p className="mb-4 text-sm text-slate-400">
            Adicione créditos por funcionalidade sem precisar assinar o Pro. Checkout em breve.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                { label: '+5 simulações', desc: 'Mensal, 13º, férias ou rescisão', color: 'emerald' },
                { label: '+5 comparações CLT × PJ', desc: '"Comparar e salvar"', color: 'teal' },
                { label: '+5 compatibilidades', desc: 'Análise de compatibilidade salarial', color: 'sky' },
                { label: '+5 de cada (combo)', desc: 'Todas as funcionalidades juntas', color: 'violet' },
              ] as const
            ).map((pack) => (
              <div
                key={pack.label}
                className="flex items-start justify-between gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"
              >
                <div>
                  <div className="text-sm font-semibold text-white">{pack.label}</div>
                  <div className="mt-0.5 text-xs text-slate-400">{pack.desc}</div>
                </div>
                <span className="shrink-0 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[10px] font-semibold text-slate-400">
                  Em breve
                </span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">
            Prefere acesso ilimitado? Veja o plano Pro abaixo.
          </p>
        </div>
      )}

      {/* Upgrade para Pro */}
      {profile.plan !== 'pro' && (
        <div className="rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 to-teal-500/5 p-6 backdrop-blur-sm">
          <h2 className="mb-2 text-xl font-bold text-white">Desbloquear Pro</h2>
          <p className="mb-4 text-slate-300">
            Uso ilimitado: histórico, gráficos, exportação e todas as telas sem contagem de cota.
          </p>
          <div className="mb-3 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
            ✨ 14 dias grátis para experimentar • Use código promocional no checkout
          </div>
          <SubscribeButtons />
        </div>
      )}

      {/* Gerenciar Assinatura Pro */}
      {profile.plan === 'pro' && (
        <>
          <ManageSubscription />
          <CancelSubscription />
        </>
      )}

      {/* Configurações - Admin (mobile e desktop) */}
      {isAdmin && (
        <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-slate-800/50 to-slate-900/50 p-6 backdrop-blur-sm">
          <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold text-white">
            <Settings size={20} />
            Configurações
          </h2>
          <Link
            href="/admin"
            className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3 transition-colors hover:bg-white/10 hover:border-emerald-500/30"
          >
            <Shield size={20} className="text-emerald-400" />
            <div className="flex-1">
              <div className="font-medium text-white">Painel Administrativo</div>
              <div className="text-xs text-slate-400">Gerenciar usuários e planos</div>
            </div>
          </Link>
        </div>
      )}

      {/* Sair da conta */}
      <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-slate-800/50 to-slate-900/50 p-6 backdrop-blur-sm">
        <h2 className="mb-4 text-lg font-semibold text-white">Sessão</h2>
        <form action={signOut}>
          <Button
            type="submit"
            variant="secondary"
            className="w-full justify-center gap-2 border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 hover:border-rose-500/40"
          >
            <LogOut size={18} />
            Sair da conta
          </Button>
        </form>
      </div>
    </div>
  )
}

