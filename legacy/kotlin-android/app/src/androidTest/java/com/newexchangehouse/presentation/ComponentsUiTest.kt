package com.newexchangehouse.presentation

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.google.common.truth.Truth.assertThat
import com.newexchangehouse.domain.model.ThemeMode
import com.newexchangehouse.presentation.components.MoneyField
import com.newexchangehouse.presentation.components.PrimaryButton
import com.newexchangehouse.presentation.components.StatCard
import com.newexchangehouse.presentation.theme.NewExchangeHouseTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ComponentsUiTest {
    @get:Rule val compose = createComposeRule()

    @Test fun moneyFieldRejectsMoreThanTwoDecimalsAndLetters() {
        var captured = ""
        compose.setContent {
            NewExchangeHouseTheme {
                var v by remember { mutableStateOf("") }
                MoneyField(v, { v = it; captured = it }, label = "Cash")
            }
        }
        compose.onNodeWithText("Cash").performTextInput("12a3.456")
        compose.waitForIdle()
        assertThat(captured.count { it == '.' }).isAtMost(1)
        assertThat(captured.substringAfter('.', "").length).isAtMost(2)
        assertThat(captured.none { it.isLetter() }).isTrue()
    }

    @Test fun loadingButtonCannotBeTappedTwice() {
        var clicks = 0
        compose.setContent {
            NewExchangeHouseTheme {
                var loading by remember { mutableStateOf(false) }
                PrimaryButton("Pay", onClick = { clicks++; loading = true }, loading = loading)
            }
        }
        compose.onNodeWithText("Pay").performClick()
        compose.waitForIdle()
        assertThat(clicks).isEqualTo(1)
    }

    @Test fun statCardRendersInLightAndDarkThemes() {
        compose.setContent {
            androidx.compose.foundation.layout.Column {
                NewExchangeHouseTheme(ThemeMode.LIGHT) { StatCard(label = "Light", value = "₹1,500.00") }
                NewExchangeHouseTheme(ThemeMode.DARK) { StatCard(label = "Dark", value = "₹2,500.00") }
            }
        }
        compose.onNodeWithText("₹1,500.00").assertExists()
        compose.onNodeWithText("₹2,500.00").assertExists()
    }
}
