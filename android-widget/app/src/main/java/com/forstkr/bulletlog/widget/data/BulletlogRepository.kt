package com.forstkr.bulletlog.widget.data

import android.content.Context
import androidx.glance.appwidget.updateAll
import com.forstkr.bulletlog.widget.model.EntryBlockSorter
import com.forstkr.bulletlog.widget.model.JournalEntry
import com.forstkr.bulletlog.widget.widget.BulletlogGlanceWidget
import com.google.firebase.firestore.DocumentSnapshot
import kotlinx.coroutines.tasks.await

object BulletlogRepository {
    private const val COLLECTION_ENTRIES = "entries"

    fun parseDocument(doc: DocumentSnapshot): JournalEntry? {
        if (!doc.exists()) return null
        val scope = doc.getString("scope") ?: return null
        val dateKey = doc.getString("dateKey") ?: return null
        val type = doc.getString("type") ?: return null
        val status = doc.getString("status") ?: return null
        val content = doc.getString("content") ?: return null
        val id = doc.getString("id")?.takeIf { it.isNotBlank() } ?: doc.id

        val indentRaw = doc.getLong("indent") ?: doc.getDouble("indent")?.toLong() ?: 0L
        val indent = if (indentRaw == 1L) 1 else 0

        return JournalEntry(
            id = id,
            scope = scope,
            dateKey = dateKey,
            type = type,
            status = status,
            content = content,
            priority = doc.getBoolean("priority") ?: false,
            indent = indent,
            eventTime = doc.getString("eventTime")?.takeIf { it.isNotBlank() },
            order = doc.getLong("order") ?: doc.getDouble("order")?.toLong() ?: 0L,
            migratedToId = doc.getString("migratedToId")?.takeIf { it.isNotBlank() },
            sourceMonthlyId = doc.getString("sourceMonthlyId")?.takeIf { it.isNotBlank() },
            createdAt = doc.getLong("createdAt") ?: doc.getDouble("createdAt")?.toLong() ?: 0L,
            updatedAt = doc.getLong("updatedAt") ?: doc.getDouble("updatedAt")?.toLong() ?: 0L,
        )
    }

    suspend fun syncToday(context: Context): WidgetSnapshot {
        val todayKey = WidgetCacheStore.todayDateKey()
        val existing = WidgetCacheStore.read(context)

        if (!BulletlogFirebase.isConfigured()) {
            val unconfigured = WidgetSnapshot(
                dateKey = todayKey,
                entries = emptyList(),
                signedIn = false,
                userEmail = null,
                lastSyncedMillis = System.currentTimeMillis(),
                errorMessage = null,
            )
            WidgetCacheStore.write(context, unconfigured)
            return unconfigured
        }

        val auth = BulletlogFirebase.auth(context)
        val db = BulletlogFirebase.firestore(context)
        val user = auth?.currentUser

        if (user == null || db == null || !BulletlogFirebase.isEmailAllowed(user.email)) {
            val signedOut = WidgetSnapshot(
                dateKey = todayKey,
                entries = emptyList(),
                signedIn = false,
                userEmail = null,
                lastSyncedMillis = System.currentTimeMillis(),
                errorMessage = null,
            )
            WidgetCacheStore.write(context, signedOut)
            return signedOut
        }

        return try {
            val snapshot = db.collection(COLLECTION_ENTRIES)
                .whereEqualTo("dateKey", todayKey)
                .get()
                .await()

            val dailyEntries = snapshot.documents
                .mapNotNull(::parseDocument)
                .filter { it.scope == "daily" }

            val next = WidgetSnapshot(
                dateKey = todayKey,
                entries = dailyEntries,
                signedIn = true,
                userEmail = user.email,
                lastSyncedMillis = System.currentTimeMillis(),
                errorMessage = null,
            )
            WidgetCacheStore.write(context, next)
            next
        } catch (_: Exception) {
            val preservedEntries =
                if (existing.dateKey == todayKey && existing.signedIn) existing.entries else emptyList()
            val errored = WidgetSnapshot(
                dateKey = todayKey,
                entries = preservedEntries,
                signedIn = true,
                userEmail = user.email,
                lastSyncedMillis = existing.lastSyncedMillis,
                errorMessage = "동기화에 실패했습니다",
            )
            WidgetCacheStore.write(context, errored)
            errored
        }
    }

    suspend fun toggleTaskStatus(context: Context, entryId: String) {
        WidgetCacheStore.applyOptimisticToggle(context, entryId)
        BulletlogGlanceWidget().updateAll(context)

        val auth = BulletlogFirebase.auth(context)
        val db = BulletlogFirebase.firestore(context)
        val user = auth?.currentUser
        if (user == null || db == null || !BulletlogFirebase.isEmailAllowed(user.email)) {
            syncToday(context)
            BulletlogGlanceWidget().updateAll(context)
            return
        }

        try {
            val entryRef = db.collection(COLLECTION_ENTRIES).document(entryId)
            val entryDoc = entryRef.get().await()
            val current = parseDocument(entryDoc)
            val plan = current?.let { EntryBlockSorter.computeTogglePlan(it) }

            if (current == null || plan == null) {
                syncToday(context)
                BulletlogGlanceWidget().updateAll(context)
                return
            }

            val now = System.currentTimeMillis()
            val batch = db.batch()
            val entryUpdates = mutableMapOf<String, Any?>(
                "status" to plan.nextStatus,
                "updatedAt" to now,
            )
            if (plan.clearMigratedToId) {
                entryUpdates["migratedToId"] = null
            }
            batch.update(entryRef, entryUpdates)

            val sourceMonthlyId = current.sourceMonthlyId
            if (plan.syncMonthlyLink && !sourceMonthlyId.isNullOrBlank()) {
                val monthlyRef = db.collection(COLLECTION_ENTRIES).document(sourceMonthlyId)
                val monthlyDoc = monthlyRef.get().await()
                val monthly = parseDocument(monthlyDoc)
                if (monthly != null && EntryBlockSorter.isActiveMonthlyCounterpart(monthly, current)) {
                    batch.update(
                        monthlyRef,
                        mapOf(
                            "status" to plan.nextStatus,
                            "updatedAt" to now,
                        ),
                    )
                }
            }

            batch.commit().await()
            syncToday(context)
        } catch (_: Exception) {
            val current = WidgetCacheStore.read(context)
            WidgetCacheStore.write(context, current.copy(errorMessage = "완료 상태 저장에 실패했습니다"))
        }

        BulletlogGlanceWidget().updateAll(context)
    }

    suspend fun clearOnSignOut(context: Context) {
        val cleared = WidgetSnapshot(
            dateKey = WidgetCacheStore.todayDateKey(),
            entries = emptyList(),
            signedIn = false,
            userEmail = null,
            lastSyncedMillis = 0L,
            errorMessage = null,
        )
        WidgetCacheStore.write(context, cleared)
        BulletlogGlanceWidget().updateAll(context)
    }
}
