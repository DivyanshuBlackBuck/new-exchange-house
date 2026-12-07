package com.newexchangehouse.domain.accounting

import com.newexchangehouse.core.utils.Money

/** Net debit (debit − credit) of one account over some set of entries, optionally per party. */
data class AccountNet(val account: LedgerAccount, val net: Money, val partyId: String? = null)

/**
 * Profit & loss for a period. Each measure has a distinct meaning; the dashboard labels them
 * separately so "sales", "revenue", "cash received" and "profit" are never confused.
 */
data class ProfitAndLoss(
    /** Shop revenue: sales of owned goods + consignment commission (NOT the owner's share). */
    val revenue: Money,
    val salesRevenue: Money,
    val consignmentCommission: Money,
    val costOfGoodsSold: Money,
    val grossProfit: Money,
    val operatingExpenses: Money,
    val stockLoss: Money,
    val otherIncome: Money,
    val netProfit: Money,
)

/** Point-in-time balances (balance-sheet style), always positive in their normal direction. */
data class FinancialPosition(
    val cash: Money,
    val bank: Money,
    val upi: Money,
    val receivables: Money,
    val inventoryValue: Money,
    val payables: Money,
    val ownerPayable: Money,
    val gstPayable: Money,
    val customerAdvances: Money,
) {
    val totalMoney: Money get() = cash + bank + upi
}

object FinancialCalculator {

    fun profitAndLoss(nets: List<AccountNet>): ProfitAndLoss {
        val byAccount = totals(nets)
        fun income(a: LedgerAccount) = -(byAccount[a] ?: Money.ZERO)   // credit-normal
        fun expense(a: LedgerAccount) = byAccount[a] ?: Money.ZERO      // debit-normal

        val sales = income(LedgerAccount.SALES_REVENUE)
        val commission = income(LedgerAccount.CONSIGNMENT_COMMISSION)
        val revenue = sales + commission
        val cogs = expense(LedgerAccount.COST_OF_GOODS_SOLD)
        val gross = revenue - cogs
        val opex = expense(LedgerAccount.OPERATING_EXPENSES)
        val stockLoss = expense(LedgerAccount.STOCK_LOSS)
        val other = income(LedgerAccount.DELIVERY_INCOME) + income(LedgerAccount.OTHER_INCOME)
        return ProfitAndLoss(
            revenue = revenue,
            salesRevenue = sales,
            consignmentCommission = commission,
            costOfGoodsSold = cogs,
            grossProfit = gross,
            operatingExpenses = opex,
            stockLoss = stockLoss,
            otherIncome = other,
            netProfit = gross - opex - stockLoss + other,
        )
    }

    fun position(nets: List<AccountNet>): FinancialPosition {
        val t = totals(nets)
        fun asset(a: LedgerAccount) = t[a] ?: Money.ZERO
        fun liability(a: LedgerAccount) = -(t[a] ?: Money.ZERO)
        return FinancialPosition(
            cash = asset(LedgerAccount.CASH),
            bank = asset(LedgerAccount.BANK),
            upi = asset(LedgerAccount.UPI),
            receivables = asset(LedgerAccount.RECEIVABLES),
            inventoryValue = asset(LedgerAccount.INVENTORY),
            payables = liability(LedgerAccount.PAYABLES),
            ownerPayable = liability(LedgerAccount.OWNER_PAYABLE),
            gstPayable = liability(LedgerAccount.GST_OUTPUT) - asset(LedgerAccount.GST_INPUT),
            customerAdvances = liability(LedgerAccount.CUSTOMER_ADVANCES),
        )
    }

    /** Balance of one party's sub-ledger on a control account, in the account's normal direction. */
    fun partyBalance(nets: List<AccountNet>, account: LedgerAccount, partyId: String): Money {
        val net = nets.filter { it.account == account && it.partyId == partyId }
            .fold(Money.ZERO) { a, n -> a + n.net }
        return if (account.type.debitNormal) net else -net
    }

    /** Aggregates raw journal lines (used by tests and by in-memory calculations). */
    fun netsOf(entries: List<JournalEntry>, byParty: Boolean = false): List<AccountNet> =
        entries.flatMap { it.lines }
            .groupBy { it.account to (if (byParty) it.partyId else null) }
            .map { (key, lines) -> AccountNet(key.first, lines.fold(Money.ZERO) { a, l -> a + l.net }, key.second) }

    private fun totals(nets: List<AccountNet>): Map<LedgerAccount, Money> =
        nets.groupBy { it.account }.mapValues { (_, v) -> v.fold(Money.ZERO) { a, n -> a + n.net } }
}
