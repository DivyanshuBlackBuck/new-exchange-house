package com.newexchangehouse.domain.usecase

import com.newexchangehouse.core.common.TimeProvider
import com.newexchangehouse.core.utils.DateRange
import com.newexchangehouse.core.utils.Money
import com.newexchangehouse.domain.accounting.AccountNet
import com.newexchangehouse.domain.accounting.EntryType
import com.newexchangehouse.domain.accounting.FinancialCalculator
import com.newexchangehouse.domain.accounting.ProfitAndLoss
import com.newexchangehouse.domain.model.ActivityTotals
import com.newexchangehouse.domain.model.DailyPoint
import com.newexchangehouse.domain.model.DashboardData
import com.newexchangehouse.domain.model.DashboardPeriod
import com.newexchangehouse.domain.repository.LedgerRepository
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import java.time.LocalDate
import java.time.YearMonth
import javax.inject.Inject

/**
 * Builds every dashboard figure from stored journal entries. Nothing here is hardcoded: an empty
 * ledger produces zeros, and each measure is derived from the ledger accounts that define it.
 *
 * @param restrictToUser when non-null (staff without financial permission) only entries created by
 * that user are included, and Firestore rules likewise only let them read their own entries.
 */
class ObserveDashboardUseCase @Inject constructor(
    private val ledger: LedgerRepository,
    private val time: TimeProvider,
) {
    operator fun invoke(businessId: String, period: DashboardPeriod, restrictToUser: String?): Flow<DashboardData> {
        val today = time.today()
        val todayRange = DateRange.day(today)
        val periodRange = rangeFor(period, today)
        val trendRange = trendRangeFor(period, today)

        val todayFlow = activityFlow(businessId, todayRange, restrictToUser)
        val periodFlow = activityFlow(businessId, periodRange, restrictToUser)
        val positionFlow = ledger.observeNets(businessId, range = null, upTo = today, createdBy = restrictToUser)
        val trendFlow = ledger.observeDailyNets(businessId, trendRange, restrictToUser)
        val extrasFlow = combine(
            ledger.observeRecent(businessId, limit = 10, createdBy = restrictToUser),
            ledger.observeHasEntryOfType(businessId, EntryType.OPENING_BALANCE),
        ) { recent, hasOpening -> recent to hasOpening }

        return combine(todayFlow, periodFlow, positionFlow, trendFlow, extrasFlow) { t, p, positionNets, daily, extras ->
            DashboardData(
                today = today,
                todayActivity = t.first,
                todayPnl = t.second,
                period = period,
                periodRange = periodRange,
                periodActivity = p.first,
                periodPnl = p.second,
                position = FinancialCalculator.position(positionNets),
                trend = buildTrend(period, trendRange, daily),
                recent = extras.first,
                hasOpeningBalance = extras.second,
            )
        }
    }

    private fun activityFlow(businessId: String, range: DateRange, user: String?): Flow<Pair<ActivityTotals, ProfitAndLoss>> =
        combine(
            ledger.observeNets(businessId, range, upTo = null, createdBy = user),
            ledger.observeAmountByType(businessId, range, user),
            ledger.observeMoneyReceived(businessId, range, user),
            ledger.observeEntryCount(businessId, range, user),
        ) { nets, byType, received, count ->
            val pnl = FinancialCalculator.profitAndLoss(nets)
            fun amt(t: EntryType) = byType[t] ?: Money.ZERO
            ActivityTotals(
                salesValue = amt(EntryType.SALE) - amt(EntryType.SALE_RETURN),
                purchasesValue = amt(EntryType.PURCHASE) + amt(EntryType.SECOND_HAND_PURCHASE) - amt(EntryType.PURCHASE_RETURN),
                expenses = pnl.operatingExpenses,
                cashReceived = received,
                transactionCount = count,
            ) to pnl
        }

    private fun buildTrend(period: DashboardPeriod, range: DateRange, daily: Map<LocalDate, List<AccountNet>>): List<DailyPoint> {
        fun point(date: LocalDate, nets: List<AccountNet>): DailyPoint {
            val pnl = FinancialCalculator.profitAndLoss(nets)
            return DailyPoint(date, pnl.revenue, pnl.operatingExpenses)
        }
        return if (period == DashboardPeriod.YEAR) {
            // One bar per month of the financial year.
            generateSequence(YearMonth.from(range.start)) { it.plusMonths(1) }
                .takeWhile { !it.atDay(1).isAfter(range.endInclusive) }
                .map { ym -> point(ym.atDay(1), daily.filterKeys { YearMonth.from(it) == ym }.values.flatten()) }
                .toList()
        } else {
            generateSequence(range.start) { it.plusDays(1) }
                .takeWhile { !it.isAfter(range.endInclusive) }
                .map { d -> point(d, daily[d].orEmpty()) }
                .toList()
        }
    }

    companion object {
        fun rangeFor(period: DashboardPeriod, today: LocalDate): DateRange = when (period) {
            DashboardPeriod.TODAY -> DateRange.day(today)
            DashboardPeriod.WEEK -> DateRange.week(today)
            DashboardPeriod.MONTH -> DateRange.month(today)
            DashboardPeriod.YEAR -> DateRange.financialYear(today)
        }

        fun trendRangeFor(period: DashboardPeriod, today: LocalDate): DateRange = when (period) {
            DashboardPeriod.TODAY, DashboardPeriod.WEEK -> DateRange.lastNDays(today, 7)
            DashboardPeriod.MONTH -> DateRange.month(today)
            DashboardPeriod.YEAR -> DateRange.financialYear(today)
        }
    }
}
