import { NextResponse } from 'next/server'
import { headers } from 'next/headers'
import { createHash } from 'crypto'
import type { PostgrestError } from '@supabase/supabase-js'
import { getPaymentProvider, getSubscriptionIdColumn } from '@/lib/payments'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { captureException, captureMessage } from '@/lib/sentry'
import {
  profileUpdateForWebhook,
  todayInSaoPaulo,
  webhookIdempotencyKey,
} from '@/lib/payments/webhook-helpers'
import { logAuditEvent } from '@/lib/audit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function correlationId(): string {
  return `wh_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function sha256(data: string): string {
  return createHash('sha256').update(data).digest('hex')
}

/**
 * POST - Processa webhooks do Asaas
 */
export async function POST(request: Request) {
  const cid = correlationId()
  const log = (msg: string, data?: Record<string, unknown>) =>
    console.log(JSON.stringify({ cid, msg, ...data }))

  try {
    log('webhook.received')

    const provider = getPaymentProvider()
    const headersList = new Headers(await headers())
    const body = await request.text()
    const payloadHash = sha256(body)

    const admin = createSupabaseAdminClient()

    if (!admin) {
      log('webhook.error', { reason: 'supabase_admin_not_configured' })
      captureMessage('Webhook: Supabase Admin não configurado', 'error', {
        tags: { cid, area: 'billing_webhook' },
      })
      return NextResponse.json({ error: 'Supabase Admin não configurado.' }, { status: 500 })
    }

    // handleWebhook lança se o token for inválido/ausente — resulta em 401 abaixo
    const result = await provider.handleWebhook(body, headersList)

    if (!result) {
      log('webhook.skipped', { reason: 'event_not_handled' })
      return NextResponse.json({ received: true, message: 'Evento não processado' })
    }

    log('webhook.parsed', {
      status: result.status,
      eventType: result.eventType,
      subscriptionId: result.subscriptionId,
    })

    // ─── Idempotência ──────────────────────────────────────────────────────────
    // Usa o id do evento do Asaas. Assim uma renovação (ou um pagamento depois de
    // uma cobrança vencida) não é descartada como "duplicada".
    const eventId = webhookIdempotencyKey(result)
    const { error: idempotencyError, data: idempotencyData } = await admin
      .from('webhook_events')
      .insert({
        provider: 'asaas',
        event_id: eventId,
        event_type: result.eventType ?? result.status,
        payload_hash: payloadHash,
        status: 'pending',
      })
      .select('id')
      .single()

    let webhookEventRowId: string | null = idempotencyData?.id ?? null

    if (idempotencyError) {
      // Código 23505 = unique_violation (PostgreSQL) — evento já existe na tabela
      if ((idempotencyError as PostgrestError).code === '23505') {
        // Busca o status do evento existente para decidir se deve reprocessar
        const { data: existing } = await admin
          .from('webhook_events')
          .select('id, status')
          .eq('provider', 'asaas')
          .eq('event_id', eventId)
          .single()

        if (existing?.status === 'processed') {
          // Evento já concluído com sucesso — ack seguro
          log('webhook.duplicate', { eventId })
          return NextResponse.json({ received: true, message: 'Evento duplicado, ignorado.' })
        }

        // Status 'error' ou 'skipped' — evento falhou anteriormente, permite reprocessar
        log('webhook.retry', { eventId, previousStatus: existing?.status })
        webhookEventRowId = existing?.id ?? null
      } else {
        // Outro erro de DB — logar mas continuar processando
        log('webhook.idempotency_error', { error: idempotencyError.message })
      }
    }
    // ──────────────────────────────────────────────────────────────────────────

    const subIdCol = getSubscriptionIdColumn()
    let userId = result.userId

    if (userId?.startsWith('email:')) {
      const email = userId.replace(/^email:/, '')
      const { data: profile } = await admin
        .from('profiles')
        .select('id')
        .eq('email', email)
        .maybeSingle()
      userId = profile?.id ?? null
    }

    // Último recurso: o perfil que já guarda esta assinatura.
    if (!userId && result.subscriptionId) {
      const { data: profile } = await admin
        .from('profiles')
        .select('id')
        .eq(subIdCol, result.subscriptionId)
        .maybeSingle()
      userId = profile?.id ?? null
    }

    if (!userId) {
      log('webhook.user_not_found', { subscriptionId: result.subscriptionId })
      captureMessage('Webhook: usuário não encontrado', 'warning', {
        tags: { cid, area: 'billing_webhook' },
        extra: { subscriptionId: result.subscriptionId, eventType: result.eventType },
      })
      if (webhookEventRowId) {
        await admin.from('webhook_events').update({ status: 'skipped' }).eq('id', webhookEventRowId)
      }
      return NextResponse.json({ received: true, message: 'Usuário não encontrado' })
    }

    // Eventos que tiram o Pro só valem para a assinatura atual do perfil.
    // Evita que a remoção de uma assinatura antiga (ex.: troca de mensal para anual)
    // derrube quem já pagou a nova.
    const isDowngrade =
      result.status === 'OVERDUE' || result.status === 'CANCELED' || result.status === 'INACTIVATED'
    if (isDowngrade && result.subscriptionId) {
      const { data: current } = await admin
        .from('profiles')
        .select(subIdCol)
        .eq('id', userId)
        .maybeSingle()
      const currentSubId = (current as unknown as Record<string, string | null> | null)?.[subIdCol] ?? null
      if (currentSubId && currentSubId !== result.subscriptionId) {
        log('webhook.stale_subscription', { userId, subscriptionId: result.subscriptionId })
        if (webhookEventRowId) {
          await admin
            .from('webhook_events')
            .update({ status: 'processed', user_id: userId })
            .eq('id', webhookEventRowId)
        }
        return NextResponse.json({ received: true, message: 'Assinatura antiga, ignorada.' })
      }
    }

    // Fim do período já pago (gravado ao cancelar "no fim do período").
    let proAccessUntil: string | null = null
    if (result.status === 'INACTIVATED') {
      const { data: access } = await admin
        .from('billing_access')
        .select('pro_access_until')
        .eq('user_id', userId)
        .maybeSingle()
      proAccessUntil = (access?.pro_access_until as string | null | undefined) ?? null
    }

    const decision = profileUpdateForWebhook(result.status, proAccessUntil, todayInSaoPaulo())
    const mappedStatus = decision.subscriptionStatus
    const plan = decision.plan

    const updateData: Record<string, unknown> = {}
    if (plan) updateData.plan = plan
    if (mappedStatus) updateData.subscription_status = mappedStatus
    if (result.subscriptionId && result.status !== 'CANCELED') {
      updateData[subIdCol] = result.subscriptionId
    }

    if (Object.keys(updateData).length === 0) {
      if (webhookEventRowId) {
        await admin
          .from('webhook_events')
          .update({ status: 'processed', user_id: userId })
          .eq('id', webhookEventRowId)
      }
      log('webhook.processed', { userId, changed: false })
      return NextResponse.json({ received: true, processed: true })
    }

    const { error: updateError } = await admin
      .from('profiles')
      .update(updateData)
      .eq('id', userId)

    if (updateError) {
      log('webhook.db_error', { userId, error: updateError.message })
      captureException(new Error(`Webhook DB update failed: ${updateError.message}`), {
        tags: { cid, area: 'billing_webhook' },
        extra: { userId, mappedStatus, plan },
      })
      if (webhookEventRowId) {
        await admin.from('webhook_events').update({ status: 'error', error_message: updateError.message, user_id: userId }).eq('id', webhookEventRowId)
      }
      // Retorna 500 para que o Asaas reenvie o evento — falha crítica de persistência
      return NextResponse.json({ error: 'Falha ao atualizar perfil' }, { status: 500 })
    }

    // Pagamento confirmado: zera o "fim do período" de um cancelamento antigo.
    if (result.status === 'ACTIVE') {
      await admin.from('billing_access').delete().eq('user_id', userId)
    }

    // Marcar evento como processado com sucesso (inclui userId resolvido)
    if (webhookEventRowId) {
      await admin
        .from('webhook_events')
        .update({ status: 'processed', user_id: userId })
        .eq('id', webhookEventRowId)
    }

    void logAuditEvent({
      userId,
      action: `subscription.${(mappedStatus ?? 'unchanged').toLowerCase()}`,
      resource: 'subscription',
      resourceId: result.subscriptionId ?? undefined,
      metadata: { mappedStatus, plan, cid },
    })

    log('webhook.processed', { userId, mappedStatus, plan })
    return NextResponse.json({ received: true, processed: true })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    log('webhook.exception', { error: message })

    // Token inválido ou ausente → 401 (não fazer retry do Asaas)
    if (message.includes('signature') || message.toLowerCase().includes('webhook') || message.includes('ASAAS_WEBHOOK_TOKEN')) {
      return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
    }

    captureException(error, {
      tags: { cid, area: 'billing_webhook' },
    })

    // Erro inesperado → 500 para Asaas reenviar
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 })
  }
}
