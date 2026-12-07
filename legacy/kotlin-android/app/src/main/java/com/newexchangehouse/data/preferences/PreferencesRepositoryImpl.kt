package com.newexchangehouse.data.preferences

import android.util.Log
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.SetOptions
import com.newexchangehouse.core.constants.FirestorePaths
import com.newexchangehouse.domain.model.AppLanguage
import com.newexchangehouse.domain.model.ThemeMode
import com.newexchangehouse.domain.model.UserPreferences
import com.newexchangehouse.domain.repository.PreferencesRepository
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Per-user preferences. Keys are namespaced by uid, so two staff sharing one phone each keep
 * their own theme/language. A copy is kept in Firestore at users/{uid}/private/preferences
 * (readable/writable only by that user) so the choice follows the user to a new device.
 */
@Singleton
class PreferencesRepositoryImpl @Inject constructor(
    private val dataStore: DataStore<Preferences>,
    private val firestore: FirebaseFirestore,
) : PreferencesRepository {

    private fun themeKey(uid: String) = stringPreferencesKey("theme_$uid")
    private fun langKey(uid: String) = stringPreferencesKey("lang_$uid")
    private fun updatedKey(uid: String) = longPreferencesKey("prefs_updated_$uid")

    private fun cloudDoc(uid: String) = firestore.collection(FirestorePaths.USERS).document(uid)
        .collection(FirestorePaths.USER_PRIVATE).document(FirestorePaths.USER_PREFERENCES_DOC)

    override fun observe(uid: String): Flow<UserPreferences> = dataStore.data.map { p ->
        UserPreferences(
            theme = ThemeMode.fromCode(p[themeKey(uid)]),
            language = AppLanguage.fromTag(p[langKey(uid)]),
        )
    }.distinctUntilChanged()

    override suspend fun setTheme(uid: String, theme: ThemeMode) {
        dataStore.edit { it[themeKey(uid)] = theme.code; it[updatedKey(uid)] = System.currentTimeMillis() }
        pushToCloud(uid, mapOf("theme" to theme.code))
    }

    override suspend fun setLanguage(uid: String, language: AppLanguage) {
        dataStore.edit { it[langKey(uid)] = language.tag; it[updatedKey(uid)] = System.currentTimeMillis() }
        pushToCloud(uid, mapOf("language" to language.tag))
    }

    override suspend fun restoreFromCloud(uid: String) {
        val doc = withTimeoutOrNull(4_000) { runCatching { cloudDoc(uid).get().await() }.getOrNull() } ?: return
        if (!doc.exists()) return
        dataStore.edit { p ->
            doc.getString("theme")?.let { p[themeKey(uid)] = ThemeMode.fromCode(it).code }
            doc.getString("language")?.let { p[langKey(uid)] = AppLanguage.fromTag(it).tag }
        }
    }

    /** Fire-and-forget: Firestore queues the write offline. Local value is the source of truth. */
    private fun pushToCloud(uid: String, values: Map<String, Any>) {
        cloudDoc(uid).set(values, SetOptions.merge())
            .addOnFailureListener { Log.w("Preferences", "Cloud preference save failed: ${it.javaClass.simpleName}") }
    }
}
