import React, { useEffect, useState } from 'react';
import { Check, CreditCard, ShieldCheck } from 'lucide-react';
import { apiFetch, formatDateTime, formatINR } from '../../lib/api';
import { Button, Card, Modal, PageHeader, StatusBadge } from '../../components/UI';

const PLANS = [
  {
    name: 'Starter',
    monthly: 799,
    annual: 7990,
    limit: 'Up to 50 active students',
    features: ['QR Attendance & Geofence', 'Fee Ledger & PDF Receipts', 'Tests, Ranks & Reports', 'Student & Parent Portals'],
  },
  {
    name: 'Growth',
    monthly: 1499,
    annual: 14990,
    limit: 'Up to 250 active students',
    features: [
      'Everything in Starter',
      'WhatsApp Automation Templates',
      'Custom Logo & Installable Branded App',
      'Instagram Bio Enquiry CRM',
    ],
  },
  {
    name: 'Institute Pro',
    monthly: 2999,
    annual: 29990,
    limit: 'Unlimited students & multi-branch',
    features: [
      'Everything in Growth',
      'Multi-teacher Role Permissions',
      'Priority Onboarding & Data Export',
      'Dedicated Support Desk',
    ],
  },
];

export function OwnerBilling() {
  const [activePlan, setActivePlan] = useState('Growth');
  const [cycle, setCycle] = useState<'monthly' | 'annual'>('monthly');
  const [invoices, setInvoices] = useState<
    Array<{
      id: string;
      plan_name: string;
      billing_cycle: string;
      amount: number;
      payment_method: string;
      transaction_ref: string;
      status: string;
      created_at: string;
    }>
  >([]);
  const [checkoutPlan, setCheckoutPlan] = useState<(typeof PLANS)[number] | null>(null);
  const [paymentMethod, setPaymentMethod] = useState('UPI');
  const [upiId, setUpiId] = useState('madhu@okaxis');
  const [processing, setProcessing] = useState(false);
  const [feedback, setFeedback] = useState('');

  async function load() {
    const res = await apiFetch<{
      settings: { active_plan: string; billing_cycle: 'monthly' | 'annual' };
      invoices: typeof invoices;
    }>('/api/manage/billing');
    setActivePlan(res.settings.active_plan);
    setCycle(res.settings.billing_cycle);
    setInvoices(res.invoices);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleGatewayPay(e: React.FormEvent) {
    e.preventDefault();
    if (!checkoutPlan) return;
    setProcessing(true);
    const amount = cycle === 'monthly' ? checkoutPlan.monthly : checkoutPlan.annual;
    try {
      const res = await apiFetch<{ transactionRef: string; activePlan: string }>('/api/manage/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({
          planName: checkoutPlan.name,
          billingCycle: cycle,
          amount,
          paymentMethod,
        }),
      });
      setFeedback(`Plan updated to ${res.activePlan} (${cycle}). Reference: ${res.transactionRef}`);
      setCheckoutPlan(null);
      await load();
    } finally {
      setProcessing(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Plans & Billing"
        subtitle="Manage your coaching portal subscription and billing invoices."
        actions={
          <div className="inline-flex rounded-md border border-gray-300 bg-white p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setCycle('monthly')}
              className={`rounded px-3 py-1.5 font-medium ${
                cycle === 'monthly' ? 'bg-[var(--brand-primary)] text-white' : 'text-gray-600'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setCycle('annual')}
              className={`rounded px-3 py-1.5 font-medium ${
                cycle === 'annual' ? 'bg-[var(--brand-primary)] text-white' : 'text-gray-600'
              }`}
            >
              Annual (Save 2 months)
            </button>
          </div>
        }
      />

      {feedback && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {feedback}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        {PLANS.map((plan) => {
          const isCurrent = activePlan === plan.name;
          const price = cycle === 'monthly' ? plan.monthly : plan.annual;
          return (
            <Card key={plan.name} className={isCurrent ? 'border-[var(--brand-primary)]' : ''}>
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-gray-900">{plan.name}</h3>
                {isCurrent && <StatusBadge status="active" label="Current Plan" />}
              </div>
              <p className="mt-1 text-xs text-gray-500">{plan.limit}</p>
              <p className="mt-4 text-2xl font-semibold text-gray-900 tabular-nums">
                {formatINR(price)}
                <span className="text-xs font-normal text-gray-500">/{cycle === 'monthly' ? 'mo' : 'yr'}</span>
              </p>

              <ul className="mt-4 space-y-2 border-t border-gray-100 pt-4 text-xs text-gray-700">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-start gap-2">
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>

              <Button
                className="mt-5 w-full"
                variant={isCurrent ? 'outline' : 'primary'}
                onClick={() => setCheckoutPlan(plan)}
              >
                <CreditCard className="h-3.5 w-3.5" />
                {isCurrent ? 'Renew / Switch Cycle' : `Choose ${plan.name}`}
              </Button>
            </Card>
          );
        })}
      </div>

      <Card padding={false}>
        <div className="border-b border-gray-200 px-4 py-3 sm:px-5">
          <h2 className="text-sm font-semibold text-gray-900">Billing History</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">Method</th>
                <th className="px-4 py-3">Transaction Ref</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {invoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="px-4 py-3 text-gray-500">{formatDateTime(inv.created_at)}</td>
                  <td className="px-4 py-3 font-medium text-gray-900">
                    {inv.plan_name} ({inv.billing_cycle})
                  </td>
                  <td className="px-4 py-3 text-gray-600">{inv.payment_method}</td>
                  <td className="px-4 py-3 font-mono text-gray-700">{inv.transaction_ref}</td>
                  <td className="px-4 py-3 font-medium text-gray-900 tabular-nums">{formatINR(inv.amount)}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status="paid" label={inv.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal
        open={Boolean(checkoutPlan)}
        onClose={() => setCheckoutPlan(null)}
        title="Simulated Payment Gateway"
        subtitle={
          checkoutPlan
            ? `${checkoutPlan.name} (${cycle}) — ${formatINR(
                cycle === 'monthly' ? checkoutPlan.monthly : checkoutPlan.annual
              )}`
            : ''
        }
      >
        {checkoutPlan && (
          <form onSubmit={handleGatewayPay} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-gray-700">Payment Method</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="UPI">UPI Instant Pay</option>
                <option value="Card">Debit / Credit Card</option>
                <option value="NetBanking">NetBanking</option>
              </select>
            </div>
            {paymentMethod === 'UPI' && (
              <div>
                <label className="block text-xs font-medium text-gray-700">Payer UPI ID</label>
                <input
                  required
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm"
                />
              </div>
            )}
            <div className="flex items-center gap-2 rounded-md border border-gray-200 bg-gray-50 p-3 text-xs text-gray-600">
              <ShieldCheck className="h-4 w-4 shrink-0 text-gray-500" />
              Demo gateway simulation: completes immediately and records a paid billing invoice.
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setCheckoutPlan(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={processing}>
                {processing
                  ? 'Processing...'
                  : `Pay ${formatINR(cycle === 'monthly' ? checkoutPlan.monthly : checkoutPlan.annual)}`}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
