package com.newexchangehouse.data.sync

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/** Device-level sync bookkeeping (last successful sync time, last error). */
@Singleton
class SyncStatusStore @Inject constructor(private val dataStore: DataStore<Preferences>) {
    private val lastSuccess = longPreferencesKey("sync_last_success")
    private val lastError = stringPreferencesKey("sync_last_error")

    val lastSuccessMillis: Flow<Long?> = dataStore.data.map { it[lastSuccess] }
    val lastErrorText: Flow<String?> = dataStore.data.map { it[lastError] }

    suspend fun recordSuccess(millis: Long) = dataStore.edit {
        it[lastSuccess] = millis
        it.remove(lastError)
    }

    suspend fun recordError(reason: String) = dataStore.edit { it[lastError] = reason }

    suspend fun clear() = dataStore.edit {
        it.remove(lastSuccess)
        it.remove(lastError)
    }
}
