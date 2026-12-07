package com.newexchangehouse.core.utils

import java.math.BigDecimal
import java.math.RoundingMode

/**
 * Monetary amount stored as an exact number of paise (1 rupee = 100 paise).
 *
 * Rules (see DATABASE_SCHEMA.md → "Money"):
 *  - Money is NEVER represented as Float/Double anywhere in the app.
 *  - Persisted as a Long column/field named `*Paise`.
 *  - Arithmetic overflows throw instead of silently wrapping.
 */
@JvmInline
value class Money(val paise: Long) : Comparable<Money> {

    operator fun plus(other: Money) = Money(Math.addExact(paise, other.paise))
    operator fun minus(other: Money) = Money(Math.subtractExact(paise, other.paise))
    operator fun times(quantity: Int) = Money(Math.multiplyExact(paise, quantity.toLong()))
    operator fun times(quantity: Long) = Money(Math.multiplyExact(paise, quantity))
    operator fun unaryMinus() = Money(Math.negateExact(paise))
    override fun compareTo(other: Money): Int = paise.compareTo(other.paise)

    val isZero: Boolean get() = paise == 0L
    val isNegative: Boolean get() = paise < 0L
    val isPositive: Boolean get() = paise > 0L
    fun abs(): Money = if (paise < 0) -this else this

    /** Exact decimal rupee value, for display/export only. */
    fun toRupees(): BigDecimal = BigDecimal.valueOf(paise, 2)

    override fun toString(): String = MoneyFormatter.format(this)

    companion object {
        val ZERO = Money(0)

        fun ofRupees(rupees: Long): Money = Money(Math.multiplyExact(rupees, 100L))

        /**
         * Parses user input such as "1500", "1,500.5", "₹ 1,23,456.75".
         * Returns null for invalid input, negative values, or more than 2 decimal places.
         */
        fun parse(input: String): Money? {
            val cleaned = input.trim().replace("₹", "").replace(",", "").replace(" ", "")
            if (cleaned.isEmpty()) return null
            if (!cleaned.matches(Regex("""\d{1,13}(\.\d{0,2})?"""))) return null
            return try {
                val bd = BigDecimal(cleaned).setScale(2, RoundingMode.UNNECESSARY)
                Money(bd.movePointRight(2).longValueExact())
            } catch (_: ArithmeticException) {
                null
            } catch (_: NumberFormatException) {
                null
            }
        }
    }
}

fun Iterable<Money>.sum(): Money = fold(Money.ZERO) { acc, m -> acc + m }
inline fun <T> Iterable<T>.sumOfMoney(selector: (T) -> Money): Money =
    fold(Money.ZERO) { acc, item -> acc + selector(item) }

/** Indian-style currency formatting: ₹1,23,45,678.50 (lakh/crore grouping). */
object MoneyFormatter {
    fun format(money: Money, withSymbol: Boolean = true, showPaise: Boolean = true): String {
        val negative = money.paise < 0
        val absPaise = if (negative) {
            // Long.MIN_VALUE cannot be negated; it is far beyond any real amount, clamp safely.
            if (money.paise == Long.MIN_VALUE) Long.MAX_VALUE else -money.paise
        } else money.paise
        val rupees = absPaise / 100
        val paise = absPaise % 100
        val grouped = groupIndian(rupees.toString())
        val body = if (showPaise) "$grouped.${paise.toString().padStart(2, '0')}" else grouped
        val symbol = if (withSymbol) "₹" else ""
        return (if (negative) "-" else "") + symbol + body
    }

    /** Compact format for small dashboard tiles: ₹1.25L, ₹3.4Cr. Display only. */
    fun formatCompact(money: Money): String {
        val abs = money.abs().paise
        val sign = if (money.isNegative) "-" else ""
        val rupees = BigDecimal.valueOf(abs, 2)
        return when {
            abs >= 1_00_00_000_00L -> sign + "₹" + rupees.divide(BigDecimal(1_00_00_000), 2, RoundingMode.HALF_UP).stripTrailingZeros().toPlainString() + "Cr"
            abs >= 1_00_000_00L -> sign + "₹" + rupees.divide(BigDecimal(1_00_000), 2, RoundingMode.HALF_UP).stripTrailingZeros().toPlainString() + "L"
            else -> format(money, showPaise = abs % 100 != 0L)
        }
    }

    internal fun groupIndian(digits: String): String {
        if (digits.length <= 3) return digits
        val last3 = digits.takeLast(3)
        val rest = digits.dropLast(3)
        val sb = StringBuilder()
        rest.reversed().chunked(2).forEachIndexed { i, chunk ->
            if (i > 0) sb.append(',')
            sb.append(chunk)
        }
        return sb.reverse().toString() + "," + last3
    }
}
