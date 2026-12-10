import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/api';
import { 
  LayoutDashboard, 
  Users, 
  TrendingUp, 
  History,
  Clock,
  ShoppingBag,
  TrendingDown,
  Activity,
  CreditCard,
  Wallet,
  IndianRupee,
  AlertCircle,
  FileWarning,
  Percent,
  Flame,
  PiggyBank,
  FileSpreadsheet,
  Landmark
} from 'lucide-react';
import { format, subDays } from 'date-fns';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import MonthlyFinancialExportModal from './MonthlyFinancialExportModal';
import {
  computeAccountBalances,
  computeFinancialSummary,
  getExpenseEffectiveDate,
  getLiabilityEffectiveDate,
  getPaymentEffectiveDate,
  getVendorPaymentEffectiveDate
} from '../../utils/accounting';

const Dashboard = ({ onNavigateToHistory }: { onNavigateToHistory: () => void }) => {
  const { data: profile } = useQuery({ queryKey: ['profile'], queryFn: api.getProfile });
  const { data: payments = [] } = useQuery({ queryKey: ['payments'], queryFn: () => api.getPayments() });
  const { data: expenses = [] } = useQuery({ queryKey: ['expenses'], queryFn: api.getExpenses });
  const { data: sales = [] } = useQuery({ queryKey: ['sales'], queryFn: api.getSales });
  
  const { data: teamExpenses = [] } = useQuery({ 
    queryKey: ['team-expenses'], 
    queryFn: api.getTeamExpenses,
    enabled: ['Manager', 'Admin', 'Accountant'].includes(profile?.role || '')
  });

  const { data: allAdvances = [] } = useQuery({
    queryKey: ['all-advances'],
    queryFn: api.getAllAdvances,
    enabled: ['Admin', 'Accountant'].includes(profile?.role || '')
  });

  const { data: liabilities = [] } = useQuery({
    queryKey: ['liabilities'],
    queryFn: api.getLiabilities,
    enabled: ['Admin', 'Accountant'].includes(profile?.role || '')
  });

  const { data: capital = [] } = useQuery({
    queryKey: ['capital_transactions'],
    queryFn: api.getCapitalTransactions,
    enabled: ['Admin', 'Accountant'].includes(profile?.role || '')
  });

  const { data: vendorBills = [] } = useQuery({
    queryKey: ['vendor-bills'],
    queryFn: () => api.getVendorBills(),
    enabled: ['Admin', 'Accountant'].includes(profile?.role || '')
  });

  const { data: vendorPayments = [] } = useQuery({
    queryKey: ['vendor-payments'],
    queryFn: () => api.getVendorPayments(),
    enabled: ['Admin', 'Accountant'].includes(profile?.role || '')
  });

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings
  });

  const isFinanceRole = profile?.role === 'Admin' || profile?.role === 'Accountant';
  const isManager = profile?.role === 'Manager';

  const [timeframe, setTimeframe] = useState<'7d' | '1m' | '6m' | 'all'>('1m');
  const [activeChart, setActiveChart] = useState<'revenue' | 'expenses' | 'both'>('both');
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(false);

  const bankAccounts = settings?.bank_accounts || [];

  // Unified Financial Summary
  const summary = useMemo(() => {
    return computeFinancialSummary({
      payments,
      teamExpenses,
      sales,
      allAdvances,
      liabilities,
      capital,
      vendorBills,
      vendorPayments,
      bankAccounts,
      monthlyBudget: settings?.monthlyBudget || 0,
      timeframe
    });
  }, [payments, teamExpenses, sales, allAdvances, liabilities, capital, vendorBills, vendorPayments, bankAccounts, settings, timeframe]);

  const accountBalances = useMemo(() => {
    return computeAccountBalances({
      bankAccounts,
      payments,
      capital,
      vendorPayments,
      teamExpenses,
      liabilities,
      allAdvances
    });
  }, [bankAccounts, payments, capital, vendorPayments, teamExpenses, liabilities, allAdvances]);

  const filteredPayments = summary.filteredPayments;
  const filteredTeamExpenses = summary.filteredApprovedExpenses;
  const filteredPaidBills = summary.filteredPaidOperatingLiabilities;
  const filteredVendorPayments = summary.filteredVendorPayments;

  // Finance Metrics Calculation
  const financeMetrics = useMemo(() => {
    if (!isFinanceRole) return null;

    const periodTag = timeframe === '7d' ? '7 Days' : timeframe === '1m' ? '30 Days' : timeframe === '6m' ? '6 Months' : 'All Time';
    const monthlyBudget = settings?.monthlyBudget || 0;

    // Expense Breakdown (Approved Claims + Paid Operating Liabilities)
    const travelTotal = filteredTeamExpenses.reduce((sum, e) => {
      return sum + (e.trips || []).reduce((ts: number, t: any) => ts + (Number(t.amount) || 0), 0);
    }, 0);

    const foodAccTotal = filteredTeamExpenses.reduce((sum, e) => {
      return sum + (Number(e.foodAmount) || 0) + (Number(e.accommodationAmount) || 0);
    }, 0);

    const purchaseTotal = filteredTeamExpenses.reduce((sum, e) => {
      return sum + (e.purchases || []).reduce((ps: number, p: any) => ps + (Number(p.amount) || 0), 0);
    }, 0);

    const billsTotal = summary.periodBillsExpense;

    return {
      top: [
        {
          label: 'Cash Available',
          value: `₹${summary.cashAvailable.toLocaleString('en-IN')}`,
          sub: 'Inflows + Capital - Outflows - Advances',
          icon: IndianRupee,
          color: 'bg-blue-500'
        },
        {
          label: `Income (${periodTag})`,
          value: `₹${summary.totalIncome.toLocaleString('en-IN')}`,
          sub: 'Period Collections',
          icon: TrendingUp,
          color: 'bg-emerald-500'
        },
        {
          label: 'Total Capital Raised',
          value: `₹${summary.totalCapitalRaised.toLocaleString('en-IN')}`,
          sub: summary.outstandingDebt > 0 ? `₹${summary.outstandingDebt.toLocaleString('en-IN')} debt outstanding` : 'All-time Injections',
          icon: PiggyBank,
          color: 'bg-indigo-500'
        },
        {
          label: `Operating Exp. (${periodTag})`,
          value: `₹${summary.totalExp.toLocaleString('en-IN')}`,
          sub: `Claims ₹${summary.periodClaimsExpense.toLocaleString('en-IN')} + Vendors ₹${summary.periodVendorExpense.toLocaleString('en-IN')} + Bills ₹${summary.periodBillsExpense.toLocaleString('en-IN')}`,
          icon: TrendingDown,
          color: 'bg-rose-500'
        },
      ],
      second: [
        { label: `Net Profit (${periodTag})`, value: `₹${summary.netProfit.toLocaleString('en-IN')}`, sub: 'Income - Operating Exp.', icon: Activity, color: 'bg-indigo-600' },
        { label: 'Pending Receivables', value: `₹${summary.pendingCustomerPayments.toLocaleString('en-IN')}`, sub: `${summary.pendingSales.length} confirmed sales`, icon: Clock, color: 'bg-amber-500' },
        { label: 'Payables / Liabilities', value: `₹${summary.totalPayables.toLocaleString('en-IN')}`, sub: `₹${summary.overduePayables.toLocaleString('en-IN')} overdue`, icon: CreditCard, color: 'bg-rose-600' },
        { label: 'Monthly Burn Rate', value: `₹${Math.round(summary.monthlyBurnRate).toLocaleString('en-IN')}`, sub: `${summary.runwayMonths.toFixed(1)} mo runway`, icon: Flame, color: 'bg-orange-500' },
        { label: 'Budget Used (Month)', value: `${summary.budgetUsedPercent.toFixed(1)}%`, sub: `₹${summary.currentMonthExpenses.toLocaleString('en-IN')} of ₹${monthlyBudget.toLocaleString('en-IN')}`, icon: Percent, color: summary.budgetUsedPercent > 80 ? 'bg-red-500' : 'bg-emerald-500' },
        { label: 'Emp. Advances', value: `₹${summary.outstandingAdvances.toLocaleString('en-IN')}`, sub: `${summary.pendingSettlements} pending`, icon: Wallet, color: 'bg-purple-500' },
      ],
      expenseBreakdown: [
        { label: 'Travel Allowance', value: `₹${travelTotal.toLocaleString('en-IN')}`, icon: TrendingUp, color: 'bg-blue-500' },
        { label: 'Food & Accommodation', value: `₹${foodAccTotal.toLocaleString('en-IN')}`, icon: Activity, color: 'bg-orange-500' },
        { label: 'Emp. Purchases & Bills', value: `₹${(purchaseTotal + billsTotal).toLocaleString('en-IN')}`, icon: CreditCard, color: 'bg-emerald-500' },
        { label: 'Company Vendor Payouts', value: `₹${summary.periodVendorExpense.toLocaleString('en-IN')}`, icon: Landmark, color: 'bg-indigo-600' },
      ],
      alerts: [
        ...(summary.pendingCustomerPayments > 0 ? [{ type: 'warning', msg: `${summary.pendingSales.length} pending customer receivables totaling ₹${summary.pendingCustomerPayments.toLocaleString('en-IN')}` }] : []),
        ...(summary.overduePayables > 0 ? [{ type: 'error', msg: `₹${summary.overduePayables.toLocaleString('en-IN')} in overdue payables/bills require immediate attention.` }] : []),
        ...(teamExpenses.filter(e => e.status === 'Pending').length > 0 ? [{ type: 'info', msg: `${teamExpenses.filter(e => e.status === 'Pending').length} expense claims pending approval.` }] : []),
        ...(summary.budgetUsedPercent > 80 ? [{ type: 'error', msg: `Budget alert: ${summary.budgetUsedPercent.toFixed(1)}% of monthly budget utilized.` }] : []),
        ...(summary.pendingSettlements > 0 ? [{ type: 'warning', msg: `${summary.pendingSettlements} employee advances awaiting settlement.` }] : []),
      ]
    };
  }, [isFinanceRole, summary, filteredTeamExpenses, teamExpenses, settings, timeframe]);

  // Generate Chart Data
  const chartData = useMemo(() => {
    const grouped: { [key: string]: { name: string, revenue: number, expenses: number, sortKey: number } } = {};
    const isMonths = timeframe === '6m' || timeframe === 'all';
    const now = new Date();

    if (timeframe === '7d') {
      for (let i = 6; i >= 0; i--) {
        const d = subDays(now, i);
        const key = format(d, 'dd MMM');
        grouped[key] = { name: key, revenue: 0, expenses: 0, sortKey: d.getTime() };
      }
    } else if (timeframe === '1m') {
      for (let i = 29; i >= 0; i--) {
        const d = subDays(now, i);
        const key = format(d, 'dd MMM');
        grouped[key] = { name: key, revenue: 0, expenses: 0, sortKey: d.getTime() };
      }
    } else if (timeframe === '6m') {
      for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = format(d, 'MMM yyyy');
        grouped[key] = { name: key, revenue: 0, expenses: 0, sortKey: d.getTime() };
      }
    } else if (timeframe === 'all') {
      let oldest = new Date(now.getFullYear(), 0, 1);
      [
        ...filteredPayments.map(getPaymentEffectiveDate),
        ...filteredTeamExpenses.map(getExpenseEffectiveDate),
        ...filteredPaidBills.map(getLiabilityEffectiveDate),
        ...filteredVendorPayments.map(getVendorPaymentEffectiveDate)
      ].forEach(d => {
        if (!isNaN(d.getTime()) && d < oldest) oldest = d;
      });
      let current = new Date(oldest.getFullYear(), oldest.getMonth(), 1);
      const end = new Date(now.getFullYear(), now.getMonth(), 1);

      if (current.getTime() === end.getTime()) {
        current = new Date(oldest.getFullYear(), oldest.getMonth() - 1, 1);
      }

      while (current <= end) {
        const key = format(current, 'MMM yyyy');
        grouped[key] = { name: key, revenue: 0, expenses: 0, sortKey: current.getTime() };
        current = new Date(current.getFullYear(), current.getMonth() + 1, 1);
      }
    }

    const processPoint = (d: Date, amt: number, type: 'revenue' | 'expenses') => {
      if (isNaN(d.getTime())) return;
      const key = format(d, isMonths ? 'MMM yyyy' : 'dd MMM');
      if (!grouped[key]) {
        grouped[key] = {
          name: key,
          revenue: 0,
          expenses: 0,
          sortKey: isMonths ? new Date(d.getFullYear(), d.getMonth(), 1).getTime() : d.getTime()
        };
      }
      grouped[key][type] += amt;
    };

    filteredPayments.forEach(p => processPoint(getPaymentEffectiveDate(p), Number(p.amount) || 0, 'revenue'));
    filteredTeamExpenses.forEach(e => processPoint(getExpenseEffectiveDate(e), Number(e.totalAmount) || 0, 'expenses'));
    filteredPaidBills.forEach(l => processPoint(getLiabilityEffectiveDate(l), Number(l.amount) || 0, 'expenses'));
    filteredVendorPayments.forEach(vp => processPoint(getVendorPaymentEffectiveDate(vp), Number(vp.amount) || 0, 'expenses'));

    return Object.values(grouped).sort((a, b) => a.sortKey - b.sortKey).map(({ name, revenue, expenses }) => ({ name, revenue, expenses }));
  }, [filteredPayments, filteredTeamExpenses, filteredPaidBills, filteredVendorPayments, timeframe]);

  return (
    <div className="space-y-6 md:space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500 px-4 md:px-0 pb-20">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl md:text-3xl font-black text-slate-800 tracking-tight">
            {isFinanceRole ? 'Advanced Finance Dashboard' : 'Dashboard'}
          </h2>
          <p className="text-slate-500 font-medium text-sm md:text-base">Real-time overview of financial health.</p>
        </div>
        
        {isFinanceRole && (
          <div className="flex items-center gap-3 self-start md:self-auto flex-wrap">
            <div className="flex items-center gap-1.5 bg-white p-1.5 rounded-2xl border border-slate-200 shadow-sm">
              {[
                { id: '7d', label: '7D' },
                { id: '1m', label: '1M' },
                { id: '6m', label: '6M' },
                { id: 'all', label: 'ALL' }
              ].map(tf => (
                <button
                  key={tf.id}
                  onClick={() => setTimeframe(tf.id as any)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${
                    timeframe === tf.id 
                      ? 'bg-slate-900 text-white shadow-xs' 
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  {tf.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setIsExportModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl text-xs font-black shadow-md shadow-emerald-700/20 hover:shadow-lg transition-all active:scale-[0.98]"
              title="Export Monthly Financial Report & Employee Expenses to Excel"
            >
              <FileSpreadsheet size={16} />
              <span>Export Monthly Report (.xlsx)</span>
            </button>
          </div>
        )}
      </div>

      {isFinanceRole && financeMetrics ? (
        <>
          {/* Top Row: Key Income / Exp */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6">
            {financeMetrics.top.map((stat, i) => (
              <div key={i} className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm hover:shadow-lg transition-all group">
                <div className="flex items-center justify-between mb-4">
                  <div className={`p-3 rounded-2xl ${stat.color} text-white shadow-lg group-hover:scale-110 transition-transform`}>
                    <stat.icon size={20} />
                  </div>
                </div>
                <div>
                  <p className="text-slate-500 font-bold text-xs uppercase tracking-wider mb-1">{stat.label}</p>
                  <h4 className="text-2xl font-black text-slate-800 tracking-tight">{stat.value}</h4>
                </div>
              </div>
            ))}
          </div>

          {/* Company Bank & Cash Account Balances */}
          {accountBalances.length > 0 && (
            <div className="bg-slate-900 text-white p-5 rounded-3xl shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <p className="text-xs font-black uppercase tracking-wider text-slate-400 flex items-center gap-2">
                  <Landmark size={14} className="text-emerald-400" /> Company Accounts Live Balances
                </p>
                <span className="text-[11px] text-slate-400 font-medium">
                  Combined Cash: ₹{Math.round(summary.cashAvailable).toLocaleString('en-IN')}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {accountBalances.map((acc: any) => (
                  <div key={acc.id} className="bg-white/10 border border-white/10 rounded-2xl p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white truncate">{acc.bankName}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-slate-200 font-semibold">
                        {acc.isDefault ? 'Primary' : acc.accountType || 'Bank'}
                      </span>
                    </div>
                    <div className={`text-lg font-black mt-1 ${acc.balance >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                      ₹{Math.round(acc.balance).toLocaleString('en-IN')}
                    </div>
                    <div className="text-[10px] text-slate-300 mt-0.5 truncate">
                      {acc.label || acc.accountNumber} • Vendors Out: ₹{Math.round(acc.vendorOutflows).toLocaleString('en-IN')}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Second Row: Specific Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 md:gap-6">
            {financeMetrics.second.map((stat, i) => (
              <div key={i} className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden group hover:border-slate-300 transition-colors">
                <div className={`absolute -right-4 -top-4 opacity-5 ${stat.color.replace('bg-', 'text-')} group-hover:scale-110 transition-transform`}>
                  <stat.icon size={100} />
                </div>
                <div className="relative z-10">
                  <p className="text-slate-500 font-bold text-xs uppercase tracking-wider mb-2 flex items-center gap-2">
                    <stat.icon size={14} className={stat.color.replace('bg-', 'text-')} /> {stat.label}
                  </p>
                  <h4 className={`text-xl font-black ${stat.label === 'Budget Used' && parseFloat(stat.value) > 80 ? 'text-red-600' : 'text-slate-800'} tracking-tight`}>{stat.value}</h4>
                  <p className="text-slate-400 font-medium text-xs mt-1">{stat.sub}</p>
                </div>
              </div>
            ))}
          </div>

          {/* Third Row: Expense Breakdown */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6">
            {financeMetrics.expenseBreakdown.map((stat, i) => (
              <div key={i} className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden group hover:border-slate-300 transition-colors">
                <div className={`absolute -right-4 -top-4 opacity-5 ${stat.color.replace('bg-', 'text-')} group-hover:scale-110 transition-transform`}>
                  <stat.icon size={100} />
                </div>
                <div className="relative z-10">
                  <p className="text-slate-500 font-bold text-xs uppercase tracking-wider mb-2 flex items-center gap-2">
                    <stat.icon size={14} className={stat.color.replace('bg-', 'text-')} /> {stat.label}
                  </p>
                  <h4 className="text-xl font-black text-slate-800 tracking-tight">{stat.value}</h4>
                </div>
              </div>
            ))}
          </div>

          {/* Bottom Section */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 md:gap-8">
            <div className="lg:col-span-2 bg-white p-6 md:p-8 rounded-3xl border border-slate-200 shadow-sm">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-6 gap-4">
                <div>
                  <h3 className="text-xl font-black text-slate-800">Revenue vs Expenses</h3>
                  <div className="flex gap-4 mt-2">
                    <div className="flex items-center gap-1.5 text-sm font-bold text-emerald-600">
                      <div className="w-2.5 h-2.5 rounded-full bg-emerald-500"></div>
                      Total Income: ₹{summary.totalIncome.toLocaleString('en-IN')}
                    </div>
                    <div className="flex items-center gap-1.5 text-sm font-bold text-rose-600">
                      <div className="w-2.5 h-2.5 rounded-full bg-rose-500"></div>
                      Operating Expenses: ₹{summary.totalExp.toLocaleString('en-IN')}
                    </div>
                  </div>
                </div>
              </div>
              <div className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData}>
                    <defs>
                      <linearGradient id="colorRev" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.2}/>
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
                      </linearGradient>
                      <linearGradient id="colorExp" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.2}/>
                        <stop offset="95%" stopColor="#f43f5e" stopOpacity={0}/>
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{fill: '#94a3b8', fontSize: 10, fontWeight: 600}} dy={10} />
                    <YAxis axisLine={false} tickLine={false} tick={{fill: '#94a3b8', fontSize: 10, fontWeight: 600}} tickFormatter={(value) => `₹${value}`} width={60} />
                    <Tooltip contentStyle={{borderRadius: '16px', border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)', fontWeight: 'bold'}} />
                    <Area type="monotone" dataKey="revenue" name="Revenue" stroke="#10b981" strokeWidth={4} fillOpacity={1} fill="url(#colorRev)" />
                    <Area type="monotone" dataKey="expenses" name="Expenses" stroke="#f43f5e" strokeWidth={4} fillOpacity={1} fill="url(#colorExp)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="space-y-6">
              <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm">
                <h3 className="text-lg font-black text-slate-800 mb-4 flex items-center gap-2">
                  <AlertCircle className="text-amber-500" /> Financial Alerts
                </h3>
                <div className="space-y-3">
                  {financeMetrics.alerts.length === 0 ? (
                    <p className="text-slate-500 text-sm italic p-4 bg-slate-50 rounded-xl text-center">All clear! No pending alerts.</p>
                  ) : (
                    financeMetrics.alerts.map((alert, i) => (
                      <div key={i} className={`p-4 rounded-xl border flex items-start gap-3 ${
                        alert.type === 'error' ? 'bg-red-50 border-red-100 text-red-700' :
                        alert.type === 'warning' ? 'bg-amber-50 border-amber-100 text-amber-700' :
                        'bg-blue-50 border-blue-100 text-blue-700'
                      }`}>
                        <FileWarning size={16} className="mt-0.5 shrink-0" />
                        <span className="text-sm font-bold">{alert.msg}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm">
                <h3 className="text-lg font-black text-slate-800 mb-4">Recent Activity</h3>
                <div className="space-y-4">
                  {[
                    ...filteredPayments.map(p => ({ ...p, _type: 'payment', _dt: getPaymentEffectiveDate(p).getTime() })),
                    ...filteredTeamExpenses.map(e => ({ ...e, _type: 'expense', _dt: getExpenseEffectiveDate(e).getTime() })),
                    ...filteredPaidBills.map(l => ({ ...l, _type: 'bill', _dt: getLiabilityEffectiveDate(l).getTime() })),
                    ...filteredVendorPayments.map(vp => ({ ...vp, _type: 'vendor_payment', _dt: getVendorPaymentEffectiveDate(vp).getTime() }))
                  ]
                    .sort((a, b) => b._dt - a._dt)
                    .slice(0, 5)
                    .map((item, i) => (
                      <div key={i} className="flex items-center justify-between group">
                        <div className="flex items-center gap-3">
                          <div className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm ${item._type === 'payment' ? 'bg-emerald-50 text-emerald-600' : 'bg-red-50 text-red-500'}`}>
                            {item._type === 'payment' ? <CreditCard size={16} /> : <ShoppingBag size={16} />}
                          </div>
                          <div>
                            <p className="text-sm font-black text-slate-800 line-clamp-1">
                              {item._type === 'payment'
                                ? `Payment ${item.receipt_number}`
                                : item._type === 'vendor_payment'
                                  ? `Vendor Payout: ${item.vendors?.name || 'Vendor'}`
                                  : item._type === 'bill'
                                    ? `Bill Paid: ${item.title}`
                                    : 'Expense Claim'}
                            </p>
                            <p className="text-xs font-medium text-slate-400">{format(new Date(item._dt), 'dd MMM yyyy')}</p>
                          </div>
                        </div>
                        <div className={`font-black text-sm ${item._type === 'payment' ? 'text-emerald-600' : 'text-slate-800'}`}>
                          {item._type === 'payment' ? '+' : '-'}₹{(item.amount || item.totalAmount || 0).toLocaleString('en-IN')}
                        </div>
                      </div>
                    ))
                  }
                </div>
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="bg-white p-8 rounded-3xl border border-slate-200 text-center">
          <h3 className="text-xl font-bold text-slate-800 mb-2">Welcome to {settings?.companyName || 'Futurr ERP'}</h3>
          <p className="text-slate-500">Your role doesn't have access to the advanced financial dashboard.</p>
        </div>
      )}

      {isFinanceRole && (
        <MonthlyFinancialExportModal
          isOpen={isExportModalOpen}
          onClose={() => setIsExportModalOpen(false)}
          payments={payments}
          teamExpenses={teamExpenses}
          sales={sales}
          allAdvances={allAdvances}
          capital={capital}
          liabilities={liabilities}
          vendorBills={vendorBills}
          vendorPayments={vendorPayments}
        />
      )}
    </div>
  );
};

export default Dashboard;
