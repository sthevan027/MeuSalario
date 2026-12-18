import { NextResponse } from 'next/server'
import { captureException } from '@/lib/sentry'
import { createSupabaseActionClient } from '@/lib/supabase/server'
import { parsePlanMoney } from '@/lib/billing/plan-price'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET - Retorna preços atuais do plano Pro (fonte única: tabela plans)
 */
export async function GET() {
  try {
    const supabase = await createSupabaseActionClient()

    const { data: plan, error } = await supabase
      .from('plans')
      .select('price_monthly, price_yearly')
      .eq('id', 'pro')
      .single()

    if (error || !plan) {
      return NextResponse.json({ error: 'Plano Pro não encontrado.' }, { status: 404 })
    }

    const monthly = parsePlanMoney(plan.price_monthly)
    const yearly = parsePlanMoney(plan.price_yearly)

    if (monthly == null || yearly == null) {
      return NextResponse.json({ error: 'Preços do plano inválidos.' }, { status: 500 })
    }

    return NextResponse.json({
      monthly,
      yearly,
      savingsPercent: monthly > 0 ? Math.round((1 - yearly / (monthly * 12)) * 100) : 0,
      savingsReais: monthly > 0 ? Number((monthly * 12 - yearly).toFixed(2)) : 0,
    })
  } catch (error: unknown) {
    // Não devolve error.message ao navegador: pode trazer detalhes internos (Asaas, banco).
    captureException(error, { tags: { area: 'billing_prices' } })
    return NextResponse.json({ error: 'Erro ao buscar preços.' }, { status: 500 })
  }
}
