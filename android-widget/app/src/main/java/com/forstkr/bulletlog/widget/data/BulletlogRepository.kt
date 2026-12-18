package com.forstkr.bulletlog.widget.data

import android.content.Context
import androidx.glance.appwidget.updateAll
import com.forstkr.bulletlog.widget.model.EntryBlockSorter
import com.forstkr.bulletlog.widget.model.JournalEntry
import com.forstkr.bulletlog.widget.model.RapidInputParser
import com.forstkr.bulletlog.widget.widget.BulletlogGlanceWidget
import com.google.firebase.firestore.DocumentSnapshot
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import java.util.UUID

object BulletlogRepository {
    private const val COLLECTION_ENTRIES = "entries"
    private val repoScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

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

    /**
     * Creates a daily entry for `targetDateKey` (YYYY-MM-DD).
     * - When `targetDateKey` is today, applies an immediate optimistic update to the widget cache.
     * - Persists to Firestore (and Google Calendar for events) in a process-scoped coroutine
     *   so QuickAddActivity can finish() immediately.
     */
    fun createEntryAsync(
        context: Context,
        targetDateKey: String,
        type: String,
        rawText: String,
        priority: Boolean,
    ): Boolean {
        val trimmed = rawText.trim()
        if (trimmed.isEmpty()) return false

        val detected = RapidInputParser.detectRapidPrefix(trimmed)
        val effectiveType = detected.detectedType ?: type
        val effectivePriority = detected.detectedPriority || priority
        val effectiveText = if (detected.detectedType != null) {
            detected.remainingText.trim()
        } else {
            trimmed
        }
        if (effectiveText.isEmpty()) return false

        val parsedContent: String
        val parsedEventTime: String?
        if (effectiveType == "event") {
            val parsed = RapidInputParser.parseEventTimeAndContent(effectiveText)
            parsedContent = parsed.content.take(2000)
            parsedEventTime = parsed.eventTime
        } else {
            parsedContent = effectiveText.take(2000)
            parsedEventTime = null
        }
        if (parsedContent.isEmpty()) return false

        val appContext = context.applicationContext
        val todayKey = WidgetCacheStore.todayDateKey()
        val isToday = targetDateKey == todayKey
        val now = System.currentTimeMillis()
        val entryId = UUID.randomUUID().toString()

        var optimisticPlan = RapidInputParser.computeInsertOrderPlan(emptyList(), effectiveType)
        if (isToday) {
            val existingSnapshot = WidgetCacheStore.read(appContext)
            val baseEntries = if (existingSnapshot.dateKey == todayKey && existingSnapshot.signedIn) {
                existingSnapshot.entries
            } else {
                emptyList()
            }
            optimisticPlan = RapidInputParser.computeInsertOrderPlan(baseEntries, effectiveType)
            val optimisticEntry = JournalEntry(
                id = entryId,
                scope = "daily",
                dateKey = targetDateKey,
                type = effectiveType,
                status = "open",
                content = parsedContent,
                priority = effectivePriority,
                indent = 0,
                eventTime = parsedEventTime,
                order = optimisticPlan.order,
                migratedToId = null,
                sourceMonthlyId = null,
                createdAt = now,
                updatedAt = now,
            )
            val shiftMap = optimisticPlan.shifts.associate { it.id to it.nextOrder }
            val shiftedEntries = baseEntries.map { item ->
                val shiftedOrder = shiftMap[item.id]
                if (shiftedOrder != null) item.copy(order = shiftedOrder, updatedAt = now) else item
            }
            val optimisticSnapshot = existingSnapshot.copy(
                dateKey = todayKey,
                entries = shiftedEntries + optimisticEntry,
                signedIn = true,
                errorMessage = null,
            )
            WidgetCacheStore.write(appContext, optimisticSnapshot)
        }

        repoScope.launch {
            if (isToday) {
                BulletlogGlanceWidget().updateAll(appContext)
            }

            val auth = BulletlogFirebase.auth(appContext)
            val db = BulletlogFirebase.firestore(appContext)
            val user = auth?.currentUser
            if (user == null || db == null || !BulletlogFirebase.isEmailAllowed(user.email)) {
                if (isToday) {
                    syncToday(appContext)
                    BulletlogGlanceWidget().updateAll(appContext)
                }
                return@launch
            }

            try {
                val plan = if (isToday) {
                    optimisticPlan
                } else {
                    val targetSnapshot = db.collection(COLLECTION_ENTRIES)
                        .whereEqualTo("dateKey", targetDateKey)
                        .get()
                        .await()
                    val targetDailyEntries = targetSnapshot.documents
                        .mapNotNull(::parseDocument)
                        .filter { it.scope == "daily" }
                    RapidInputParser.computeInsertOrderPlan(targetDailyEntries, effectiveType)
                }

                val newEntry = JournalEntry(
                    id = entryId,
                    scope = "daily",
                    dateKey = targetDateKey,
                    type = effectiveType,
                    status = "open",
                    content = parsedContent,
                    priority = effectivePriority,
                    indent = 0,
                    eventTime = parsedEventTime,
                    order = plan.order,
                    migratedToId = null,
                    sourceMonthlyId = null,
                    createdAt = now,
                    updatedAt = now,
                )

                val batch = db.batch()
                for (shift in plan.shifts) {
                    val shiftRef = db.collection(COLLECTION_ENTRIES).document(shift.id)
                    batch.update(
                        shiftRef,
                        mapOf(
                            "order" to shift.nextOrder,
                            "updatedAt" to now,
                        ),
                    )
                }

                val entryRef = db.collection(COLLECTION_ENTRIES).document(newEntry.id)
                val payload = hashMapOf<String, Any?>(
                    "id" to newEntry.id,
                    "scope" to newEntry.scope,
                    "dateKey" to newEntry.dateKey,
                    "type" to newEntry.type,
                    "status" to newEntry.status,
                    "content" to newEntry.content,
                    "priority" to newEntry.priority,
                    "indent" to newEntry.indent,
                    "eventTime" to newEntry.eventTime,
                    "order" to newEntry.order,
                    "migratedToId" to null,
                    "sourceMonthlyId" to null,
                    "googleEventId" to null,
                    "googleUpdatedAt" to null,
                    "createdAt" to newEntry.createdAt,
                    "updatedAt" to newEntry.updatedAt,
                )
                batch.set(entryRef, payload)
                batch.commit().await()

                if (newEntry.type == "event" && GoogleCalendarClient.isConfigured()) {
                    val calResult = GoogleCalendarClient.createEvent(user, newEntry)
                    if (calResult != null) {
                        entryRef.update(
                            mapOf(
                                "googleEventId" to calResult.googleEventId,
                                "googleUpdatedAt" to calResult.googleUpdatedAt,
                                "updatedAt" to System.currentTimeMillis(),
                            ),
                        ).await()
                    }
                }

                if (isToday) {
                    syncToday(appContext)
                }
            } catch (_: Exception) {
                if (isToday) {
                    val current = WidgetCacheStore.read(appContext)
                    WidgetCacheStore.write(
                        appContext,
                        current.copy(errorMessage = "항목 저장에 실패했습니다"),
                    )
                }
            }

            if (isToday) {
                BulletlogGlanceWidget().updateAll(appContext)
            }
        }

        return true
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
