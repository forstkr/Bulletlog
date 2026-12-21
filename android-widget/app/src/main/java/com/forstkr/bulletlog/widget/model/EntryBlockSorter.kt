package com.forstkr.bulletlog.widget.model

data class TogglePlan(
    val nextStatus: String,
    val clearMigratedToId: Boolean,
    val syncMonthlyLink: Boolean,
)

object EntryBlockSorter {

    fun compareEntriesByOrder(a: JournalEntry, b: JournalEntry): Int {
        val orderCmp = a.order.compareTo(b.order)
        if (orderCmp != 0) return orderCmp
        return a.createdAt.compareTo(b.createdAt)
    }

    fun groupOrderedEntriesIntoBlocks(orderedEntries: List<JournalEntry>): List<EntryBlock> {
        val blocks = mutableListOf<MutableEntryBlock>()

        for (entry in orderedEntries) {
            val isChild = entry.indent == 1
            val prevBlock = blocks.lastOrNull()

            if (isChild && prevBlock != null && prevBlock.root.indent != 1) {
                prevBlock.children.add(entry)
            } else {
                blocks.add(MutableEntryBlock(root = entry))
            }
        }

        return blocks.map { EntryBlock(root = it.root, children = it.children.toList()) }
    }

    fun groupEntriesIntoBlocks(entries: List<JournalEntry>): List<EntryBlock> {
        if (entries.isEmpty()) return emptyList()
        val sorted = entries.sortedWith(::compareEntriesByOrder)
        return groupOrderedEntriesIntoBlocks(sorted)
    }

    private fun childStatusRank(status: String): Int = when (status) {
        "cancelled" -> 2
        "done" -> 1
        else -> 0
    }

    fun sortEntriesByBlock(entries: List<JournalEntry>): List<BlockSortedItem> {
        val rawBlocks = groupEntriesIntoBlocks(entries)
        val activeBlocks = mutableListOf<EntryBlock>()
        val doneOnlyBlocks = mutableListOf<EntryBlock>()
        val cancelledBlocks = mutableListOf<EntryBlock>()

        for (block in rawBlocks) {
            when (block.root.status) {
                "cancelled" -> cancelledBlocks.add(block)
                "done" -> doneOnlyBlocks.add(block)
                else -> {
                    val sortedChildren = block.children.sortedWith { a, b ->
                        val aRank = childStatusRank(a.status)
                        val bRank = childStatusRank(b.status)
                        if (aRank != bRank) {
                            aRank.compareTo(bRank)
                        } else {
                            compareEntriesByOrder(a, b)
                        }
                    }
                    activeBlocks.add(EntryBlock(root = block.root, children = sortedChildren))
                }
            }
        }

        val settledBlocks = doneOnlyBlocks + cancelledBlocks
        val items = mutableListOf<BlockSortedItem>()

        for (block in activeBlocks) {
            items.add(
                BlockSortedItem(
                    entry = block.root,
                    isUnderDoneParent = false,
                    isInDoneBlock = false,
                )
            )
            for (child in block.children) {
                items.add(
                    BlockSortedItem(
                        entry = child,
                        isUnderDoneParent = false,
                        isInDoneBlock = false,
                    )
                )
            }
        }

        for (block in settledBlocks) {
            items.add(
                BlockSortedItem(
                    entry = block.root,
                    isUnderDoneParent = false,
                    isInDoneBlock = true,
                )
            )
            for (child in block.children) {
                items.add(
                    BlockSortedItem(
                        entry = child,
                        isUnderDoneParent = true,
                        isInDoneBlock = true,
                    )
                )
            }
        }

        return items
    }

    fun computeTogglePlan(entry: JournalEntry): TogglePlan? {
        if (entry.type != "task") return null

        if (entry.status == "migrated" || entry.status == "scheduled") {
            return TogglePlan(
                nextStatus = "open",
                clearMigratedToId = true,
                syncMonthlyLink = false,
            )
        }

        val nextStatus = if (entry.status == "open") "done" else "open"
        return TogglePlan(
            nextStatus = nextStatus,
            clearMigratedToId = false,
            syncMonthlyLink = true,
        )
    }

    fun isActiveMonthlyCounterpart(monthly: JournalEntry, daily: JournalEntry): Boolean {
        if (daily.scope != "daily" || daily.type != "task") return false
        if (daily.status == "migrated" || daily.status == "scheduled") return false
        if (daily.sourceMonthlyId.isNullOrBlank()) return false

        return monthly.id == daily.sourceMonthlyId &&
            monthly.scope == "monthly" &&
            monthly.type == "task" &&
            monthly.migratedToId == daily.id &&
            monthly.status != "migrated" &&
            monthly.status != "scheduled"
    }

    private data class MutableEntryBlock(
        val root: JournalEntry,
        val children: MutableList<JournalEntry> = mutableListOf(),
    )
}
