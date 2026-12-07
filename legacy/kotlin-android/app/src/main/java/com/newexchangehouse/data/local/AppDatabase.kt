package com.newexchangehouse.data.local

import androidx.room.Database
import androidx.room.RoomDatabase
import com.newexchangehouse.data.local.dao.LedgerDao
import com.newexchangehouse.data.local.dao.SyncDao
import com.newexchangehouse.data.local.entity.AuditLogEntity
import com.newexchangehouse.data.local.entity.JournalEntryEntity
import com.newexchangehouse.data.local.entity.JournalLineEntity
import com.newexchangehouse.data.local.entity.SyncCursorEntity
import com.newexchangehouse.data.local.entity.SyncOperationEntity

/**
 * Local database. Schema JSON for every version is exported to app/schemas/ so migrations can be
 * written and tested (MigrationTestHelper). NEVER use fallbackToDestructiveMigration: unsynced
 * financial records would be lost.
 */
@Database(
    entities = [
        JournalEntryEntity::class,
        JournalLineEntity::class,
        SyncOperationEntity::class,
        SyncCursorEntity::class,
        AuditLogEntity::class,
    ],
    version = 1,
    exportSchema = true,
)
abstract class AppDatabase : RoomDatabase() {
    abstract fun ledgerDao(): LedgerDao
    abstract fun syncDao(): SyncDao

    companion object {
        const val NAME = "new_exchange_house.db"
    }
}
