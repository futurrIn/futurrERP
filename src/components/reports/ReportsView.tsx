import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/api';
import { format, startOfMonth, endOfMonth, isWithinInterval } from 'date-fns';
import { FileText, Download, Filter, TrendingUp, TrendingDown, Scale } from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  getExpenseEffectiveDate,
  getLiabilityEffectiveDate,
  getPaymentEffectiveDate,
  getVendorPaymentEffectiveDate,
  isLiabilityAlreadyInExpenses,
  isLoanRepaymentLiability,
  isUnconvertedQuotation
} from '../../utils/accounting';

const ReportsView = () => {
  const [reportType, setReportType] = useState<'pnl' | 'sales' | 'payments' | 'expenses' | 'liabilities' | 'vendors'>('pnl');
  const [dateRange, setDateRange] = useState<'month' | 'all'>('month');

  const { data: sales = [] } = useQuery({ queryKey: ['sales'], queryFn: api.getSales });
  const { data: payments = [] } = useQuery({ queryKey: ['payments'], queryFn: () => api.getPayments() });
  const { data: teamExpenses = [] } = useQuery({ queryKey: ['team-expenses'], queryFn: api.getTeamExpenses });
  const { data: liabilities = [] } = useQuery({ queryKey: ['liabilities'], queryFn: api.getLiabilities });
  const { data: vendorBills = [] } = useQuery({ queryKey: ['vendor-bills'], queryFn: () => api.getVendorBills() });
  const { data: vendorPayments = [] } = useQuery({ queryKey: ['vendor-payments'], queryFn: () => api.getVendorPayments() });

  const now = new Date();
  const start = startOfMonth(now);
  const end = endOfMonth(now);

  const inRange = (d: Date) =>
    dateRange === 'all' || (!isNaN(d.getTime()) && isWithinInterval(d, { start, end }));

  const filteredSales = useMemo(
    () => sales.filter((s: any) => !isUnconvertedQuotation(s) && inRange(new Date(s.created_at))),
    [sales, dateRange]
  );

  const filteredPayments = useMemo(
    () => payments.filter((p: any) => p.status !== 'Failed' && inRange(getPaymentEffectiveDate(p))),
    [payments, dateRange]
  );

  const filteredApprovedExpenses = useMemo(
    () => teamExpenses.filter((e: any) => e.status === 'Approved' && inRange(getExpenseEffectiveDate(e))),
    [teamExpenses, dateRange]
  );

  const filteredLiabilities = useMemo(
    () => liabilities.filter((l: any) => inRange(getLiabilityEffectiveDate(l))),
    [liabilities, dateRange]
  );

  const paidOperatingBills = useMemo(
    () =>
      filteredLiabilities.filter(
        (l: any) => l.status === 'Paid' && !isLoanRepaymentLiability(l) && !isLiabilityAlreadyInExpenses(l)
      ),
    [filteredLiabilities]
  );

  const filteredVendorPayments = useMemo(
    () => vendorPayments.filter((vp: any) => inRange(getVendorPaymentEffectiveDate(vp))),
    [vendorPayments, dateRange]
  );

  const filteredVendorBills = useMemo(
    () => vendorBills.filter((b: any) => inRange(new Date(b.bill_date || b.created_at))),
    [vendorBills, dateRange]
  );

  const summary = useMemo(() => {
    const collectedRevenue = filteredPayments.reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
    const invoicedRevenue = filteredSales.reduce((s: number, sale: any) => s + (Number(sale.final_amount) || 0), 0);
    const outputGst = filteredSales.reduce((s: number, sale: any) => s + (Number(sale.tax) || 0), 0);
    const claimsExpense = filteredApprovedExpenses.reduce((s: number, e: any) => s + (Number(e.totalAmount) || 0), 0);
    const operatingBills = paidOperatingBills.reduce((s: number, l: any) => s + (Number(l.amount) || 0), 0);
    const vendorPayoutsExpense = filteredVendorPayments.reduce((s: number, vp: any) => s + (Number(vp.amount) || 0), 0);
    const liabilityInputGst = filteredLiabilities
      .filter((l: any) => l.status === 'Paid')
      .reduce((s: number, l: any) => s + (Number(l.gst_amount) || 0), 0);
    const vendorInputGst = filteredVendorBills
      .filter((b: any) => b.status !== 'Cancelled')
      .reduce((s: number, b: any) => s + (Number(b.gst_amount) || 0), 0);
    const inputGst = liabilityInputGst + vendorInputGst;

    const totalOperatingExpenses = claimsExpense + operatingBills + vendorPayoutsExpense;
    const netCashProfit = collectedRevenue - totalOperatingExpenses;
    const netGstPayable = Math.max(0, outputGst - inputGst);

    return {
      collectedRevenue,
      invoicedRevenue,
      outputGst,
      claimsExpense,
      operatingBills,
      vendorPayoutsExpense,
      inputGst,
      totalOperatingExpenses,
      netCashProfit,
      netGstPayable
    };
  }, [filteredPayments, filteredSales, filteredApprovedExpenses, paidOperatingBills, filteredLiabilities, filteredVendorPayments, filteredVendorBills]);

  const recordCount =
    reportType === 'sales'
      ? filteredSales.length
      : reportType === 'payments'
        ? filteredPayments.length
        : reportType === 'expenses'
          ? filteredApprovedExpenses.length + paidOperatingBills.length + filteredVendorPayments.length
          : reportType === 'vendors'
            ? filteredVendorPayments.length
            : reportType === 'liabilities'
              ? filteredLiabilities.length
              : 1;

  const handleExport = () => {
    const wb = XLSX.utils.book_new();

    if (reportType === 'pnl') {
      const pnlRows = [
        { LineItem: 'Collected Revenue (Cash Inflow)', Amount_INR: summary.collectedRevenue },
        { LineItem: 'Invoiced Sales (Accrual, incl. GST)', Amount_INR: summary.invoicedRevenue },
        { LineItem: 'Output GST Collected / Billed', Amount_INR: summary.outputGst },
        { LineItem: 'Approved Employee Expense Claims', Amount_INR: summary.claimsExpense },
        { LineItem: 'Company Vendor Payouts', Amount_INR: summary.vendorPayoutsExpense },
        { LineItem: 'Paid Operating Bills / Liabilities', Amount_INR: summary.operatingBills },
        { LineItem: 'Total Operating Expenses', Amount_INR: summary.totalOperatingExpenses },
        { LineItem: 'Net Operating Profit (Cash Basis)', Amount_INR: summary.netCashProfit },
        { LineItem: 'Input GST Credit (from Paid Bills)', Amount_INR: summary.inputGst },
        { LineItem: 'Estimated Net GST Liability', Amount_INR: summary.netGstPayable }
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pnlRows), 'P&L and GST Summary');
    } else if (reportType === 'sales') {
      const rows = filteredSales.map((s: any) => ({
        Date: format(new Date(s.created_at), 'dd MMM yyyy'),
        Customer: s.customers?.name || '-',
        Category: s.category,
        Product: s.service_product,
        Subtotal: s.amount,
        Discount: s.discount,
        Tax_GST: s.tax,
        FinalAmount: s.final_amount,
        Status: s.status
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Sales Report');
    } else if (reportType === 'payments') {
      const rows = filteredPayments.map((p: any) => ({
        Date: format(getPaymentEffectiveDate(p), 'dd MMM yyyy'),
        ReceiptNo: p.receipt_number,
        Amount: p.amount,
        Method: p.payment_method,
        Reference: p.transaction_id || '-'
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Payments Report');
    } else if (reportType === 'expenses') {
      const claimRows = filteredApprovedExpenses.map((e: any) => ({
        Source: 'Employee Claim',
        Date: format(getExpenseEffectiveDate(e), 'dd MMM yyyy'),
        EmployeeOrVendor: e.employee?.fullName || e.employeeName || '-',
        Category: e.employeeDepartment || 'Reimbursement',
        Amount: e.totalAmount,
        Status: e.status
      }));
      const billRows = paidOperatingBills.map((l: any) => ({
        Source: 'Operating Bill / Liability',
        Date: format(getLiabilityEffectiveDate(l), 'dd MMM yyyy'),
        EmployeeOrVendor: l.vendor_name || l.title,
        Category: l.category,
        Amount: l.amount,
        Status: l.status
      }));
      const vendorRows = filteredVendorPayments.map((vp: any) => ({
        Source: 'Company Vendor Payout',
        Date: format(getVendorPaymentEffectiveDate(vp), 'dd MMM yyyy'),
        EmployeeOrVendor: vp.vendors?.name || 'Vendor',
        Category: vp.vendors?.category || 'Vendor Payment',
        Amount: vp.amount,
        Status: 'Paid'
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([...claimRows, ...vendorRows, ...billRows]), 'Operating Expenses');
    } else if (reportType === 'vendors') {
      const vendorPayRows = filteredVendorPayments.map((vp: any) => ({
        Date: format(getVendorPaymentEffectiveDate(vp), 'dd MMM yyyy'),
        Vendor: vp.vendors?.name || '-',
        Company: vp.vendors?.company || '-',
        BillNo: vp.vendor_bills?.bill_number || 'Direct Payout',
        Method: vp.payment_method || '-',
        Reference: vp.transaction_id || '-',
        Amount: vp.amount
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(vendorPayRows), 'Vendor Payouts');
    } else {
      const rows = filteredLiabilities.map((l: any) => ({
        Title: l.title,
        Category: l.category,
        Type: isLoanRepaymentLiability(l) ? 'Loan Repayment' : 'Operating Payable',
        Vendor: l.vendor_name || '-',
        BillNo: l.bill_number || '-',
        DueDate: l.due_date,
        PaidDate: l.paid_date || '-',
        Amount: l.amount,
        InputGST: l.gst_amount || 0,
        Status: l.status
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Liabilities');
    }

    XLSX.writeFile(wb, `${reportType}-report-${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <FileText className="text-indigo-600" /> Financial &amp; Tax Reports
          </h2>
          <p className="text-slate-500 text-sm mt-1">Generate reconciled P&amp;L, GST, sales, expense, and payable reports.</p>
        </div>
        <button
          onClick={handleExport}
          className="bg-emerald-600 text-white px-5 py-2.5 rounded-xl font-bold flex items-center gap-2 hover:bg-emerald-700 transition-colors shadow-lg shadow-emerald-200"
        >
          <Download size={20} /> Export Excel (.xlsx)
        </button>
      </div>

      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row gap-4 items-center">
        <div className="flex items-center gap-2 font-bold text-slate-700">
          <Filter size={18} className="text-slate-400" /> Filters:
        </div>
        <select
          value={reportType}
          onChange={(e) => setReportType(e.target.value as any)}
          className="px-4 py-2 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500/20 font-semibold"
        >
          <option value="pnl">P&amp;L &amp; GST Summary</option>
          <option value="sales">Confirmed Sales &amp; Tax</option>
          <option value="payments">Payments &amp; Receipts</option>
          <option value="expenses">Operating Expenses (Claims + Vendors + Bills)</option>
          <option value="vendors">Company Vendor Payouts</option>
          <option value="liabilities">Liabilities &amp; Payables</option>
        </select>
        <select
          value={dateRange}
          onChange={(e) => setDateRange(e.target.value as any)}
          className="px-4 py-2 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500/20 font-semibold"
        >
          <option value="month">This Month</option>
          <option value="all">All Time</option>
        </select>
      </div>

      {reportType === 'pnl' ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase text-emerald-600">
              <TrendingUp size={16} /> Revenue &amp; Output GST
            </div>
            <div className="text-2xl font-black text-slate-800">₹{summary.collectedRevenue.toLocaleString('en-IN')}</div>
            <p className="text-xs text-slate-500">
              Invoiced: ₹{summary.invoicedRevenue.toLocaleString('en-IN')} • Output GST: ₹{summary.outputGst.toLocaleString('en-IN')}
            </p>
          </div>
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase text-rose-600">
              <TrendingDown size={16} /> Operating Expenses
            </div>
            <div className="text-2xl font-black text-slate-800">₹{summary.totalOperatingExpenses.toLocaleString('en-IN')}</div>
            <p className="text-xs text-slate-500">
              Claims: ₹{summary.claimsExpense.toLocaleString('en-IN')} • Vendors: ₹{summary.vendorPayoutsExpense.toLocaleString('en-IN')} • Bills: ₹{summary.operatingBills.toLocaleString('en-IN')}
            </p>
          </div>
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase text-indigo-600">
              <Scale size={16} /> Net Cash Profit &amp; GST
            </div>
            <div className={`text-2xl font-black ${summary.netCashProfit >= 0 ? 'text-indigo-700' : 'text-rose-600'}`}>
              ₹{summary.netCashProfit.toLocaleString('en-IN')}
            </div>
            <p className="text-xs text-slate-500">
              Input GST: ₹{summary.inputGst.toLocaleString('en-IN')} • Net GST: ₹{summary.netGstPayable.toLocaleString('en-IN')}
            </p>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden p-8 text-center">
          <h3 className="text-xl font-bold text-slate-800 mb-2">
            {reportType.toUpperCase()} Report Preview
          </h3>
          <p className="text-slate-500 mb-6">
            Showing data for {dateRange === 'month' ? 'this month' : 'all time'}. Found {recordCount} records.
          </p>
          <button
            onClick={handleExport}
            className="bg-indigo-50 text-indigo-600 px-6 py-3 rounded-xl font-bold hover:bg-indigo-100 transition-colors"
          >
            Download Full Report
          </button>
        </div>
      )}
    </div>
  );
};

export default ReportsView;
