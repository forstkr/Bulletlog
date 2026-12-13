package com.forstkr.bulletlog.widget

import com.forstkr.bulletlog.widget.model.JournalEntry
import com.forstkr.bulletlog.widget.model.RapidInputParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RapidInputParserTest {

    private fun entry(
        id: String,
        type: String = "task",
        status: String = "open",
        indent: Int = 0,
        order: Long = 0L,
    ) = JournalEntry(
        id = id,
        scope = "daily",
        dateKey = "2026-12-14",
        type = type,
        status = status,
        content = id,
        indent = indent,
        order = order,
    )

    @Test
    fun detectsAllRapidPrefixes() {
        val starDot = RapidInputParser.detectRapidPrefix("* . 보고서 작성")
        assertEquals("task", starDot.detectedType)
        assertTrue(starDot.detectedPriority)
        assertEquals("보고서 작성", starDot.remainingText)

        val star = RapidInputParser.detectRapidPrefix("* 병원 예약")
        assertEquals("task", star.detectedType)
        assertTrue(star.detectedPriority)
        assertEquals("병원 예약", star.remainingText)

        val dot = RapidInputParser.detectRapidPrefix(". 장보기")
        assertEquals("task", dot.detectedType)
        assertFalse(dot.detectedPriority)
        assertEquals("장보기", dot.remainingText)

        val event = RapidInputParser.detectRapidPrefix("o 14:30 치과")
        assertEquals("event", event.detectedType)
        assertFalse(event.detectedPriority)
        assertEquals("14:30 치과", event.remainingText)

        val note = RapidInputParser.detectRapidPrefix("- 아이디어 메모")
        assertEquals("note", note.detectedType)
        assertFalse(note.detectedPriority)
        assertEquals("아이디어 메모", note.remainingText)

        val plain = RapidInputParser.detectRapidPrefix("그냥 입력")
        assertNull(plain.detectedType)
        assertFalse(plain.detectedPriority)
        assertEquals("그냥 입력", plain.remainingText)
    }

    @Test
    fun parsesEventTimeAndPadsSingleDigitHour() {
        val timed = RapidInputParser.parseEventTimeAndContent("9:05 팀 미팅")
        assertEquals("09:05", timed.eventTime)
        assertEquals("팀 미팅", timed.content)

        val allDay = RapidInputParser.parseEventTimeAndContent("연차")
        assertNull(allDay.eventTime)
        assertEquals("연차", allDay.content)
    }

    @Test
    fun computesInsertOrderPreservingTypeZonesAndParentChildBlocks() {
        val existing = listOf(
            entry("e1", type = "event", order = 0),
            entry("t1", type = "task", order = 1),
            entry("t1_child", type = "note", indent = 1, order = 2),
            entry("n1", type = "note", order = 3),
            entry("done1", type = "task", status = "done", order = 4),
        )

        // New event inserts right after e1 (order 1), shifting t1/t1_child/n1/done1
        val eventPlan = RapidInputParser.computeInsertOrderPlan(existing, "event")
        assertEquals(1L, eventPlan.order)
        assertEquals(
            mapOf("t1" to 2L, "t1_child" to 3L, "n1" to 4L, "done1" to 5L),
            eventPlan.shifts.associate { it.id to it.nextOrder },
        )

        // New task inserts AFTER t1_child (order 3), never splitting t1 and t1_child
        val taskPlan = RapidInputParser.computeInsertOrderPlan(existing, "task")
        assertEquals(3L, taskPlan.order)
        assertEquals(
            mapOf("n1" to 4L, "done1" to 5L),
            taskPlan.shifts.associate { it.id to it.nextOrder },
        )

        // New note inserts after n1 (order 4), before done1
        val notePlan = RapidInputParser.computeInsertOrderPlan(existing, "note")
        assertEquals(4L, notePlan.order)
        assertEquals(
            mapOf("done1" to 5L),
            notePlan.shifts.associate { it.id to it.nextOrder },
        )
    }
}
