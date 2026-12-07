import { Router } from 'express'
import { getSupabase } from '../config/supabase.js'
import { authRequired, requirePermission } from '../middleware/auth.js'
import { invoiceApprovedAmount, PO_STATUS, poGeneratedAmount, poReleasedAmount } from '../services/poFinance.js'
import { invoiceBudgetDate, invoiceBudgetFy } from '../services/fyLock.js'
import { vendorNameOf } from '../services/embed.js'
import { civilDayDiff, todayCivilYmd } from '../services/calendarDate.js'

export const reportsRouter = Router()

function toMoney(v: unknown): number {
  return Number(v ?? 0) || 0
}

/** Rejected and void invoices never count as spend. */
function countsAsSpend(status: unknown): boolean {
  const value = String(status ?? '')
  return value !== 'Rejected' && value !== 'Void'
}

function currentFiscalYear(d = new Date()): string {
  const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1
  return `FY${String(y).slice(2)}`
}

reportsRouter.get('/reports/dashboard', authRequired, requirePermission('invoice.view'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data: invoices } = await supabase.from('invoices').select(
      'id, amount, approved_amount, status, invoice_date, service_from, service_to, contract_id'
    )
    const { data: contracts } = await supabase
      .from('contracts')
      .select('id, contract_no, value, start_date, end_date, status')
    const { data: users } = await supabase.from('users').select('id, status')
    const { data: paymentOrders } = await supabase
      .from('po_versions')
      .select('id, invoice_id, status, amount, released_amount')

    const fyRaw = String(req.query.fy ?? '').trim()
    const targetFy = !fyRaw || fyRaw === 'all' ? currentFiscalYear() : fyRaw
    const allInv = invoices ?? []
    const inv = allInv.filter((i) => invoiceBudgetFy(i) === targetFy)
    const invoiceById = new Map(allInv.map((i) => [String(i.id), i]))
    const totalInv = inv.length
    const totalVal = inv.reduce((s, i) => s + toMoney(i.amount), 0)
    const approved = inv.filter((i) => i.status === 'Approved')
    const pending = inv.filter((i) => i.status === 'Pending')
    const rejected = inv.filter((i) => i.status === 'Rejected')
    const approvedVal = approved.reduce((s, i) => s + toMoney(i.amount), 0)
    const pendingVal = pending.reduce((s, i) => s + toMoney(i.amount), 0)
    const rejectedVal = rejected.reduce((s, i) => s + toMoney(i.amount), 0)
    const paid = inv.filter((i) => i.status === 'Paid')
    const signedOff = inv.filter((i) => ['Approved', 'Paid', 'Accepted'].includes(String(i.status ?? '')))
    const approvedInvoiceVal = signedOff.reduce((s, i) => s + invoiceApprovedAmount(i), 0)
    const allPos = paymentOrders ?? []
    const pos = allPos.filter((p) => {
      const linked = invoiceById.get(String(p.invoice_id))
      return invoiceBudgetFy(linked ?? {}) === targetFy
    })
    const poGeneratedVal = pos.reduce((s, p) => {
      const linked = invoiceById.get(String(p.invoice_id))
      return s + poGeneratedAmount(p, linked)
    }, 0)
    const cleared = pos.filter((p) => String(p.status ?? '') === PO_STATUS.Cleared)
    const paymentReleasedVal = cleared.reduce((s, p) => {
      const linked = invoiceById.get(String(p.invoice_id))
      const generated = poGeneratedAmount(p, linked)
      return s + poReleasedAmount({ status: p.status, released_amount: p.released_amount, amount: generated })
    }, 0)
    const financePending = pos.filter((p) => String(p.status ?? PO_STATUS.Generated) === PO_STATUS.Generated)

    const todayYmd = todayCivilYmd()
    const openContracts = (contracts ?? []).filter((c) => {
      if (!c.end_date) return true
      const end = String(c.end_date).slice(0, 10)
      return end >= todayYmd
    }).length
    const expiring = (contracts ?? []).filter((c) => {
      if (!c.end_date) return false
      const days = civilDayDiff(todayYmd, String(c.end_date))
      return days !== null && days >= 0 && days <= 60
    }).length

    const monthly: Record<string, { month: string; total: number; count: number }> = {}
    for (const i of inv) {
      const billed = invoiceBudgetDate(i)
      if (!billed) continue
      const key = String(billed).slice(0, 7)
      monthly[key] ??= { month: key, total: 0, count: 0 }
      monthly[key].total += toMoney(i.amount)
      monthly[key].count += 1
    }
    const trend = Object.values(monthly).sort((a, b) => a.month.localeCompare(b.month))

    const utilization = (contracts ?? []).map((c) => {
      const used = Math.round(
        inv
          .filter((i) => i.contract_id === c.id && ['Approved', 'Accepted', 'Paid'].includes(String(i.status ?? '')))
          .reduce((s, i) => s + invoiceApprovedAmount(i), 0) * 100,
      ) / 100
      const value = toMoney(c.value)
      return {
        contractId: c.id,
        contractNo: c.contract_no ?? c.id,
        value,
        used,
        remaining: Math.round((value - used) * 100) / 100,
        pct: value > 0 ? (used / value) * 100 : 0,
      }
    })

    res.json({
      kpis: {
        totalInvoices: totalInv,
        totalValue: totalVal,
        approvedValue: approvedVal,
        approvedCount: approved.length,
        pendingValue: pendingVal,
        pendingCount: pending.length,
        rejectedValue: rejectedVal,
        rejectedCount: rejected.length,
        openContracts,
        activeUsers: (users ?? []).filter((u) => u.status === 'active').length,
        expiringContracts: expiring,
        avgInvoice: totalInv ? totalVal / totalInv : 0,
        approvedInvoiceValue: approvedInvoiceVal,
        poGeneratedValue: poGeneratedVal,
        poGeneratedCount: pos.length,
        paymentReleasedValue: paymentReleasedVal,
        paymentReleasedCount: cleared.length,
        financePendingValue: financePending.reduce((s, p) => {
          const linked = invoiceById.get(String(p.invoice_id))
          return s + poGeneratedAmount(p, linked)
        }, 0),
        financePendingCount: financePending.length,
      },
      trend,
      statusBreakdown: {
        approved: approved.length,
        paid: paid.length,
        pending: pending.length,
        rejected: rejected.length,
      },
      utilization,
    })
  } catch (err) {
    next(err)
  }
})

reportsRouter.get('/reports/summary', authRequired, requirePermission('reports.view'), async (_req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data: invoices } = await supabase.from('invoices').select(
      'id, amount, approved_amount, status, t1, t2, t3, product, cost_element, invoice_services(t1, t2, t3, product, amount, cost_element), contracts(contract_no, service, vendors(name))'
    )
    const inv = invoices ?? []
    const { data: paymentOrders } = await supabase
      .from('po_versions')
      .select('id, invoice_id, status, amount, released_amount')
    const pos = paymentOrders ?? []
    const invoiceById = new Map(inv.map((i) => [String(i.id), i]))

    const byVendor: Record<string, { vendor: string; total: number; count: number; approved: number }> = {}
    const byService: Record<string, number> = {}
    const byProduct: Record<string, number> = {}
    for (const i of inv) {
      if (!countsAsSpend(i.status)) continue
      const rel = i.contracts as unknown as
        | { contract_no: string; service: string; vendors: { name: string }[] | null }
        | null
      const contract = Array.isArray(rel) ? rel[0] : rel
      const vendorName = vendorNameOf(contract)
      const service = contract?.service ?? 'Unknown'
      byVendor[vendorName] ??= { vendor: vendorName, total: 0, count: 0, approved: 0 }
      byVendor[vendorName].total += toMoney(i.amount)
      byVendor[vendorName].count += 1
      if (['Approved', 'Paid', 'Accepted'].includes(String(i.status ?? ''))) {
        byVendor[vendorName].approved += invoiceApprovedAmount(i)
      }
      const rawServiceRows = Array.isArray(i.invoice_services) && i.invoice_services.length
        ? i.invoice_services
        : [{ t1: i.t1, t2: i.t2, t3: i.t3, product: i.product, amount: i.amount }]
      const serviceRows = rawServiceRows.some((row) => toMoney(row.amount) > 0)
        ? rawServiceRows
        : [{ t1: i.t1, t2: i.t2, t3: i.t3, product: i.product, amount: i.amount }]
      for (const row of serviceRows) {
        const rowService = String(row.t2 ?? row.t1 ?? service).trim() || service
        byService[rowService] = (byService[rowService] ?? 0) + toMoney(row.amount)
        const rowProduct = String(row.product ?? '').trim() || 'Uncoded'
        byProduct[rowProduct] = (byProduct[rowProduct] ?? 0) + toMoney(row.amount)
      }
    }

    const approvalSummary = {
      total: inv.length,
      approved: inv.filter((i) => i.status === 'Approved').length,
      pending: inv.filter((i) => i.status === 'Pending').length,
      rejected: inv.filter((i) => i.status === 'Rejected').length,
      approvedValue: inv
        .filter((i) => i.status === 'Approved')
        .reduce((s, i) => s + invoiceApprovedAmount(i), 0),
      pendingValue: inv
        .filter((i) => i.status === 'Pending')
        .reduce((s, i) => s + toMoney(i.amount), 0),
      rejectedValue: inv
        .filter((i) => i.status === 'Rejected')
        .reduce((s, i) => s + toMoney(i.amount), 0),
    }

    res.json({
      byVendor: Object.values(byVendor).sort((a, b) => b.total - a.total),
      byService: Object.entries(byService).map(([service, total]) => ({ service, total })),
      byProduct: Object.entries(byProduct).map(([product, total]) => ({ product, total })),
      approvalSummary,
      financeSummary: {
        approvedInvoiceValue: inv
          .filter((i) => ['Approved', 'Paid', 'Accepted'].includes(String(i.status ?? '')))
          .reduce((s, i) => s + invoiceApprovedAmount(i), 0),
        poGeneratedValue: pos.reduce((s, p) => {
          const linked = invoiceById.get(String(p.invoice_id))
          return s + poGeneratedAmount(p, linked)
        }, 0),
        paymentReleasedValue: pos
          .filter((p) => String(p.status ?? '') === PO_STATUS.Cleared)
          .reduce((s, p) => {
            const linked = invoiceById.get(String(p.invoice_id))
            const generated = poGeneratedAmount(p, linked)
            return s + poReleasedAmount({ status: p.status, released_amount: p.released_amount, amount: generated })
          }, 0),
        poCount: pos.length,
        clearedCount: pos.filter((p) => String(p.status ?? '') === PO_STATUS.Cleared).length,
      },
    })
  } catch (err) {
    next(err)
  }
})
