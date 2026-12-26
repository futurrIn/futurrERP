import {
  differenceInCalendarMonths,
  endOfMonth,
  isAfter,
  isPast,
  isWithinInterval,
  startOfMonth,
  subDays
} from 'date-fns';

export type TimeframeOption = '7d' | '1m' | '6m' | 'all';

/**
 * Returns true when a sale row represents an unconverted quotation/proposal
 * rather than a confirmed receivable or completed sale.
 */
export function isUnconvertedQuotation(sale: any): boolean {
  if (!sale) return false;
  if (sale.status === 'Quotation') return true;
  if (sale.status !== 'Pending') return false;
  return (
    sale.dynamic_fields?.mode === 'quotation' ||
    sale.df_mode === 'quotation' ||
    sale.category === 'Quotation / Proposal' ||
    String(sale.project_name || '').startsWith('QUO-')
  );
}

/**
 * Returns true if a liability represents debt principal repayment rather than
 * an operating expense (repaying a loan reduces cash & debt, not net profit).
 */
export function isLoanRepaymentLiability(liability: any): boolean {
  if (!liability) return false;
  return Boolean(liability.is_loan_repayment) || liability.category === 'Loan Repayments';
}

/**
 * Returns true if a paid liability was already logged in the expenses table
 * so it is excluded from cash/P&L deductions to prevent double-counting.
 */
export function isLiabilityAlreadyInExpenses(liability: any): boolean {
  if (!liability) return false;
  return Boolean(liability.recorded_in_expenses || liability.linked_expense_id);
}

/**
 * Returns the date used to place a liability payment in cash-flow & P&L timelines.
 */
export function getLiabilityEffectiveDate(liability: any): Date {
  const raw = liability?.paid_date || liability?.updated_at || liability?.due_date || liability?.created_at;
  return raw ? new Date(raw) : new Date();
}

export function getExpenseEffectiveDate(expense: any): Date {
  const raw = expense?.date || expense?.createdAt || expense?.created_at;
  return raw ? new Date(raw) : new Date();
}

export function getPaymentEffectiveDate(payment: any): Date {
  const raw = payment?.payment_date || payment?.created_at || payment?.date;
  return raw ? new Date(raw) : new Date();
}

export function getVendorPaymentEffectiveDate(payment: any): Date {
  const raw = payment?.payment_date || payment?.created_at;
  return raw ? new Date(raw) : new Date();
}

export function isInTimeframe(date: Date, timeframe: TimeframeOption, now: Date = new Date()): boolean {
  if (timeframe === 'all') return true;
  if (isNaN(date.getTime())) return false;
  let cutoff = new Date(now);
  if (timeframe === '7d') cutoff = subDays(now, 7);
  else if (timeframe === '1m') cutoff = subDays(now, 30);
  else if (timeframe === '6m') cutoff = subDays(now, 180);
  return isAfter(date, cutoff);
}

/**
 * Computes unified financial metrics across payments, expenses, liabilities,
 * employee advances, sales receivables, and capital injections.
 */
export function computeFinancialSummary({
  payments = [],
  teamExpenses = [],
  sales = [],
  allAdvances = [],
  liabilities = [],
  capital = [],
  vendorBills = [],
  vendorPayments = [],
  bankAccounts = [],
  monthlyBudget = 0,
  timeframe = '1m',
  now = new Date()
}: {
  payments: any[];
  teamExpenses: any[];
  sales: any[];
  allAdvances: any[];
  liabilities: any[];
  capital: any[];
  vendorBills?: any[];
  vendorPayments?: any[];
  bankAccounts?: any[];
  monthlyBudget?: number;
  timeframe?: TimeframeOption;
  now?: Date;
}) {
  const completedPayments = payments.filter((p: any) => p.status !== 'Failed');
  const approvedExpenses = teamExpenses.filter((e: any) => e.status === 'Approved');
  const paidLiabilities = liabilities.filter((l: any) => l.status === 'Paid' && !isLiabilityAlreadyInExpenses(l));
  const paidOperatingLiabilities = paidLiabilities.filter((l: any) => !isLoanRepaymentLiability(l));
  const paidLoanRepayments = paidLiabilities.filter((l: any) => isLoanRepaymentLiability(l));

  // All-time cash & balance components
  const totalOpeningBalance = bankAccounts.reduce((sum, acc: any) => sum + (Number(acc.openingBalance) || 0), 0);
  const allTimeIncome = completedPayments.reduce((sum, p: any) => sum + (Number(p.amount) || 0), 0);
  const allTimeApprovedExpenses = approvedExpenses.reduce((sum, e: any) => sum + (Number(e.totalAmount) || 0), 0);
  const allTimePaidOperatingLiabilities = paidOperatingLiabilities.reduce((sum, l: any) => sum + (Number(l.amount) || 0), 0);
  const allTimePaidLoanRepayments = paidLoanRepayments.reduce((sum, l: any) => sum + (Number(l.amount) || 0), 0);
  const allTimeVendorPayments = vendorPayments.reduce((sum, vp: any) => sum + (Number(vp.amount) || 0), 0);

  const outstandingAdvances = allAdvances
    .filter((a: any) => a.status !== 'Cancelled')
    .reduce((sum, a: any) => sum + (Number(a.remaining_amount) || 0), 0);
  const writtenOffAdvances = allAdvances
    .filter((a: any) => a.status !== 'Cancelled')
    .reduce((sum, a: any) => sum + (Number(a.written_off_amount) || 0), 0);

  const pendingSettlements = allAdvances.filter(
    (a: any) => (Number(a.remaining_amount) || 0) > 0 && a.status !== 'Cancelled'
  ).length;

  const totalCapitalRaised = capital.reduce((sum, c: any) => sum + (Number(c.amount) || 0), 0);
  const totalLoansRaised = capital
    .filter((c: any) => c.type === 'Loan')
    .reduce((sum, c: any) => sum + (Number(c.amount) || 0), 0);
  const outstandingDebt = Math.max(0, totalLoansRaised - allTimePaidLoanRepayments);

  // Real-time cumulative cash: Opening + Inflows + Capital - Approved Claims - Paid Bills - Loan Repayments - Vendor Payouts - Advances
  const cashAvailable =
    totalOpeningBalance +
    allTimeIncome +
    totalCapitalRaised -
    allTimeApprovedExpenses -
    allTimePaidOperatingLiabilities -
    allTimePaidLoanRepayments -
    allTimeVendorPayments -
    outstandingAdvances -
    writtenOffAdvances;

  // Timeframe-filtered operating P&L metrics
  const filteredPayments = completedPayments.filter((p: any) => isInTimeframe(getPaymentEffectiveDate(p), timeframe, now));
  const filteredApprovedExpenses = approvedExpenses.filter((e: any) => isInTimeframe(getExpenseEffectiveDate(e), timeframe, now));
  const filteredPaidOperatingLiabilities = paidOperatingLiabilities.filter((l: any) =>
    isInTimeframe(getLiabilityEffectiveDate(l), timeframe, now)
  );
  const filteredVendorPayments = vendorPayments.filter((vp: any) =>
    isInTimeframe(getVendorPaymentEffectiveDate(vp), timeframe, now)
  );

  const totalIncome = filteredPayments.reduce((sum, p: any) => sum + (Number(p.amount) || 0), 0);
  const periodClaimsExpense = filteredApprovedExpenses.reduce((sum, e: any) => sum + (Number(e.totalAmount) || 0), 0);
  const periodBillsExpense = filteredPaidOperatingLiabilities.reduce((sum, l: any) => sum + (Number(l.amount) || 0), 0);
  const periodVendorExpense = filteredVendorPayments.reduce((sum, vp: any) => sum + (Number(vp.amount) || 0), 0);
  const totalExp = periodClaimsExpense + periodBillsExpense + periodVendorExpense;
  const netProfit = totalIncome - totalExp;

  // Accounts Receivable (exclude unconverted quotations and already-paid sales)
  const confirmedSales = sales.filter((s: any) => !isUnconvertedQuotation(s));
  const pendingSales = confirmedSales.filter((s: any) => s.status !== 'Paid');
  const pendingSaleIds = new Set(pendingSales.map((s: any) => s.id));
  const totalSalesAmount = pendingSales.reduce((sum, s: any) => sum + (Number(s.final_amount) || 0), 0);
  const totalPaidAgainstPending = completedPayments
    .filter((p: any) => pendingSaleIds.has(p.sale_id))
    .reduce((sum, p: any) => sum + (Number(p.amount) || 0), 0);
  const pendingCustomerPayments = Math.max(0, totalSalesAmount - totalPaidAgainstPending);

  // Pending & Overdue Liabilities + Company Vendor Bills (Accounts Payable)
  const pendingLiabilitiesList = liabilities.filter((l: any) => l.status === 'Pending');
  const totalLiabilities = pendingLiabilitiesList.reduce((sum, l: any) => sum + (Number(l.amount) || 0), 0);
  const overdueLiabilities = pendingLiabilitiesList
    .filter((l: any) => l.due_date && isPast(new Date(l.due_date)))
    .reduce((sum, l: any) => sum + (Number(l.amount) || 0), 0);

  const paidByBillMap: Record<number, number> = {};
  vendorPayments.forEach((vp: any) => {
    if (vp.bill_id) {
      paidByBillMap[vp.bill_id] = (paidByBillMap[vp.bill_id] || 0) + (Number(vp.amount) || 0);
    }
  });
  const pendingVendorBills = vendorBills.filter((b: any) => b.status !== 'Paid' && b.status !== 'Cancelled');
  const pendingVendorBillsTotal = pendingVendorBills.reduce((sum, b: any) => {
    const due = Math.max(0, (Number(b.total_amount) || 0) - (paidByBillMap[b.id] || 0));
    return sum + due;
  }, 0);
  const overdueVendorBills = pendingVendorBills
    .filter((b: any) => b.due_date && isPast(new Date(b.due_date)))
    .reduce((sum, b: any) => {
      const due = Math.max(0, (Number(b.total_amount) || 0) - (paidByBillMap[b.id] || 0));
      return sum + due;
    }, 0);
  const totalPayables = totalLiabilities + pendingVendorBillsTotal;
  const overduePayables = overdueLiabilities + overdueVendorBills;

  // Monthly Burn Rate (All-time operating outflows divided by active calendar months)
  const allOutflowDates = [
    ...approvedExpenses.map(getExpenseEffectiveDate),
    ...paidOperatingLiabilities.map(getLiabilityEffectiveDate),
    ...vendorPayments.map(getVendorPaymentEffectiveDate)
  ].filter((d) => !isNaN(d.getTime()));

  const oldestOutflowDate =
    allOutflowDates.length > 0 ? new Date(Math.min(...allOutflowDates.map((d) => d.getTime()))) : now;
  const activeMonths = Math.max(1, differenceInCalendarMonths(now, oldestOutflowDate) + 1);
  const totalAllTimeOperatingExp = allTimeApprovedExpenses + allTimePaidOperatingLiabilities + allTimeVendorPayments;
  const monthlyBurnRate = totalAllTimeOperatingExp / activeMonths;
  const runwayMonths = monthlyBurnRate > 0 ? Math.max(0, cashAvailable / monthlyBurnRate) : 0;

  // Current Calendar Month Budget Utilization
  const monthStart = startOfMonth(now);
  const monthEnd = endOfMonth(now);
  const currentMonthClaims = approvedExpenses
    .filter((e: any) => isWithinInterval(getExpenseEffectiveDate(e), { start: monthStart, end: monthEnd }))
    .reduce((sum, e: any) => sum + (Number(e.totalAmount) || 0), 0);
  const currentMonthBills = paidOperatingLiabilities
    .filter((l: any) => isWithinInterval(getLiabilityEffectiveDate(l), { start: monthStart, end: monthEnd }))
    .reduce((sum, l: any) => sum + (Number(l.amount) || 0), 0);
  const currentMonthVendorPayouts = vendorPayments
    .filter((vp: any) => isWithinInterval(getVendorPaymentEffectiveDate(vp), { start: monthStart, end: monthEnd }))
    .reduce((sum, vp: any) => sum + (Number(vp.amount) || 0), 0);
  const currentMonthExpenses = currentMonthClaims + currentMonthBills + currentMonthVendorPayouts;
  const budgetUsedPercent = monthlyBudget > 0 ? (currentMonthExpenses / monthlyBudget) * 100 : 0;

  return {
    totalOpeningBalance,
    allTimeIncome,
    allTimeApprovedExpenses,
    allTimePaidOperatingLiabilities,
    allTimePaidLoanRepayments,
    allTimeVendorPayments,
    outstandingAdvances,
    writtenOffAdvances,
    pendingSettlements,
    totalCapitalRaised,
    totalLoansRaised,
    outstandingDebt,
    cashAvailable,
    filteredPayments,
    filteredApprovedExpenses,
    filteredPaidOperatingLiabilities,
    filteredVendorPayments,
    totalIncome,
    periodClaimsExpense,
    periodBillsExpense,
    periodVendorExpense,
    totalExp,
    netProfit,
    pendingSales,
    pendingCustomerPayments,
    totalLiabilities,
    overdueLiabilities,
    pendingVendorBillsCount: pendingVendorBills.length,
    pendingVendorBillsTotal,
    overdueVendorBills,
    totalPayables,
    overduePayables,
    monthlyBurnRate,
    runwayMonths,
    currentMonthExpenses,
    budgetUsedPercent
  };
}

/**
 * Computes per-company-account live balances (Opening + Inflows - Outflows)
 * attributing untagged historical records to the primary default account.
 */
export function computeAccountBalances({
  bankAccounts = [],
  payments = [],
  capital = [],
  vendorPayments = [],
  teamExpenses = [],
  liabilities = [],
  allAdvances = []
}: {
  bankAccounts: any[];
  payments: any[];
  capital: any[];
  vendorPayments?: any[];
  teamExpenses?: any[];
  liabilities?: any[];
  allAdvances?: any[];
}) {
  if (!bankAccounts || bankAccounts.length === 0) return [];

  const defaultAcc = bankAccounts.find((a: any) => a.isDefault) || bankAccounts[0];
  const accountMap = new Map<string, any>();

  bankAccounts.forEach((acc: any) => {
    const openingBalance = Number(acc.openingBalance) || 0;
    accountMap.set(acc.id, {
      ...acc,
      openingBalance,
      totalInflows: 0,
      totalOutflows: 0,
      vendorOutflows: 0,
      balance: openingBalance
    });
  });

  const resolveBucket = (rawId?: string | null) => {
    if (rawId && accountMap.has(rawId)) return accountMap.get(rawId);
    return accountMap.get(defaultAcc.id);
  };

  payments
    .filter((p: any) => p.status !== 'Failed')
    .forEach((p: any) => {
      const bucket = resolveBucket(p.bank_account_id || p.receipt_metadata?.bankAccountId);
      if (bucket) bucket.totalInflows += Number(p.amount) || 0;
    });

  capital.forEach((c: any) => {
    const bucket = resolveBucket(c.bank_account_id);
    if (bucket) bucket.totalInflows += Number(c.amount) || 0;
  });

  vendorPayments.forEach((vp: any) => {
    const amt = Number(vp.amount) || 0;
    const bucket = resolveBucket(vp.bank_account_id);
    if (bucket) {
      bucket.totalOutflows += amt;
      bucket.vendorOutflows += amt;
    }
  });

  teamExpenses
    .filter((e: any) => e.status === 'Approved')
    .forEach((e: any) => {
      const bucket = resolveBucket(null);
      if (bucket) bucket.totalOutflows += Number(e.totalAmount) || 0;
    });

  liabilities
    .filter((l: any) => l.status === 'Paid' && !isLiabilityAlreadyInExpenses(l))
    .forEach((l: any) => {
      const bucket = resolveBucket(l.bank_account_id);
      if (bucket) bucket.totalOutflows += Number(l.amount) || 0;
    });

  allAdvances
    .filter((a: any) => a.status !== 'Cancelled')
    .forEach((a: any) => {
      const bucket = resolveBucket(a.bank_account_id);
      if (bucket) {
        bucket.totalOutflows += (Number(a.remaining_amount) || 0) + (Number(a.written_off_amount) || 0);
      }
    });

  return Array.from(accountMap.values()).map((acc) => ({
    ...acc,
    balance: acc.openingBalance + acc.totalInflows - acc.totalOutflows
  }));
}
