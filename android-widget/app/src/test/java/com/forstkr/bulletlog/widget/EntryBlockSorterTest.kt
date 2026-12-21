package com.forstkr.bulletlog.widget

import com.forstkr.bulletlog.widget.model.EntryBlockSorter
import com.forstkr.bulletlog.widget.model.JournalEntry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EntryBlockSorterTest {

    private fun entry(
        id: String,
        scope: String = "daily",
        dateKey: String = "2026-12-03",
        type: String = "task",
        status: String = "open",
        indent: Int = 0,
        order: Long = 0L,
        migratedToId: String? = null,
        sourceMonthlyId: String? = null,
    ) = JournalEntry(
        id = id,
        scope = scope,
        dateKey = dateKey,
        type = type,
        status = status,
        content = id,
        indent = indent,
        order = order,
        migratedToId = migratedToId,
        sourceMonthlyId = sourceMonthlyId,
    )

    @Test
    fun groupsIndentedChildrenAndPreservesLeadingOrphan() {
        val entries = listOf(
            entry(id = "orphan", indent = 1, order = 0),
            entry(id = "p1", indent = 0, order = 1),
            entry(id = "c1", indent = 1, order = 2),
            entry(id = "c2", indent = 1, order = 3, type = "note"),
            entry(id = "p2", indent = 0, order = 4),
        )

        val blocks = EntryBlockSorter.groupEntriesIntoBlocks(entries)
        assertEquals(3, blocks.size)
        assertEquals("orphan", blocks[0].root.id)
        assertTrue(blocks[0].children.isEmpty())
        assertEquals("p1", blocks[1].root.id)
        assertEquals(listOf("c1", "c2"), blocks[1].children.map { it.id })
        assertEquals("p2", blocks[2].root.id)
    }

    @Test
    fun sortEntriesByBlockMovesDoneBlockAndChildrenToBottom() {
        val entries = listOf(
            entry(id = "doneParent", status = "done", indent = 0, order = 0),
            entry(id = "doneChildNote", type = "note", indent = 1, order = 1),
            entry(id = "activeParent", status = "open", indent = 0, order = 2),
            entry(id = "activeChildDone", status = "done", indent = 1, order = 3),
            entry(id = "activeChildOpen", status = "open", indent = 1, order = 4),
        )

        val sorted = EntryBlockSorter.sortEntriesByBlock(entries)
        assertEquals(
            listOf("activeParent", "activeChildOpen", "activeChildDone", "doneParent", "doneChildNote"),
            sorted.map { it.entry.id },
        )

        assertFalse(sorted[0].isInDoneBlock)
        assertFalse(sorted[1].isInDoneBlock)
        assertFalse(sorted[2].isInDoneBlock)
        assertTrue(sorted[3].isInDoneBlock)
        assertFalse(sorted[3].isUnderDoneParent)
        assertTrue(sorted[4].isInDoneBlock)
        assertTrue(sorted[4].isUnderDoneParent)
    }

    @Test
    fun sortEntriesByBlockPlacesCancelledAtVeryBottom() {
        val entries = listOf(
            entry(id = "cancelledParent", status = "cancelled", indent = 0, order = 0),
            entry(id = "doneParent", status = "done", indent = 0, order = 1),
            entry(id = "activeParent", status = "open", indent = 0, order = 2),
            entry(id = "childCancelled", status = "cancelled", indent = 1, order = 3),
            entry(id = "childDone", status = "done", indent = 1, order = 4),
            entry(id = "childOpen", status = "open", indent = 1, order = 5),
        )

        val sorted = EntryBlockSorter.sortEntriesByBlock(entries)
        assertEquals(
            listOf(
                "activeParent",
                "childOpen",
                "childDone",
                "childCancelled",
                "doneParent",
                "cancelledParent",
            ),
            sorted.map { it.entry.id },
        )
    }

    @Test
    fun computeTogglePlanHandlesAllTypesAndStatuses() {
        assertNull(EntryBlockSorter.computeTogglePlan(entry("n1", type = "note")))
        assertNull(EntryBlockSorter.computeTogglePlan(entry("e1", type = "event")))

        val openPlan = EntryBlockSorter.computeTogglePlan(entry("t1", status = "open"))!!
        assertEquals("done", openPlan.nextStatus)
        assertFalse(openPlan.clearMigratedToId)
        assertTrue(openPlan.syncMonthlyLink)

        val donePlan = EntryBlockSorter.computeTogglePlan(entry("t2", status = "done"))!!
        assertEquals("open", donePlan.nextStatus)
        assertFalse(donePlan.clearMigratedToId)
        assertTrue(donePlan.syncMonthlyLink)

        val cancelledPlan = EntryBlockSorter.computeTogglePlan(entry("t3", status = "cancelled"))!!
        assertEquals("open", cancelledPlan.nextStatus)
        assertFalse(cancelledPlan.clearMigratedToId)
        assertTrue(cancelledPlan.syncMonthlyLink)

        val migratedPlan = EntryBlockSorter.computeTogglePlan(entry("t4", status = "migrated"))!!
        assertEquals("open", migratedPlan.nextStatus)
        assertTrue(migratedPlan.clearMigratedToId)
        assertFalse(migratedPlan.syncMonthlyLink)

        val scheduledPlan = EntryBlockSorter.computeTogglePlan(entry("t5", status = "scheduled"))!!
        assertEquals("open", scheduledPlan.nextStatus)
        assertTrue(scheduledPlan.clearMigratedToId)
        assertFalse(scheduledPlan.syncMonthlyLink)
    }

    @Test
    fun isActiveMonthlyCounterpartValidatesBidirectionalMatch() {
        val monthly = entry(
            id = "m1",
            scope = "monthly",
            dateKey = "2026-12",
            status = "open",
            migratedToId = "d1",
        )
        val daily = entry(
            id = "d1",
            scope = "daily",
            dateKey = "2026-12-03",
            status = "open",
            sourceMonthlyId = "m1",
        )

        assertTrue(EntryBlockSorter.isActiveMonthlyCounterpart(monthly, daily))
        assertFalse(
            EntryBlockSorter.isActiveMonthlyCounterpart(
                monthly.copy(migratedToId = "other"),
                daily,
            )
        )
        assertFalse(
            EntryBlockSorter.isActiveMonthlyCounterpart(
                monthly.copy(status = "migrated"),
                daily,
            )
        )
        assertFalse(
            EntryBlockSorter.isActiveMonthlyCounterpart(
                monthly,
                daily.copy(sourceMonthlyId = "wrong"),
            )
        )
    }
}
