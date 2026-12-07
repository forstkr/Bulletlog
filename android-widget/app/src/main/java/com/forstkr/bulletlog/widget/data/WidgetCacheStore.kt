package com.forstkr.bulletlog.widget.data

import android.content.Context
import com.forstkr.bulletlog.widget.model.EntryBlockSorter
import com.forstkr.bulletlog.widget.model.JournalEntry
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.DateTimeFormatter

data class WidgetSnapshot(
    val dateKey: String,
    val entries: List<JournalEntry>,
    val signedIn: Boolean,
    val userEmail: String?,
    val lastSyncedMillis: Long,
    val errorMessage: String?,
)

object WidgetCacheStore {
    private const val PREFS_NAME = "bulletlog_widget_cache"
    private const val KEY_SNAPSHOT = "snapshot_json"

    private val _snapshotFlow = MutableStateFlow<WidgetSnapshot?>(null)
    val snapshotFlow: StateFlow<WidgetSnapshot?> = _snapshotFlow.asStateFlow()

    fun todayDateKey(): String = LocalDate.now().format(DateTimeFormatter.ISO_LOCAL_DATE)

    fun formatKoreanTodayHeading(dateKey: String): String {
        return try {
            val date = LocalDate.parse(dateKey, DateTimeFormatter.ISO_LOCAL_DATE)
            val weekday = when (date.dayOfWeek) {
                DayOfWeek.MONDAY -> "월"
                DayOfWeek.TUESDAY -> "화"
                DayOfWeek.WEDNESDAY -> "수"
                DayOfWeek.THURSDAY -> "목"
                DayOfWeek.FRIDAY -> "금"
                DayOfWeek.SATURDAY -> "토"
                DayOfWeek.SUNDAY -> "일"
            }
            "${date.monthValue}월 ${date.dayOfMonth}일 $weekday"
        } catch (_: Exception) {
            dateKey
        }
    }

    fun read(context: Context): WidgetSnapshot {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_SNAPSHOT, null)
        val todayKey = todayDateKey()
        if (raw.isNullOrBlank()) {
            return WidgetSnapshot(
                dateKey = todayKey,
                entries = emptyList(),
                signedIn = false,
                userEmail = null,
                lastSyncedMillis = 0L,
                errorMessage = null,
            )
        }

        return try {
            val obj = JSONObject(raw)
            val arr = obj.optJSONArray("entries") ?: JSONArray()
            val entries = buildList {
                for (i in 0 until arr.length()) {
                    val item = arr.optJSONObject(i) ?: continue
                    add(
                        JournalEntry(
                            id = item.getString("id"),
                            scope = item.getString("scope"),
                            dateKey = item.getString("dateKey"),
                            type = item.getString("type"),
                            status = item.getString("status"),
                            content = item.getString("content"),
                            priority = item.optBoolean("priority", false),
                            indent = item.optInt("indent", 0),
                            eventTime = item.optNullableString("eventTime"),
                            order = item.optLong("order", 0L),
                            migratedToId = item.optNullableString("migratedToId"),
                            sourceMonthlyId = item.optNullableString("sourceMonthlyId"),
                            createdAt = item.optLong("createdAt", 0L),
                            updatedAt = item.optLong("updatedAt", 0L),
                        )
                    )
                }
            }
            WidgetSnapshot(
                dateKey = obj.optString("dateKey", todayKey).ifBlank { todayKey },
                entries = entries,
                signedIn = obj.optBoolean("signedIn", false),
                userEmail = obj.optNullableString("userEmail"),
                lastSyncedMillis = obj.optLong("lastSyncedMillis", 0L),
                errorMessage = obj.optNullableString("errorMessage"),
            )
        } catch (_: Exception) {
            WidgetSnapshot(
                dateKey = todayKey,
                entries = emptyList(),
                signedIn = false,
                userEmail = null,
                lastSyncedMillis = 0L,
                errorMessage = null,
            )
        }
    }

    fun readAndEmit(context: Context): WidgetSnapshot {
        val snapshot = read(context)
        _snapshotFlow.value = snapshot
        return snapshot
    }

    fun write(context: Context, snapshot: WidgetSnapshot) {
        val arr = JSONArray()
        for (entry in snapshot.entries) {
            arr.put(
                JSONObject().apply {
                    put("id", entry.id)
                    put("scope", entry.scope)
                    put("dateKey", entry.dateKey)
                    put("type", entry.type)
                    put("status", entry.status)
                    put("content", entry.content)
                    put("priority", entry.priority)
                    put("indent", entry.indent)
                    put("eventTime", entry.eventTime ?: JSONObject.NULL)
                    put("order", entry.order)
                    put("migratedToId", entry.migratedToId ?: JSONObject.NULL)
                    put("sourceMonthlyId", entry.sourceMonthlyId ?: JSONObject.NULL)
                    put("createdAt", entry.createdAt)
                    put("updatedAt", entry.updatedAt)
                }
            )
        }

        val root = JSONObject().apply {
            put("dateKey", snapshot.dateKey)
            put("entries", arr)
            put("signedIn", snapshot.signedIn)
            put("userEmail", snapshot.userEmail ?: JSONObject.NULL)
            put("lastSyncedMillis", snapshot.lastSyncedMillis)
            put("errorMessage", snapshot.errorMessage ?: JSONObject.NULL)
        }

        context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SNAPSHOT, root.toString())
            .commit()

        _snapshotFlow.value = snapshot
    }

    fun applyOptimisticToggle(context: Context, entryId: String): WidgetSnapshot {
        val current = read(context)
        val now = System.currentTimeMillis()
        val updatedEntries = current.entries.map { entry ->
            if (entry.id != entryId) {
                entry
            } else {
                val plan = EntryBlockSorter.computeTogglePlan(entry)
                if (plan == null) {
                    entry
                } else {
                    entry.copy(
                        status = plan.nextStatus,
                        migratedToId = if (plan.clearMigratedToId) null else entry.migratedToId,
                        updatedAt = now,
                    )
                }
            }
        }
        val next = current.copy(entries = updatedEntries, errorMessage = null)
        write(context, next)
        return next
    }

    private fun JSONObject.optNullableString(key: String): String? =
        if (!has(key) || isNull(key)) null else getString(key).takeIf { it.isNotEmpty() }
}
