package com.newexchangehouse.core.common

import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton

/** Injectable clock so date-sensitive logic (dashboards, reports) is testable. */
interface TimeProvider {
    fun now(): Instant
    fun zone(): ZoneId
    fun today(): LocalDate = LocalDate.ofInstant(now(), zone())
}

@Singleton
class SystemTimeProvider @Inject constructor() : TimeProvider {
    private val clock: Clock = Clock.systemDefaultZone()
    override fun now(): Instant = clock.instant()
    override fun zone(): ZoneId = ZoneId.systemDefault()
}
