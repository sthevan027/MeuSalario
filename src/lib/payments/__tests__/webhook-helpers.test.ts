import { describe, it, expect } from 'vitest'
import {
  mapWebhookStatus,
  planFromWebhookStatus,
  profileUpdateForWebhook,
  todayInSaoPaulo,
  webhookIdempotencyKey,
} from '../webhook-helpers'

describe('mapWebhookStatus', () => {
  it('mapeia ACTIVE para active', () => {
    expect(mapWebhookStatus('ACTIVE')).toBe('active')
  })

  it('mapeia PENDING para trialing', () => {
    expect(mapWebhookStatus('PENDING')).toBe('trialing')
  })

  it('mapeia OVERDUE para past_due', () => {
    expect(mapWebhookStatus('OVERDUE')).toBe('past_due')
  })

  it('mapeia CANCELED e INACTIVATED para canceled', () => {
    expect(mapWebhookStatus('CANCELED')).toBe('canceled')
    expect(mapWebhookStatus('INACTIVATED')).toBe('canceled')
  })

  it('mapeia status desconhecido para none', () => {
    expect(mapWebhookStatus('UNKNOWN')).toBe('none')
    expect(mapWebhookStatus('')).toBe('none')
    expect(mapWebhookStatus('EXPIRED')).toBe('none')
  })
})

describe('planFromWebhookStatus', () => {
  it('retorna pro só para active', () => {
    expect(planFromWebhookStatus('active')).toBe('pro')
  })

  it('NÃO libera o Pro para trialing (assinatura sem pagamento)', () => {
    expect(planFromWebhookStatus('trialing')).toBe('free')
  })

  it('retorna free para past_due, canceled e none', () => {
    expect(planFromWebhookStatus('past_due')).toBe('free')
    expect(planFromWebhookStatus('canceled')).toBe('free')
    expect(planFromWebhookStatus('none')).toBe('free')
  })
})

describe('profileUpdateForWebhook', () => {
  const today = '2026-12-14'

  it('pagamento confirmado libera o Pro', () => {
    expect(profileUpdateForWebhook('ACTIVE', null, today)).toEqual({
      plan: 'pro',
      subscriptionStatus: 'active',
    })
  })

  it('assinatura criada sem pagamento não mexe no plano', () => {
    expect(profileUpdateForWebhook('PENDING', null, today)).toEqual({
      plan: null,
      subscriptionStatus: null,
    })
  })

  it('cobrança vencida volta para Free', () => {
    expect(profileUpdateForWebhook('OVERDUE', null, today)).toEqual({
      plan: 'free',
      subscriptionStatus: 'past_due',
    })
  })

  it('assinatura removida, estorno ou chargeback volta para Free', () => {
    expect(profileUpdateForWebhook('CANCELED', '2027-01-10', today)).toEqual({
      plan: 'free',
      subscriptionStatus: 'canceled',
    })
  })

  it('inativada com período pago no futuro mantém o Pro', () => {
    expect(profileUpdateForWebhook('INACTIVATED', '2027-01-10', today)).toEqual({
      plan: 'pro',
      subscriptionStatus: 'canceled',
    })
  })

  it('inativada no último dia pago ainda mantém o Pro', () => {
    expect(profileUpdateForWebhook('INACTIVATED', today, today).plan).toBe('pro')
  })

  it('inativada sem período pago (ou já vencido) volta para Free', () => {
    expect(profileUpdateForWebhook('INACTIVATED', null, today).plan).toBe('free')
    expect(profileUpdateForWebhook('INACTIVATED', '2026-12-13', today).plan).toBe('free')
  })
})

describe('todayInSaoPaulo', () => {
  it('usa o fuso de Brasília (UTC-3)', () => {
    // 02:00 UTC de 15/12 ainda é 14/12 em São Paulo
    expect(todayInSaoPaulo(new Date('2026-12-15T02:00:00Z'))).toBe('2026-12-14')
    expect(todayInSaoPaulo(new Date('2026-12-15T04:00:00Z'))).toBe('2026-12-15')
  })
})

describe('webhookIdempotencyKey', () => {
  it('usa o id do evento do Asaas quando existe', () => {
    expect(
      webhookIdempotencyKey({ eventId: 'evt_1', subscriptionId: 'sub_1', status: 'ACTIVE', userId: 'u1' })
    ).toBe('evt_1')
  })

  it('renovações com ids de evento diferentes não colidem', () => {
    const a = webhookIdempotencyKey({ eventId: 'evt_jan', subscriptionId: 'sub_1', status: 'ACTIVE', userId: 'u1' })
    const b = webhookIdempotencyKey({ eventId: 'evt_fev', subscriptionId: 'sub_1', status: 'ACTIVE', userId: 'u1' })
    expect(a).not.toBe(b)
  })

  it('sem id de evento cai na chave composta', () => {
    expect(
      webhookIdempotencyKey({ subscriptionId: 'sub_1', status: 'ACTIVE', userId: null })
    ).toBe('sub_1:ACTIVE:no-user')
  })
})
