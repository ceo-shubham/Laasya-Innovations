import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CheckCircle2, FileDown, Plus, History, XCircle, RefreshCw } from 'lucide-react';
import { apiFetch, formatDate, formatDateTime, formatINR, type InstituteSettings } from '../../lib/api';
import { downloadFeeReceiptPdf } from '../../lib/pdf';
import { Button, Card, Modal, PageHeader, StatusBadge } from '../../components/UI';

interface FeeInvoice {
  id: string;
  student_id: string;
  batch_id: string;
  student_name: string;
  roll_no: string;
  parent_name: string;
  parent_phone: string;
  batch_name: string;
  title: string;
  month: string;
  amount: number;
  due_date: string;
  status: 'due' | 'pending_verification' | 'paid' | 'rejected';
  payment_method: string | null;
  utr: string | null;
  paid_at: string | null;
  verified_at: string | null;
  verified_by: string | null;
  receipt_no: string | null;
  rejection_reason: string | null;
}

interface AuditLog {
  id: string;
  invoice_id: string;
  action: string;
  previous_status: string | null;
  new_status: string;
  actor_name: string;
  actor_role: string;
  utr: string | null;
  note: string | null;
  created_at: string;
  invoice_title: string;
  student_name: string;
  amount: number;
}

export function OwnerFees({
  institute,
  onRefreshCounts,
}: {
  institute: InstituteSettings | null;
  onRefreshCounts: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const isReviewRoute = location.pathname.endsWith('/review');

  const [tab, setTab] = useState<'review' | 'all' | 'audit'>(isReviewRoute ? 'review' : 'review');
  const [invoices, setInvoices] = useState<FeeInvoice[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [students, setStudents] = useState<Array<{ id: string; roll_no: string; name: string }>>([]);
  const [batches, setBatches] = useState<Array<{ id: string; name: string; monthly_fee: number }>>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [statusModal, setStatusModal] = useState<FeeInvoice | null>(null);
  const [newStatus, setNewStatus] = useState<'paid' | 'pending_verification' | 'rejected' | 'due'>('paid');
  const [statusNote, setStatusNote] = useState('');

  const [studentId, setStudentId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [title, setTitle] = useState('Monthly Tuition Fee');
  const [amount, setAmount] = useState('3500');
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (location.pathname.endsWith('/review')) {
      setTab('review');
    }
  }, [location.pathname]);

  async function load() {
    const res = await apiFetch<{
      invoices: FeeInvoice[];
      auditLogs: AuditLog[];
      students: Array<{ id: string; roll_no: string; name: string }>;
      batches: Array<{ id: string; name: string; monthly_fee: number }>;
    }>('/api/manage/fees');
    setInvoices(res.invoices);
    setAuditLogs(res.auditLogs);
    setStudents(res.students);
    setBatches(res.batches);
    if (res.students.length && !studentId) setStudentId(res.students[0].id);
    if (res.batches.length && !batchId) {
      setBatchId(res.batches[0].id);
      setAmount(String(res.batches[0].monthly_fee));
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleVerify(inv: FeeInvoice) {
    setErrorMsg('');
    try {
      const res = await apiFetch<{ receiptNo: string }>(`/api/manage/fees/${inv.id}/verify`, {
        method: 'POST',
      });
      setFeedback(`Verified payment for ${inv.student_name}. PDF receipt ${res.receiptNo} sent to parent portal.`);
      await load();
      onRefreshCounts();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to verify payment.');
    }
  }

  async function handleReject(inv: FeeInvoice) {
    setErrorMsg('');
    try {
      await apiFetch(`/api/manage/fees/${inv.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'UTR reference not matched in statement' }),
      });
      setFeedback(`Marked ${inv.student_name}'s payment as rejected and logged action.`);
      await load();
      onRefreshCounts();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reject payment.');
    }
  }

  async function handleChangeStatus(e: React.FormEvent) {
    e.preventDefault();
    if (!statusModal) return;
    await apiFetch(`/api/manage/fees/${statusModal.id}/status`, {
      method: 'POST',
      body: JSON.stringify({ status: newStatus, note: statusNote }),
    });
    setFeedback(`Updated status for ${statusModal.student_name} to ${newStatus} (logged in audit history).`);
    setStatusModal(null);
    setStatusNote('');
    await load();
    onRefreshCounts();
  }

  async function handleCreateInvoice(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/manage/fees', {
      method: 'POST',
      body: JSON.stringify({ studentId, batchId, title, amount: Number(amount) }),
    });
    setCreateOpen(false);
    setFeedback('New fee invoice created.');
    await load();
  }

  function downloadPdf(inv: FeeInvoice) {
    downloadFeeReceiptPdf({
      instituteName: institute?.name || 'Laasya Innovations',
      instituteAddress:
        institute?.address || 'Beside APSRTC Bus Stand Road, Kadapa, S.Mydukur, AP 516172',
      institutePhone: institute?.phone || '+91 98856 46700',
      receiptNo: inv.receipt_no || `RCPT-${inv.id}`,
      studentName: inv.student_name,
      rollNo: inv.roll_no,
      batchName: inv.batch_name,
      title: inv.title,
      amount: inv.amount,
      paymentMethod: inv.payment_method || 'UPI',
      utr: inv.utr || '-',
      verifiedAt: inv.verified_at || new Date().toISOString(),
      verifiedBy: inv.verified_by || 'Madhu (Director)',
    });
  }

  const pendingList = invoices.filter((i) => i.status === 'pending_verification');
  const displayList = tab === 'review' ? pendingList : invoices;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fees & Payment Verification"
        subtitle="Confirm UPI submissions with one tap to send PDF receipts. Every status change is logged."
        actions={
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            Create Fee Invoice
          </Button>
        }
      />

      {feedback && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-900">
          {errorMsg}
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 pb-3">
        <button
          type="button"
          onClick={() => {
            setTab('review');
            navigate('/manage/fees/review');
          }}
          className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
            tab === 'review'
              ? 'bg-[var(--brand-primary)] text-white'
              : 'border border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
          }`}
        >
          Payments to Verify ({pendingList.length})
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('all');
            navigate('/manage/fees');
          }}
          className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
            tab === 'all'
              ? 'bg-[var(--brand-primary)] text-white'
              : 'border border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
          }`}
        >
          All Invoices ({invoices.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('audit')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
            tab === 'audit'
              ? 'bg-[var(--brand-primary)] text-white'
              : 'border border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
          }`}
        >
          <History className="h-3.5 w-3.5" />
          Audit Log ({auditLogs.length})
        </button>
      </div>

      {tab === 'audit' ? (
        <Card padding={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Student</th>
                  <th className="px-4 py-3">Transition</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">UTR / Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-3 text-gray-500">{formatDateTime(log.created_at)}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-gray-900">{log.student_name}</p>
                      <p className="text-gray-500">{formatINR(log.amount)}</p>
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-gray-500">{log.previous_status || 'new'}</span>
                      <span className="mx-1.5 text-gray-400">-&gt;</span>
                      <StatusBadge status={log.new_status} />
                    </td>
                    <td className="px-4 py-3 text-gray-700">
                      {log.actor_name} ({log.actor_role})
                    </td>
                    <td className="px-4 py-3 text-gray-600">
                      {log.utr && <span className="mr-2 font-mono">{log.utr}</span>}
                      {log.note}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <Card padding={false}>
          {displayList.length === 0 ? (
            <div className="py-10 text-center text-xs text-gray-500">
              No payments pending verification. Switch to &quot;All Invoices&quot; to inspect verified or due fees.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                  <tr>
                    <th className="px-4 py-3">Student &amp; Batch</th>
                    <th className="px-4 py-3">Description</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">UTR / Method</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {displayList.map((inv) => (
                    <tr key={inv.id} className="hover:bg-gray-50/70">
                      <td className="px-4 py-3">
                        <p className="font-medium text-gray-900">
                          {inv.student_name} <span className="font-mono text-gray-400">({inv.roll_no})</span>
                        </p>
                        <p className="text-gray-500">{inv.batch_name}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-gray-800">{inv.title}</p>
                        <p className="text-gray-400">Due: {formatDate(inv.due_date)}</p>
                      </td>
                      <td className="px-4 py-3 font-semibold text-gray-900 tabular-nums">
                        {formatINR(inv.amount)}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono text-gray-800">{inv.utr || '-'}</p>
                        <p className="text-gray-400">{inv.payment_method || 'Unpaid'}</p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={inv.status} />
                        {inv.receipt_no && (
                          <p className="mt-1 font-mono text-[10px] text-gray-500">{inv.receipt_no}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {inv.status === 'pending_verification' && (
                            <>
                              <Button size="sm" onClick={() => handleVerify(inv)}>
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Received
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => handleReject(inv)}>
                                <XCircle className="h-3.5 w-3.5" />
                                Reject
                              </Button>
                            </>
                          )}
                          {inv.status === 'paid' && (
                            <Button size="sm" variant="outline" onClick={() => downloadPdf(inv)}>
                              <FileDown className="h-3.5 w-3.5" />
                              PDF Receipt
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setStatusModal(inv);
                              setNewStatus(inv.status);
                            }}
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Change Status
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Create Invoice Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Fee Invoice">
        <form onSubmit={handleCreateInvoice} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-gray-700">Student</label>
            <select
              value={studentId}
              onChange={(e) => setStudentId(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.roll_no})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Batch</label>
            <select
              value={batchId}
              onChange={(e) => {
                setBatchId(e.target.value);
                const b = batches.find((x) => x.id === e.target.value);
                if (b) setAmount(String(b.monthly_fee));
              }}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700">Title</label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Amount (INR)</label>
              <input
                type="number"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Create Invoice</Button>
          </div>
        </form>
      </Modal>

      {/* Change Status Modal (Audit Logged) */}
      <Modal
        open={Boolean(statusModal)}
        onClose={() => setStatusModal(null)}
        title="Change Payment Status"
        subtitle={statusModal ? `${statusModal.student_name} — ${formatINR(statusModal.amount)}` : ''}
      >
        <form onSubmit={handleChangeStatus} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-gray-700">New Status</label>
            <select
              value={newStatus}
              onChange={(e) => setNewStatus(e.target.value as 'paid' | 'pending_verification' | 'rejected' | 'due')}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              <option value="paid">Paid (Verified)</option>
              <option value="pending_verification">Pending Verification</option>
              <option value="rejected">Rejected</option>
              <option value="due">Due (Unpaid)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Audit Note</label>
            <input
              required
              value={statusNote}
              onChange={(e) => setStatusNote(e.target.value)}
              placeholder="Reason for updating status"
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setStatusModal(null)}>
              Cancel
            </Button>
            <Button type="submit">Update &amp; Log</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
