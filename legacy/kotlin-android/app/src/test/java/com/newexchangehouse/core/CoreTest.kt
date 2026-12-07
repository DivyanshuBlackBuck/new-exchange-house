package com.newexchangehouse.core

import com.google.common.truth.Truth.assertThat
import com.newexchangehouse.core.common.ValidationReason
import com.newexchangehouse.core.security.Permission
import com.newexchangehouse.core.security.Role
import com.newexchangehouse.core.security.RolePermissions.can
import com.newexchangehouse.core.utils.DateRange
import com.newexchangehouse.core.utils.IdGenerator
import com.newexchangehouse.core.utils.Money
import com.newexchangehouse.core.utils.MoneyFormatter
import com.newexchangehouse.core.validation.Validators
import org.junit.Assert.assertThrows
import org.junit.Test
import java.time.LocalDate

class MoneyTest {
    @Test fun `parses rupee input exactly`() {
        assertThat(Money.parse("1500")).isEqualTo(Money(150_000))
        assertThat(Money.parse("1,500.5")).isEqualTo(Money(150_050))
        assertThat(Money.parse("₹ 1,23,456.75")).isEqualTo(Money(12_345_675))
        assertThat(Money.parse("0.01")).isEqualTo(Money(1))
        assertThat(Money.parse("0.1")!!.paise + Money.parse("0.2")!!.paise).isEqualTo(30L) // no 0.30000000000000004
    }

    @Test fun `rejects invalid input`() {
        listOf("", "abc", "-5", "1.234", "1.2.3", "12345678901234").forEach { assertThat(Money.parse(it)).isNull() }
    }

    @Test fun `formats with indian grouping`() {
        assertThat(MoneyFormatter.format(Money(0))).isEqualTo("₹0.00")
        assertThat(MoneyFormatter.format(Money(99_900))).isEqualTo("₹999.00")
        assertThat(MoneyFormatter.format(Money(1_00_000_00))).isEqualTo("₹1,00,000.00")
        assertThat(MoneyFormatter.format(Money(12_34_56_789_05))).isEqualTo("₹12,34,56,789.05")
        assertThat(MoneyFormatter.format(Money(-50_000))).isEqualTo("-₹500.00")
        assertThat(MoneyFormatter.formatCompact(Money.ofRupees(1_25_000))).isEqualTo("₹1.25L")
        assertThat(MoneyFormatter.formatCompact(Money.ofRupees(3_40_00_000))).isEqualTo("₹3.4Cr")
    }

    @Test fun `arithmetic overflow throws instead of wrapping`() {
        assertThrows(ArithmeticException::class.java) { Money(Long.MAX_VALUE) + Money(1) }
        assertThrows(ArithmeticException::class.java) { Money(Long.MAX_VALUE) * 2 }
    }
}

class ValidatorsTest {
    @Test fun email() {
        assertThat(Validators.email("owner@shop.in")).isNull()
        assertThat(Validators.email("")).isEqualTo(ValidationReason.REQUIRED)
        assertThat(Validators.email("owner@")).isEqualTo(ValidationReason.INVALID_FORMAT)
    }

    @Test fun password() {
        assertThat(Validators.password("abc12345")).isNull()
        assertThat(Validators.password("abc1")).isEqualTo(ValidationReason.TOO_SHORT)
        assertThat(Validators.password("abcdefgh")).isEqualTo(ValidationReason.INVALID_FORMAT)
    }

    @Test fun phoneAndGstin() {
        assertThat(Validators.phone("")).isNull()
        assertThat(Validators.phone("9876543210")).isNull()
        assertThat(Validators.phone("+91 9876543210")).isNull()
        assertThat(Validators.phone("12345")).isEqualTo(ValidationReason.INVALID_FORMAT)
        assertThat(Validators.gstin("27AAPFU0939F1ZV")).isNull()
        assertThat(Validators.gstin("27AAPFU0939F1Z")).isEqualTo(ValidationReason.INVALID_FORMAT)
    }

    @Test fun inviteCodesRoundTrip() {
        repeat(200) { assertThat(Validators.inviteCode(IdGenerator.newInviteCode())).isNull() }
        assertThat(Validators.inviteCode("ABC")).isEqualTo(ValidationReason.INVALID_FORMAT)
        assertThat(Validators.inviteCode("ABCDEFGHI0")).isEqualTo(ValidationReason.INVALID_FORMAT) // 0 not in alphabet
    }
}

class DateRangeTest {
    @Test fun ranges() {
        val d = LocalDate.of(2026, 12, 6) // Sunday
        assertThat(DateRange.week(d)).isEqualTo(DateRange(LocalDate.of(2026, 11, 30), LocalDate.of(2026, 12, 6)))
        assertThat(DateRange.month(d)).isEqualTo(DateRange(LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 31)))
        assertThat(DateRange.financialYear(d)).isEqualTo(DateRange(LocalDate.of(2026, 4, 1), LocalDate.of(2027, 3, 31)))
        assertThat(DateRange.financialYear(LocalDate.of(2027, 2, 1)).start).isEqualTo(LocalDate.of(2026, 4, 1))
        assertThat(DateRange.lastNDays(d, 7).start).isEqualTo(LocalDate.of(2026, 11, 30))
    }
}

class RolePermissionsTest {
    @Test fun permissions() {
        assertThat(Role.OWNER.can(Permission.MANAGE_BUSINESS_SETTINGS)).isTrue()
        assertThat(Role.MANAGER.can(Permission.MANAGE_BUSINESS_SETTINGS)).isFalse()
        assertThat(Role.SALES_STAFF.can(Permission.MANAGE_SALES)).isTrue()
        assertThat(Role.SALES_STAFF.can(Permission.VIEW_FINANCIAL_SUMMARY)).isFalse()
        assertThat(Role.SALES_STAFF.can(Permission.MANAGE_BUSINESS_SETTINGS)).isFalse()
        assertThat(Role.INVENTORY_STAFF.can(Permission.MANAGE_INVENTORY)).isTrue()
        assertThat(Role.INVENTORY_STAFF.can(Permission.VIEW_REPORTS)).isFalse()
        assertThat(Role.ACCOUNTANT.can(Permission.MANAGE_ACCOUNTING)).isTrue()
        assertThat(Role.ACCOUNTANT.can(Permission.MANAGE_MEMBERS)).isFalse()
        assertThat(Role.invitable).doesNotContain(Role.OWNER)
    }
}
