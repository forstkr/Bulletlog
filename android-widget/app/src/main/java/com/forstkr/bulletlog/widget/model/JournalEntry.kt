package com.forstkr.bulletlog.widget.model

data class JournalEntry(
    val id: String,
    val scope: String,
    val dateKey: String,
    val type: String,
    val status: String,
    val content: String,
    val priority: Boolean = false,
    val indent: Int = 0,
    val eventTime: String? = null,
    val order: Long = 0L,
    val migratedToId: String? = null,
    val sourceMonthlyId: String? = null,
    val createdAt: Long = 0L,
    val updatedAt: Long = 0L,
)

data class EntryBlock(
    val root: JournalEntry,
    val children: List<JournalEntry>,
)

data class BlockSortedItem(
    val entry: JournalEntry,
    val isUnderDoneParent: Boolean,
    val isInDoneBlock: Boolean,
)
