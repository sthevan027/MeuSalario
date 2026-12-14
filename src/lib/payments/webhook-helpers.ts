/**
 * Funções puras auxiliares para processamento de webhooks de pagamento.
 * Separadas do route.ts para permitir testes unitários sem dependências do Next.js.
 */

import type { SubscriptionStatus } from './payment-provider'

export type ProfileSubscriptionStatus = 'active' | 'trialing' | 'past_due' | 'canceled' | 'none'

export function mapWebhookStatus(status: string): ProfileSubscriptionStatus {
  switch (status) {
    case 'ACTIVE':
      return 'active'
    case 'PENDING':
      return 'trialing'
    case 'OVERDUE':
      return 'past_due'
    case 'CANCELED':
    case 'INACTIVATED':
      return 'canceled'
    default:
      return 'none'
  }
}

/**
 * Só uma assinatura com pagamento confirmado (active) dá direito ao Pro.
 * `trialing` (assinatura criada sem pagamento) NÃO libera o Pro.
 */
export function planFromWebhookStatus(mapped: string): 'free' | 'pro' {
  return mapped === 'active' ? 'pro' : 'free'
}

/**
 * Data (YYYY-MM-DD) de hoje em America/Sao_Paulo, para comparar com o fim do período pago.
 */
export function todayInSaoPaulo(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

export type ProfileBillingUpdate = {
  /** null = não mexe no plano (ex.: assinatura criada, ainda sem pagamento) */
  plan: 'free' | 'pro' | null
  /** null = não mexe no subscription_status */
  subscriptionStatus: ProfileSubscriptionStatus | null
}

/**
 * Decide o que gravar no perfil para cada status normalizado do webhook.
 *
 * @param proAccessUntil fim do período já pago (YYYY-MM-DD), gravado quando a pessoa
 *   cancela "no fim do período". Usado só para INACTIVATED.
 * @param today hoje (YYYY-MM-DD) em America/Sao_Paulo.
 */
export function profileUpdateForWebhook(
  status: SubscriptionStatus,
  proAccessUntil: string | null,
  today: string
): ProfileBillingUpdate {
  switch (status) {
    case 'ACTIVE':
      return { plan: 'pro', subscriptionStatus: 'active' }
    case 'PENDING':
      // Assinatura criada no Asaas (status ACTIVE lá), mas nada foi pago ainda.
      return { plan: null, subscriptionStatus: null }
    case 'OVERDUE':
      return { plan: 'free', subscriptionStatus: 'past_due' }
    case 'CANCELED':
      return { plan: 'free', subscriptionStatus: 'canceled' }
    case 'INACTIVATED':
      if (proAccessUntil && proAccessUntil >= today) {
        // Cancelou no fim do período: segue Pro até a data; o pg_cron rebaixa depois.
        return { plan: 'pro', subscriptionStatus: 'canceled' }
      }
      return { plan: 'free', subscriptionStatus: 'canceled' }
    default:
      return { plan: null, subscriptionStatus: null }
  }
}

/**
 * Chave de idempotência: usa o id do evento do Asaas quando existe.
 * Sem ele, cai na combinação antiga (que trata renovações iguais como duplicadas).
 */
export function webhookIdempotencyKey(input: {
  eventId?: string
  subscriptionId?: string
  status: string
  userId: string | null
}): string {
  if (input.eventId) return input.eventId
  return `${input.subscriptionId ?? 'no-sub'}:${input.status}:${input.userId ?? 'no-user'}`
}
