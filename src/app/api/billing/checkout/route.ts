import { NextResponse } from 'next/server'
import { captureException } from '@/lib/sentry'
import { z } from 'zod'
import { createSupabaseActionClient } from '@/lib/supabase/server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { getPaymentProvider, getCustomerIdColumn } from '@/lib/payments'
import {
  applyAsaasCustomerReceiptOnlyNotifications,
  shouldApplyAsaasReceiptOnlyCustomerEmails,
} from '@/lib/payments/asaas-provider'
import { parsePlanMoney } from '@/lib/billing/plan-price'
import { logAuditEvent } from '@/lib/audit'
import { checkRateLimit, getClientIp, buildRateLimitKey } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const checkoutSchema = z.object({
  interval: z.enum(['month', 'year']).optional().default('month'),
})

/**
 * POST - Cria sessão de checkout e retorna URL de pagamento (Asaas)
 */
export async function POST(request: Request) {
  try {
    const rawBody = await request.json().catch(() => ({}))
    const parsed = checkoutSchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Dados inválidos.', details: parsed.error.flatten() }, { status: 400 })
    }
    const { interval: safeInterval } = parsed.data

    const supabase = await createSupabaseActionClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
    }

    const rl = checkRateLimit(
      buildRateLimitKey('billing', { userId: user.id, ip: getClientIp(request) }),
      { limit: 20, windowSeconds: 60 }
    )
    if (!rl.success) {
      return NextResponse.json(
        { error: 'Muitas tentativas. Tente novamente em instantes.' },
        {
          status: 429,
          headers: {
            'Retry-After': String(Math.ceil((rl.resetAt - Date.now()) / 1000)),
            'X-RateLimit-Limit': '20',
            'X-RateLimit-Remaining': '0',
            'X-RateLimit-Reset': String(Math.ceil(rl.resetAt / 1000)),
          },
        }
      )
    }

    const { data: plan } = await supabase
      .from('plans')
      .select('price_monthly, price_yearly')
      .eq('id', 'pro')
      .single()

    if (!plan) {
      return NextResponse.json({ error: 'Plano Pro não encontrado.' }, { status: 404 })
    }

    const rawPrice = safeInterval === 'month' ? plan.price_monthly : plan.price_yearly
    const planValue = parsePlanMoney(rawPrice)

    if (planValue == null || planValue <= 0) {
      return NextResponse.json({ error: 'Preço do plano inválido.' }, { status: 500 })
    }

    const provider = getPaymentProvider()
    const customerIdCol = getCustomerIdColumn()

    let customerId: string | null = null

    const { data: profile } = await supabase
      .from('profiles')
      .select(customerIdCol)
      .eq('id', user.id)
      .single()

    customerId = (profile as Record<string, string>)?.[customerIdCol] ?? null

    if (!customerId) {
      try {
        const { customerId: newCustomerId } = await provider.createCustomer({
          id: user.id,
          name: user.user_metadata?.name || user.email || 'Usuário',
          email: user.email || '',
        })
        customerId = newCustomerId
        // asaas_customer_id é protegido pelo trigger prevent_profile_privilege_escalation:
        // o próprio usuário não pode gravá-lo, então a gravação usa o service role.
        const admin = createSupabaseAdminClient()
        if (admin) {
          const { error: saveError } = await admin
            .from('profiles')
            .update({ [customerIdCol]: customerId })
            .eq('id', user.id)
          if (saveError) {
            console.warn('Checkout: não foi possível salvar asaas_customer_id:', saveError.message)
          }
        } else {
          console.warn('Checkout: SUPABASE_SERVICE_ROLE_KEY ausente; asaas_customer_id não foi salvo.')
        }
      } catch {
        // Payment Link cria cliente no fluxo hospedado
      }
    }

    const baseUrl =
      (() => {
        try {
          return new URL(request.url).origin
        } catch {
          return process.env.NEXT_PUBLIC_APP_URL || 'https://meu-salario-lime.vercel.app'
        }
      })()

    if (customerId && shouldApplyAsaasReceiptOnlyCustomerEmails()) {
      try {
        await applyAsaasCustomerReceiptOnlyNotifications(customerId)
      } catch (e) {
        console.warn(
          'Asaas: não foi possível restringir notificações ao e-mail de pagamento confirmado:',
          e
        )
      }
    }

    const { paymentLink } = await provider.createSubscription({
      customerId: customerId || user.id,
      planId: 'pro',
      value: planValue,
      interval: safeInterval,
      userId: user.id,
      baseUrl,
    })

    // Não marcar como 'trialing' aqui — o status só muda após pagamento confirmado via webhook.
    // Setar 'trialing' antes do pagamento causava acesso indevido ao plano Pro.

    void logAuditEvent({
      userId: user.id,
      action: 'checkout.initiated',
      resource: 'subscription',
      metadata: { interval: safeInterval, planId: 'pro' },
      ipAddress: getClientIp(request),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json({ url: paymentLink })
  } catch (error: unknown) {
    console.error('Checkout error:', error)
    // Não devolve error.message ao navegador: pode trazer detalhes internos (Asaas, banco).
    captureException(error, { tags: { area: 'billing_checkout' } })
    return NextResponse.json({ error: 'Erro ao processar checkout.' }, { status: 500 })
  }
}
