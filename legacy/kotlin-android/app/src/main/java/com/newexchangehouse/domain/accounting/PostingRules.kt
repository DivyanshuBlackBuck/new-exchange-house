package com.newexchangehouse.domain.accounting

import com.newexchangehouse.core.utils.Money
import com.newexchangehouse.core.utils.sumOfMoney
import java.time.LocalDate

/** Common header data for every entry. [id] doubles as the idempotency key (see IdGenerator). */
data class EntryMeta(
    val id: String,
    val businessId: String,
    val branchId: String,
    val date: LocalDate,
    val createdBy: String,
    val createdAtMillis: Long,
    val sourceId: String? = null,
    val narration: String = "",
)

data class Payment(val method: PaymentMethod, val amount: Money)

/** One line of a sales invoice, already net of any line discount. */
sealed interface SaleItem {
    val amount: Money

    /** Shop-owned goods (new stock or directly purchased second-hand). [cost] = inventory cost basis. */
    data class Owned(override val amount: Money, val cost: Money) : SaleItem

    /** Consignment goods: [ownerAmount] is owed to the owner; only the rest is the shop's earning. */
    data class Consignment(override val amount: Money, val ownerId: String, val ownerAmount: Money) : SaleItem
}

class PostingException(message: String) : IllegalArgumentException(message)

/**
 * The ONLY place where business events are translated into ledger lines. Each function returns a
 * validated, balanced [JournalEntry]. Unit-tested in PostingRulesTest (the five brief scenarios
 * and more).
 */
object PostingRules {

    fun openingBalances(meta: EntryMeta, balances: Map<PaymentMethod, Money>): JournalEntry {
        val positive = balances.filterValues { it.isPositive }
        if (balances.values.any { it.isNegative }) throw PostingException("Opening balances cannot be negative")
        if (positive.isEmpty()) throw PostingException("Enter at least one opening balance")
        val total = positive.values.sumOfMoney { it }
        val lines = positive.map { (m, amt) -> JournalLine(m.account, debit = amt) } +
            JournalLine(LedgerAccount.OPENING_BALANCE_EQUITY, credit = total)
        return build(meta, EntryType.OPENING_BALANCE, total, lines)
    }

    /**
     * Supplier purchase of new stock. Transport/loading/other costs are capitalised into inventory
     * (they are part of the cost basis, so they flow to COGS when the goods are sold).
     * Claimable GST goes to GST_INPUT; non-claimable tax should be passed inside [extraCosts].
     */
    fun purchase(
        meta: EntryMeta,
        supplierId: String,
        goodsCost: Money,
        extraCosts: Money = Money.ZERO,
        claimableTax: Money = Money.ZERO,
        payments: List<Payment> = emptyList(),
    ): JournalEntry {
        requireNonNegative(goodsCost.paise, extraCosts.paise, claimableTax.paise)
        val inventoryCost = goodsCost + extraCosts
        val total = inventoryCost + claimableTax
        if (!total.isPositive) throw PostingException("Purchase total must be positive")
        val lines = mutableListOf(JournalLine(LedgerAccount.INVENTORY, debit = inventoryCost))
        if (claimableTax.isPositive) lines += JournalLine(LedgerAccount.GST_INPUT, debit = claimableTax)
        lines += settle(total, payments, LedgerAccount.PAYABLES, supplierId)
        return build(meta, EntryType.PURCHASE, total, lines)
    }

    /**
     * Direct purchase of a used item from an individual.
     * Total Cost = purchase price + repair + transport + loading + other (all capitalised).
     */
    fun secondHandPurchase(
        meta: EntryMeta,
        sellerId: String,
        purchasePrice: Money,
        repairCost: Money = Money.ZERO,
        transportCost: Money = Money.ZERO,
        loadingCost: Money = Money.ZERO,
        otherCost: Money = Money.ZERO,
        payments: List<Payment> = emptyList(),
    ): JournalEntry {
        requireNonNegative(purchasePrice.paise, repairCost.paise, transportCost.paise, loadingCost.paise, otherCost.paise)
        val total = purchasePrice + repairCost + transportCost + loadingCost + otherCost
        if (!total.isPositive) throw PostingException("Total cost must be positive")
        val lines = mutableListOf(JournalLine(LedgerAccount.INVENTORY, debit = total))
        lines += settle(total, payments, LedgerAccount.PAYABLES, sellerId)
        return build(meta, EntryType.SECOND_HAND_PURCHASE, total, lines)
    }

    /** Payment to a supplier / second-hand seller against what we owe them. */
    fun supplierPayment(meta: EntryMeta, supplierId: String, payments: List<Payment>): JournalEntry {
        val total = paymentsTotal(payments)
        val lines = listOf(JournalLine(LedgerAccount.PAYABLES, debit = total, partyId = supplierId)) +
            payments.filter { it.amount.isPositive }.map { JournalLine(it.method.account, credit = it.amount) }
        return build(meta, EntryType.SUPPLIER_PAYMENT, total, lines)
    }

    /**
     * Sale (POS / invoice). Supports mixed carts of owned and consignment goods, GST, delivery
     * charge and split / partial / credit payment.
     *
     * Credits: owned goods → SALES_REVENUE; consignment goods → OWNER_PAYABLE (owner's share) +
     * CONSIGNMENT_COMMISSION (shop margin); GST → GST_OUTPUT (liability, not revenue).
     * Debits: each payment → its money account; any unpaid remainder → RECEIVABLES for the customer.
     * Plus COGS for owned goods (Dr COGS / Cr INVENTORY at cost). Consignment goods have no COGS:
     * they were never the shop's inventory.
     */
    fun sale(
        meta: EntryMeta,
        customerId: String?,
        items: List<SaleItem>,
        tax: Money = Money.ZERO,
        deliveryCharge: Money = Money.ZERO,
        payments: List<Payment> = emptyList(),
    ): JournalEntry {
        if (items.isEmpty()) throw PostingException("A sale needs at least one item")
        requireNonNegative(tax.paise, deliveryCharge.paise)
        items.forEach {
            requireNonNegative(it.amount.paise)
            if (it is SaleItem.Owned) requireNonNegative(it.cost.paise)
            if (it is SaleItem.Consignment) requireNonNegative(it.ownerAmount.paise)
        }
        val total = items.sumOfMoney { it.amount } + tax + deliveryCharge
        if (!total.isPositive) throw PostingException("Sale total must be positive")

        val lines = mutableListOf<JournalLine>()
        // Money in (or receivable).
        val paid = paymentsTotal(payments, allowEmpty = true)
        if (paid > total) throw PostingException("Payment exceeds invoice total")
        payments.filter { it.amount.isPositive }.forEach { lines += JournalLine(it.method.account, debit = it.amount) }
        val due = total - paid
        if (due.isPositive) {
            if (customerId.isNullOrBlank()) throw PostingException("Credit sale requires a named customer")
            lines += JournalLine(LedgerAccount.RECEIVABLES, debit = due, partyId = customerId)
        }

        // Income and liabilities.
        val ownedRevenue = items.filterIsInstance<SaleItem.Owned>().sumOfMoney { it.amount }
        if (ownedRevenue.isPositive) lines += JournalLine(LedgerAccount.SALES_REVENUE, credit = ownedRevenue)
        items.filterIsInstance<SaleItem.Consignment>().forEach { c ->
            if (c.ownerAmount.isPositive) {
                lines += JournalLine(LedgerAccount.OWNER_PAYABLE, credit = c.ownerAmount, partyId = c.ownerId)
            }
            val margin = c.amount - c.ownerAmount
            when {
                margin.isPositive -> lines += JournalLine(LedgerAccount.CONSIGNMENT_COMMISSION, credit = margin, partyId = c.ownerId)
                // Sold below the agreed owner amount: the shop still owes the owner in full and
                // absorbs the shortfall as negative commission.
                margin.isNegative -> lines += JournalLine(LedgerAccount.CONSIGNMENT_COMMISSION, debit = -margin, partyId = c.ownerId)
                else -> Unit
            }
        }
        if (tax.isPositive) lines += JournalLine(LedgerAccount.GST_OUTPUT, credit = tax)
        if (deliveryCharge.isPositive) lines += JournalLine(LedgerAccount.DELIVERY_INCOME, credit = deliveryCharge)

        // Cost of goods sold for shop-owned goods only.
        val cogs = items.filterIsInstance<SaleItem.Owned>().sumOfMoney { it.cost }
        if (cogs.isPositive) {
            lines += JournalLine(LedgerAccount.COST_OF_GOODS_SOLD, debit = cogs)
            lines += JournalLine(LedgerAccount.INVENTORY, credit = cogs)
        }
        return build(meta, EntryType.SALE, total, lines)
    }

    /** Customer pays (part of) an outstanding balance. */
    fun customerReceipt(meta: EntryMeta, customerId: String, payments: List<Payment>): JournalEntry {
        val total = paymentsTotal(payments)
        val lines = payments.filter { it.amount.isPositive }.map { JournalLine(it.method.account, debit = it.amount) } +
            JournalLine(LedgerAccount.RECEIVABLES, credit = total, partyId = customerId)
        return build(meta, EntryType.CUSTOMER_RECEIPT, total, lines)
    }

    /**
     * Payout to a consignment owner. This SETTLES a liability (Dr OWNER_PAYABLE); it is not an
     * expense, so it never reduces profit a second time.
     */
    fun consignmentPayout(meta: EntryMeta, ownerId: String, payments: List<Payment>): JournalEntry {
        val total = paymentsTotal(payments)
        val lines = listOf(JournalLine(LedgerAccount.OWNER_PAYABLE, debit = total, partyId = ownerId)) +
            payments.filter { it.amount.isPositive }.map { JournalLine(it.method.account, credit = it.amount) }
        return build(meta, EntryType.CONSIGNMENT_PAYOUT, total, lines)
    }

    fun expense(meta: EntryMeta, categoryCode: String, amount: Money, method: PaymentMethod): JournalEntry {
        if (!amount.isPositive) throw PostingException("Expense must be positive")
        val lines = listOf(
            JournalLine(LedgerAccount.OPERATING_EXPENSES, debit = amount, tag = categoryCode),
            JournalLine(method.account, credit = amount),
        )
        return build(meta, EntryType.EXPENSE, amount, lines)
    }

    /** Moving money between Cash / Bank / UPI. Touches no income or expense account. */
    fun transfer(meta: EntryMeta, from: PaymentMethod, to: PaymentMethod, amount: Money): JournalEntry {
        if (from == to) throw PostingException("Choose two different accounts")
        if (!amount.isPositive) throw PostingException("Transfer must be positive")
        val lines = listOf(JournalLine(to.account, debit = amount), JournalLine(from.account, credit = amount))
        return build(meta, EntryType.TRANSFER, amount, lines)
    }

    /**
     * Exact mirror of [original]: every debit becomes a credit and vice versa, so the pair nets to
     * zero on every account and sub-ledger. Used for cancellations and audited corrections.
     */
    fun reversal(meta: EntryMeta, original: JournalEntry): JournalEntry {
        if (original.type == EntryType.REVERSAL) throw PostingException("A reversal cannot itself be reversed; post a new entry")
        val lines = original.lines.map { it.copy(debit = it.credit, credit = it.debit) }
        return build(
            meta.copy(sourceId = meta.sourceId ?: original.sourceId),
            EntryType.REVERSAL, original.amount, lines, reversesEntryId = original.id,
        )
    }

    // --- helpers -------------------------------------------------------------------------------

    /** Credits each payment to its money account and books any unpaid remainder to [partyAccount]. */
    private fun settle(
        total: Money,
        payments: List<Payment>,
        partyAccount: LedgerAccount,
        partyId: String,
    ): List<JournalLine> {
        val paid = paymentsTotal(payments, allowEmpty = true)
        if (paid > total) throw PostingException("Payment exceeds total")
        val lines = payments.filter { it.amount.isPositive }.map { JournalLine(it.method.account, credit = it.amount) }
        val due = total - paid
        return if (due.isPositive) lines + JournalLine(partyAccount, credit = due, partyId = partyId) else lines
    }

    private fun paymentsTotal(payments: List<Payment>, allowEmpty: Boolean = false): Money {
        if (payments.any { it.amount.isNegative }) throw PostingException("Payment cannot be negative")
        val total = payments.sumOfMoney { it.amount }
        if (!allowEmpty && !total.isPositive) throw PostingException("Payment must be positive")
        return total
    }

    private fun requireNonNegative(vararg amounts: Long) {
        if (amounts.any { it < 0 }) throw PostingException("Amounts cannot be negative")
    }

    private fun build(
        meta: EntryMeta,
        type: EntryType,
        amount: Money,
        lines: List<JournalLine>,
        reversesEntryId: String? = null,
    ): JournalEntry = JournalEntry(
        id = meta.id,
        businessId = meta.businessId,
        branchId = meta.branchId,
        type = type,
        date = meta.date,
        amount = amount,
        lines = lines,
        sourceId = meta.sourceId,
        narration = meta.narration,
        reversesEntryId = reversesEntryId,
        createdBy = meta.createdBy,
        createdAtMillis = meta.createdAtMillis,
    ).also(JournalValidator::validate)
}
