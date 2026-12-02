/**
 * CUOTAS DEMO: porcentajes inventados exclusivamente para probar el diseño.
 * NO reflejan tasas, promociones ni planes habilitados para Gerónimo Deportes.
 * Antes de activar cobros reales consultar planes disponibles según tarjeta/banco,
 * validar TEA/CFT y el total exacto informado por Payway.
 */
export interface InstallmentPlan {
  count: number;
  surchargePercent: number;
  demo: true;
}
export interface InstallmentQuote {
  installments: number;
  cashPrice: number;
  surchargePercent: number;
  surcharge: number;
  financedTotal: number;
  perInstallment: number;
  finalInstallment: number;
  noInterest: boolean;
}

export const DEMO_INSTALLMENT_PLANS: ReadonlyArray<InstallmentPlan> = [
  { count: 1, surchargePercent: 0, demo: true },
  { count: 3, surchargePercent: 0, demo: true },
  { count: 6, surchargePercent: 18, demo: true },
  { count: 12, surchargePercent: 42, demo: true }
];

/** All arithmetic is done in integer cents to keep the financed total consistent. */
export function installmentQuote(baseAmount: number, plan: InstallmentPlan): InstallmentQuote {
  const installments = plan.count;
  if (!Number.isSafeInteger(installments) || installments < 1 || installments > 48) throw new Error('Plan inválido');
  const cashCents = Math.max(0, Math.round(baseAmount * 100));
  const totalCents = Math.round(cashCents * (1 + plan.surchargePercent / 100));
  const surchargeCents = totalCents - cashCents;
  const perCents = Math.floor(totalCents / installments);
  const finalCents = totalCents - perCents * (installments - 1);
  return {
    installments,
    cashPrice: cashCents / 100,
    surchargePercent: plan.surchargePercent,
    surcharge: surchargeCents / 100,
    financedTotal: totalCents / 100,
    perInstallment: perCents / 100,
    finalInstallment: finalCents / 100,
    noInterest: plan.surchargePercent === 0
  };
}
