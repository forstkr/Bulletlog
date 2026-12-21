package com.forstkr.bulletlog.widget.model

data class PrefixDetectionResult(
    val detectedType: String?,
    val detectedPriority: Boolean,
    val remainingText: String,
)

data class ParsedEventText(
    val eventTime: String?,
    val content: String,
)

data class OrderShift(
    val id: String,
    val nextOrder: Long,
)

data class InsertOrderPlan(
    val order: Long,
    val shifts: List<OrderShift>,
)

object RapidInputParser {
    private val EVENT_TIME_REGEX = Regex("^([01]?\\d|2[0-3]):([0-5]\\d)\\s+(.+)$")

    private fun typeRank(type: String): Int = when (type) {
        "event" -> 0
        "task" -> 1
        "note" -> 2
        else -> 1
    }

    /**
     * 1:1 port of src/utils/rapidInput.ts detectRapidPrefix.
     */
    fun detectRapidPrefix(raw: String): PrefixDetectionResult {
        if (raw.startsWith("* . ")) {
            return PrefixDetectionResult("task", true, raw.substring(4))
        }
        if (raw.startsWith("* ")) {
            return PrefixDetectionResult("task", true, raw.substring(2))
        }
        if (raw.startsWith(". ")) {
            return PrefixDetectionResult("task", false, raw.substring(2))
        }
        if (raw.startsWith("o ") || raw.startsWith("O ") || raw.startsWith("0 ")) {
            return PrefixDetectionResult("event", false, raw.substring(2))
        }
        if (raw.startsWith("- ")) {
            return PrefixDetectionResult("note", false, raw.substring(2))
        }
        return PrefixDetectionResult(null, false, raw)
    }

    /**
     * 1:1 port of src/utils/rapidInput.ts parseEventTimeAndContent.
     */
    fun parseEventTimeAndContent(raw: String): ParsedEventText {
        val trimmed = raw.trim()
        val match = EVENT_TIME_REGEX.matchEntire(trimmed)
            ?: return ParsedEventText(eventTime = null, content = trimmed)

        val hours = match.groupValues[1].padStart(2, '0')
        val minutes = match.groupValues[2]
        val content = match.groupValues[3].trim()
        return ParsedEventText(
            eventTime = "$hours:$minutes",
            content = content,
        )
    }

    /**
     * 1:1 port of src/hooks/useJournal.ts computeInsertOrderPlan for top-level (indent == 0) daily entries.
     * Inserts at the end of the target type zone (event -> task -> note) among active blocks,
     * always after all children of the preceding parent block so parent/child blocks are never split.
     */
    fun computeInsertOrderPlan(
        existingDailyEntries: List<JournalEntry>,
        type: String,
    ): InsertOrderPlan {
        if (existingDailyEntries.isEmpty()) {
            return InsertOrderPlan(order = 0L, shifts = emptyList())
        }

        val matching = existingDailyEntries.sortedWith(EntryBlockSorter::compareEntriesByOrder)
        val blocks = EntryBlockSorter.groupOrderedEntriesIntoBlocks(matching)
        val activeBlocks = blocks.filter {
            it.root.status != "done" && it.root.status != "cancelled"
        }

        if (activeBlocks.isEmpty()) {
            val maxOrder = matching.maxOf { it.order }
            return InsertOrderPlan(order = maxOrder + 1L, shifts = emptyList())
        }

        val targetRank = typeRank(type)
        var anchorBlockIdx = -1
        for (i in activeBlocks.indices) {
            if (typeRank(activeBlocks[i].root.type) <= targetRank) {
                anchorBlockIdx = i
            }
        }

        val insertMatchingIdx = if (anchorBlockIdx == -1) {
            val firstActiveIdx = matching.indexOfFirst { it.id == activeBlocks.first().root.id }
            if (firstActiveIdx == -1) 0 else firstActiveIdx
        } else {
            val anchorBlock = activeBlocks[anchorBlockIdx]
            val anchorLast = anchorBlock.children.lastOrNull() ?: anchorBlock.root
            val idx = matching.indexOfFirst { it.id == anchorLast.id }
            if (idx == -1) matching.size else idx + 1
        }

        if (insertMatchingIdx >= matching.size) {
            val maxOrder = matching.maxOf { it.order }
            return InsertOrderPlan(order = maxOrder + 1L, shifts = emptyList())
        }

        val insertOrder = if (insertMatchingIdx == 0) {
            matching[0].order
        } else {
            matching[insertMatchingIdx - 1].order + 1L
        }

        val shifts = mutableListOf<OrderShift>()
        var minAllowedOrder = insertOrder + 1L

        for (i in insertMatchingIdx until matching.size) {
            val item = matching[i]
            if (item.order < minAllowedOrder) {
                shifts.add(OrderShift(id = item.id, nextOrder = minAllowedOrder))
                minAllowedOrder += 1L
            } else {
                minAllowedOrder = item.order + 1L
            }
        }

        return InsertOrderPlan(order = insertOrder, shifts = shifts)
    }
}
