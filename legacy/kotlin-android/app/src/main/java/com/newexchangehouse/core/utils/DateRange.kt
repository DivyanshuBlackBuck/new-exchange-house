package com.newexchangehouse.core.utils

import java.time.DayOfWeek
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters

/** Inclusive date range expressed as epoch-day bounds for fast Room queries. */
data class DateRange(val start: LocalDate, val endInclusive: LocalDate) {
    init { require(!endInclusive.isBefore(start)) { "end before start" } }
    val startEpochDay: Long get() = start.toEpochDay()
    val endEpochDay: Long get() = endInclusive.toEpochDay()

    companion object {
        fun day(date: LocalDate) = DateRange(date, date)
        fun week(date: LocalDate) = DateRange(
            date.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)),
            date.with(TemporalAdjusters.nextOrSame(DayOfWeek.SUNDAY)),
        )
        fun month(date: LocalDate) = DateRange(date.withDayOfMonth(1), date.with(TemporalAdjusters.lastDayOfMonth()))
        /** Indian financial year: 1 April – 31 March. */
        fun financialYear(date: LocalDate): DateRange {
            val startYear = if (date.monthValue >= 4) date.year else date.year - 1
            return DateRange(LocalDate.of(startYear, 4, 1), LocalDate.of(startYear + 1, 3, 31))
        }
        fun lastNDays(today: LocalDate, n: Int) = DateRange(today.minusDays((n - 1).toLong()), today)
    }
}

fun LocalDate.startMillis(zone: ZoneId): Long = atStartOfDay(zone).toInstant().toEpochMilli()
