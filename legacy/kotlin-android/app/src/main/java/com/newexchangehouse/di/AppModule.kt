package com.newexchangehouse.di

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.preferencesDataStore
import androidx.room.Room
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.PersistentCacheSettings
import com.google.firebase.firestore.firestoreSettings
import com.newexchangehouse.core.common.ApplicationScope
import com.newexchangehouse.core.common.DefaultDispatcher
import com.newexchangehouse.core.common.IoDispatcher
import com.newexchangehouse.core.common.SystemTimeProvider
import com.newexchangehouse.core.common.TimeProvider
import com.newexchangehouse.data.local.AppDatabase
import com.newexchangehouse.data.local.dao.LedgerDao
import com.newexchangehouse.data.local.dao.SyncDao
import com.newexchangehouse.data.preferences.PreferencesRepositoryImpl
import com.newexchangehouse.data.repository.AuthRepositoryImpl
import com.newexchangehouse.data.repository.BusinessRepositoryImpl
import com.newexchangehouse.data.repository.LedgerRepositoryImpl
import com.newexchangehouse.data.repository.SyncRepositoryImpl
import com.newexchangehouse.data.sync.FirestoreSyncDataSource
import com.newexchangehouse.data.sync.RemoteSyncDataSource
import com.newexchangehouse.data.sync.SyncRequester
import com.newexchangehouse.data.sync.SyncScheduler
import com.newexchangehouse.domain.repository.AuthRepository
import com.newexchangehouse.domain.repository.BusinessRepository
import com.newexchangehouse.domain.repository.LedgerRepository
import com.newexchangehouse.domain.repository.PreferencesRepository
import com.newexchangehouse.domain.repository.SyncRepository
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.serialization.json.Json
import javax.inject.Singleton

private val Context.appDataStore: DataStore<Preferences> by preferencesDataStore(name = "neh_prefs")

@Module
@InstallIn(SingletonComponent::class)
object AppModule {

    @Provides @Singleton
    fun provideDataStore(@ApplicationContext context: Context): DataStore<Preferences> = context.appDataStore

    @Provides @Singleton
    fun provideJson(): Json = Json {
        ignoreUnknownKeys = true   // newer app versions may add fields
        encodeDefaults = true
        explicitNulls = false
    }

    @Provides @IoDispatcher
    fun provideIoDispatcher(): CoroutineDispatcher = Dispatchers.IO

    @Provides @DefaultDispatcher
    fun provideDefaultDispatcher(): CoroutineDispatcher = Dispatchers.Default

    @Provides @Singleton @ApplicationScope
    fun provideAppScope(): CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
}

@Module
@InstallIn(SingletonComponent::class)
object DatabaseModule {
    @Provides @Singleton
    fun provideDatabase(@ApplicationContext context: Context): AppDatabase =
        Room.databaseBuilder(context, AppDatabase::class.java, AppDatabase.NAME)
            // Migrations are added here as the schema evolves. No destructive fallback: losing
            // unsynced financial records is never acceptable.
            .build()

    @Provides fun provideLedgerDao(db: AppDatabase): LedgerDao = db.ledgerDao()
    @Provides fun provideSyncDao(db: AppDatabase): SyncDao = db.syncDao()
}

/**
 * Firebase instances are created lazily on first injection. MainActivity checks that Firebase is
 * configured before any screen that needs these is created.
 */
@Module
@InstallIn(SingletonComponent::class)
object FirebaseModule {
    @Provides @Singleton
    fun provideAuth(): FirebaseAuth = FirebaseAuth.getInstance()

    @Provides @Singleton
    fun provideFirestore(): FirebaseFirestore = FirebaseFirestore.getInstance().apply {
        // Firestore's own cache only backs small live documents (session, members); business
        // data lives in Room, so keep this cache small.
        firestoreSettings = firestoreSettings {
            setLocalCacheSettings(PersistentCacheSettings.newBuilder().setSizeBytes(20L * 1024 * 1024).build())
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
abstract class BindingsModule {
    @Binds abstract fun bindTime(impl: SystemTimeProvider): TimeProvider
    @Binds abstract fun bindAuth(impl: AuthRepositoryImpl): AuthRepository
    @Binds abstract fun bindBusiness(impl: BusinessRepositoryImpl): BusinessRepository
    @Binds abstract fun bindPrefs(impl: PreferencesRepositoryImpl): PreferencesRepository
    @Binds abstract fun bindLedger(impl: LedgerRepositoryImpl): LedgerRepository
    @Binds abstract fun bindSync(impl: SyncRepositoryImpl): SyncRepository
    @Binds abstract fun bindRemoteSync(impl: FirestoreSyncDataSource): RemoteSyncDataSource
    @Binds abstract fun bindSyncRequester(impl: SyncScheduler): SyncRequester
}
