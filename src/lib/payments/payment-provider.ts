/**
 * Interface abstrata para o provedor de pagamento (Asaas)
 */

/**
 * Status normalizado de assinatura.
 * - ACTIVE: pagamento confirmado (libera o Pro)
 * - PENDING: assinatura criada, ainda sem pagamento (NÃO libera o Pro)
 * - OVERDUE: cobrança vencida sem pagamento (volta para Free)
 * - CANCELED: assinatura removida, estorno ou chargeback (volta para Free)
 * - INACTIVATED: assinatura inativada; mantém o Pro só até o fim do período já pago
 */
export type SubscriptionStatus = 'ACTIVE' | 'PENDING' | 'OVERDUE' | 'CANCELED' | 'INACTIVATED'

export interface CreateCustomerInput {
  id: string
  name: string
  email: string
  cpfCnpj?: string
}

export interface CreateSubscriptionInput {
  customerId: string
  planId: string
  value: number
  interval: 'month' | 'year'
  userId?: string
  /** URL base do app (ex: http://localhost:3000) para success/cancel_url do Checkout */
  baseUrl?: string
}

export interface CreateSubscriptionOutput {
  subscriptionId: string
  paymentLink: string
}

export interface WebhookResult {
  /** userId do app, `email:...` quando só há correspondência por e-mail, ou null se não identificado */
  userId: string | null
  status: SubscriptionStatus
  subscriptionId?: string
  /** id do evento no gateway (usado para idempotência) */
  eventId?: string
  /** nome do evento original no gateway (ex.: PAYMENT_RECEIVED) */
  eventType?: string
}

export interface PaymentProvider {
  /**
   * Cria ou retorna um cliente no gateway de pagamento
   */
  createCustomer(user: CreateCustomerInput): Promise<{ customerId: string }>

  /**
   * Cria uma assinatura recorrente e retorna link de pagamento
   */
  createSubscription(data: CreateSubscriptionInput): Promise<CreateSubscriptionOutput>

  /**
   * Cancela uma assinatura
   */
  cancelSubscription(subscriptionId: string, immediately?: boolean): Promise<void>

  /**
   * Busca informações de uma assinatura
   */
  getSubscription(subscriptionId: string): Promise<{
    id: string
    status: SubscriptionStatus
    currentPeriodEnd: Date | null
    cancelAtPeriodEnd: boolean
    interval: 'month' | 'year'
  } | null>

  /**
   * Processa webhook do gateway e retorna dados normalizados
   */
  handleWebhook(payload: unknown, headers: Headers): Promise<WebhookResult | null>
}
