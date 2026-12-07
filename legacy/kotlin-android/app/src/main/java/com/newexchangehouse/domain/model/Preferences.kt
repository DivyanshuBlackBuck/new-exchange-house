package com.newexchangehouse.domain.model

enum class ThemeMode(val code: String) {
    SYSTEM("system"), LIGHT("light"), DARK("dark");
    companion object { fun fromCode(c: String?) = entries.firstOrNull { it.code == c } ?: SYSTEM }
}

/** UI language. Only UI/document labels are translated; user-entered business data never is. */
enum class AppLanguage(val tag: String) {
    ENGLISH("en"), HINDI("hi");
    companion object { fun fromTag(t: String?) = entries.firstOrNull { it.tag == t } ?: ENGLISH }
}

/** Preferences that belong to ONE signed-in user. They never affect other users or the business. */
data class UserPreferences(
    val theme: ThemeMode = ThemeMode.SYSTEM,
    val language: AppLanguage = AppLanguage.ENGLISH,
)
