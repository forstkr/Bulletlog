package com.forstkr.bulletlog.widget.widget

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.ImageProvider
import androidx.glance.LocalSize
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity as actionStartActivityIntent
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.updateAll
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextDecoration
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import com.forstkr.bulletlog.widget.BuildConfig
import com.forstkr.bulletlog.widget.MainActivity
import com.forstkr.bulletlog.widget.QuickAddActivity
import com.forstkr.bulletlog.widget.R
import com.forstkr.bulletlog.widget.data.BulletlogRepository
import com.forstkr.bulletlog.widget.data.WidgetCacheStore
import com.forstkr.bulletlog.widget.data.WidgetSnapshot
import com.forstkr.bulletlog.widget.model.BlockSortedItem
import com.forstkr.bulletlog.widget.model.EntryBlockSorter
import com.forstkr.bulletlog.widget.model.JournalEntry
import com.forstkr.bulletlog.widget.worker.WidgetSyncWorker

private val ENTRY_ID_KEY = ActionParameters.Key<String>("entry_id")

private const val TARGET_VISIBLE_ROWS = 6
// Outer vertical padding (8*2) + header (34) + gaps (5+4) + divider (1) + stroke margin (2)
internal const val WIDGET_CHROME_HEIGHT_DP = 62f

internal data class WidgetLayoutMetrics(
    val rowHeightDp: Int,
    val itemFontSizeSp: Float,
    val glyphWidthDp: Int,
    val indentStartDp: Int,
)

internal fun computeWidgetLayoutMetrics(widgetHeightDp: Float): WidgetLayoutMetrics {
    val effectiveHeightDp = if (widgetHeightDp >= 120f) widgetHeightDp else 260f
    val availableListHeightDp = (effectiveHeightDp - WIDGET_CHROME_HEIGHT_DP).coerceAtLeast(0f)
    val rowHeightDp = (availableListHeightDp / TARGET_VISIBLE_ROWS).toInt().coerceIn(28, 52)
    val itemFontSizeSp = when {
        rowHeightDp >= 44 -> 18f
        rowHeightDp >= 36 -> 17f
        rowHeightDp >= 31 -> 16f
        else -> 15f
    }
    val glyphWidthDp = if (itemFontSizeSp >= 17f) 22 else 20
    return WidgetLayoutMetrics(
        rowHeightDp = rowHeightDp,
        itemFontSizeSp = itemFontSizeSp,
        glyphWidthDp = glyphWidthDp,
        indentStartDp = glyphWidthDp,
    )
}

private val ColorZinc900 = Color(0xFF18181B)
private val ColorZinc600 = Color(0xFF52525B)
private val ColorZinc500 = Color(0xFF71717A)
private val ColorZinc400 = Color(0xFFA1A1AA)
private val ColorZinc300 = Color(0xFFD4D4D8)
private val ColorZinc100 = Color(0xFFF4F4F5)
private val ColorWhite = Color(0xFFFFFFFF)
private val ColorRed600 = Color(0xFFDC2626)

class BulletlogGlanceWidget : GlanceAppWidget() {

    override val sizeMode: SizeMode = SizeMode.Exact

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val initialSnapshot = WidgetCacheStore.readAndEmit(context)
        val todayKey = WidgetCacheStore.todayDateKey()
        if (initialSnapshot.signedIn && initialSnapshot.dateKey != todayKey) {
            WidgetSyncWorker.enqueueImmediate(context)
        }

        provideContent {
            val liveSnapshot by WidgetCacheStore.snapshotFlow.collectAsState()
            val widgetSize = LocalSize.current
            BulletlogWidgetContent(
                snapshot = liveSnapshot ?: initialSnapshot,
                metrics = computeWidgetLayoutMetrics(widgetSize.height.value),
            )
        }
    }
}

@Composable
private fun BulletlogWidgetContent(
    snapshot: WidgetSnapshot,
    metrics: WidgetLayoutMetrics,
) {
    val sortedItems = EntryBlockSorter.sortEntriesByBlock(snapshot.entries)
    val openTaskCount = snapshot.entries.count { it.type == "task" && it.status == "open" }
    val heading = WidgetCacheStore.formatKoreanTodayHeading(snapshot.dateKey)
    val openWebIntent = createOpenWebIntent()

    Column(
        modifier = GlanceModifier
            .fillMaxSize()
            .background(ImageProvider(R.drawable.widget_background))
            .padding(horizontal = 12.dp, vertical = 8.dp),
    ) {
        // Minimalist Header: Date + Open count on left (opens PWA), Add & Refresh on right
        Row(
            modifier = GlanceModifier.fillMaxWidth().height(34.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                modifier = GlanceModifier
                    .defaultWeight()
                    .clickable(actionStartActivityIntent(openWebIntent)),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = heading,
                    style = TextStyle(
                        color = ColorProvider(ColorZinc900),
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                    ),
                    maxLines = 1,
                )
                if (snapshot.signedIn && openTaskCount > 0) {
                    Spacer(modifier = GlanceModifier.width(6.dp))
                    Text(
                        text = "• $openTaskCount",
                        style = TextStyle(
                            color = ColorProvider(ColorZinc500),
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium,
                        ),
                        maxLines = 1,
                    )
                }
            }

            if (snapshot.signedIn) {
                Box(
                    modifier = GlanceModifier
                        .width(40.dp)
                        .height(34.dp)
                        .background(ColorProvider(ColorZinc100))
                        .cornerRadius(9.dp)
                        .clickable(actionStartActivity<QuickAddActivity>()),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "+",
                        style = TextStyle(
                            color = ColorProvider(ColorZinc900),
                            fontSize = 22.sp,
                            fontWeight = FontWeight.Normal,
                        ),
                    )
                }
                Spacer(modifier = GlanceModifier.width(4.dp))
            }

            Box(
                modifier = GlanceModifier
                    .size(34.dp)
                    .clickable(actionRunCallback<RefreshWidgetAction>()),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "↻",
                    style = TextStyle(
                        color = ColorProvider(ColorZinc500),
                        fontSize = 18.sp,
                        fontWeight = FontWeight.Medium,
                    ),
                )
            }
        }

        Spacer(modifier = GlanceModifier.height(5.dp))

        // Subtle Divider
        Box(
            modifier = GlanceModifier
                .fillMaxWidth()
                .height(1.dp)
                .background(ColorProvider(ColorZinc100)),
        ) {}

        Spacer(modifier = GlanceModifier.height(4.dp))

        when {
            !snapshot.signedIn -> {
                Column(
                    modifier = GlanceModifier.defaultWeight().fillMaxWidth(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "로그인이 필요합니다",
                        style = TextStyle(
                            color = ColorProvider(ColorZinc500),
                            fontSize = 15.sp,
                        ),
                    )
                    Spacer(modifier = GlanceModifier.height(10.dp))
                    Box(
                        modifier = GlanceModifier
                            .background(ColorProvider(ColorZinc900))
                            .cornerRadius(8.dp)
                            .padding(horizontal = 16.dp, vertical = 8.dp)
                            .clickable(actionStartActivity<MainActivity>()),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "로그인",
                            style = TextStyle(
                                color = ColorProvider(ColorWhite),
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Medium,
                            ),
                        )
                    }
                }
            }

            sortedItems.isEmpty() -> {
                Box(
                    modifier = GlanceModifier
                        .defaultWeight()
                        .fillMaxWidth()
                        .clickable(actionStartActivityIntent(openWebIntent)),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "오늘 기록이 없습니다",
                        style = TextStyle(
                            color = ColorProvider(ColorZinc400),
                            fontSize = 15.sp,
                        ),
                    )
                }
            }

            else -> {
                LazyColumn(
                    modifier = GlanceModifier.defaultWeight().fillMaxWidth(),
                ) {
                    items(
                        items = sortedItems,
                        itemId = { item -> stablePositiveItemId(item.entry.id) },
                    ) { item ->
                        WidgetEntryRow(
                            item = item,
                            metrics = metrics,
                            openWebIntent = openWebIntent,
                        )
                    }
                }
            }
        }

        if (!snapshot.errorMessage.isNullOrBlank()) {
            Spacer(modifier = GlanceModifier.height(4.dp))
            Text(
                text = snapshot.errorMessage,
                style = TextStyle(
                    color = ColorProvider(ColorRed600),
                    fontSize = 11.sp,
                ),
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun WidgetEntryRow(
    item: BlockSortedItem,
    metrics: WidgetLayoutMetrics,
    openWebIntent: Intent,
) {
    val entry = item.entry
    val isTask = entry.type == "task"
    val isDone = isTask && entry.status == "done"
    val isCancelled = isTask && entry.status == "cancelled"
    val isMigratedOrScheduled = isTask && (entry.status == "migrated" || entry.status == "scheduled")
    val isMuted = isDone || isCancelled || isMigratedOrScheduled || item.isUnderDoneParent

    val glyph = resolveGlyph(entry)
    val glyphColor = when {
        isCancelled -> ColorZinc300
        isMuted -> ColorZinc400
        entry.type == "note" -> ColorZinc500
        else -> ColorZinc900
    }

    val textColor = when {
        isMuted -> ColorZinc400
        entry.type == "note" -> ColorZinc600
        else -> ColorZinc900
    }

    val displayText = buildString {
        if (entry.type == "event" && !entry.eventTime.isNullOrBlank()) {
            append(entry.eventTime)
            append(" ")
        }
        if (entry.priority) {
            append("* ")
        }
        append(entry.content)
    }

    val decoration = if (isCancelled) TextDecoration.LineThrough else TextDecoration.None
    val fontWeight = if (entry.priority && !isMuted) FontWeight.Medium else FontWeight.Normal

    val rowClickAction = if (isTask) {
        actionRunCallback<ToggleTaskAction>(actionParametersOf(ENTRY_ID_KEY to entry.id))
    } else {
        actionStartActivityIntent(openWebIntent)
    }

    Row(
        modifier = GlanceModifier
            .fillMaxWidth()
            .height(metrics.rowHeightDp.dp)
            .padding(
                start = if (entry.indent == 1) metrics.indentStartDp.dp else 0.dp,
            )
            .clickable(rowClickAction),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = glyph,
            modifier = GlanceModifier.width(metrics.glyphWidthDp.dp),
            style = TextStyle(
                color = ColorProvider(glyphColor),
                fontSize = metrics.itemFontSizeSp.sp,
                fontWeight = if (entry.priority && !isMuted && isTask) FontWeight.Bold else FontWeight.Normal,
                textDecoration = decoration,
            ),
            maxLines = 1,
        )
        Text(
            text = displayText,
            modifier = GlanceModifier.defaultWeight(),
            style = TextStyle(
                color = ColorProvider(if (entry.priority && !isMuted && !isTask) ColorZinc900 else textColor),
                fontSize = metrics.itemFontSizeSp.sp,
                fontWeight = fontWeight,
                textDecoration = decoration,
            ),
            maxLines = 1,
        )
    }
}

private fun resolveGlyph(entry: JournalEntry): String {
    return when (entry.type) {
        "event" -> "○"
        "note" -> "–"
        else -> when (entry.status) {
            "done" -> "×"
            "migrated" -> "›"
            "scheduled" -> "‹"
            else -> "•"
        }
    }
}

private fun stablePositiveItemId(id: String): Long {
    var hash = -3750763034362895579L // FNV-1a 64-bit offset basis
    for (ch in id) {
        hash = hash xor ch.code.toLong()
        hash *= 1099511628211L
    }
    return hash and Long.MAX_VALUE
}

private fun createOpenWebIntent(): Intent {
    val url = BuildConfig.WEB_APP_URL.takeIf { it.isNotBlank() }
        ?: "https://forstkr.github.io/Bulletlog/"
    return Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK
    }
}

class ToggleTaskAction : ActionCallback {
    override suspend fun onAction(
        context: Context,
        glanceId: GlanceId,
        parameters: ActionParameters,
    ) {
        val entryId = parameters[ENTRY_ID_KEY] ?: return
        BulletlogRepository.toggleTaskStatus(context, entryId)
    }
}

class RefreshWidgetAction : ActionCallback {
    override suspend fun onAction(
        context: Context,
        glanceId: GlanceId,
        parameters: ActionParameters,
    ) {
        BulletlogRepository.syncToday(context)
        BulletlogGlanceWidget().updateAll(context)
    }
}
