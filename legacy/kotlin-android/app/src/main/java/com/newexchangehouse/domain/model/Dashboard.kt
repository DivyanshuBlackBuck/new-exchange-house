package com.newexchangehouse.domain.model

import com.newexchangehouse.core.utils.DateRange
import com.newexchangehouse.core.utils.Money
import com.newexchangehouse.domain.accounting.EntryType
import com.newexchangehouse.domain.accounting.FinancialPosition
import com.newexchangehouse.domain.accounting.ProfitAndLoss
import java.time.LocalDate

enum class DashboardPeriod { TODAY, WEEK, MONTH, YEAR }

/** Document-level totals for a period (gross amounts, as they appear on invoices/bills). */
data class ActivityTotals(
    /** Invoice value of sales, including consignment goods and tax, minus returns. */
    val salesValue: Money,
    val purchasesValue: Money,
    val expenses: Money,
    /** Money actually received into Cash/Bank/UPI from customers. */
    val cashReceived: Money,
    val transactionCount: Int,
)

data class DailyPoint(val date: LocalDate, val revenue: Money, val expenses: Money)

data class RecentEntry(
    val id: String,
    val type: EntryType,
    val date: LocalDate,
    val amount: Money,
    val narration: String,
    val isReversed: Boolean,
)

data class DashboardData(
    val today: LocalDate,
    val todayActivity: ActivityTotals,
    val todayPnl: ProfitAndLoss,
    val period: DashboardPeriod,
    val periodRange: DateRange,
    val periodActivity: ActivityTotals,
    val periodPnl: ProfitAndLoss,
    /** Balances as of today (all entries up to and including today). */
    val position: FinancialPosition,
    val trend: List<DailyPoint>,
    val recent: List<RecentEntry>,
    val hasOpeningBalance: Boolean,
)
