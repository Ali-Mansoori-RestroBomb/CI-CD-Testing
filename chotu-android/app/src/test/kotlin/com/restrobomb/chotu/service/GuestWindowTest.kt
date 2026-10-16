package com.restrobomb.chotu.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GuestWindowTest {

    @Test
    fun opensForATableAndOwner() {
        val w = GuestWindow()
        w.open(table = 4, staffId = "cap1", nowMs = 0, maxSec = 300)
        assertTrue(w.isOpen(1_000))
        assertEquals(4, w.table)
        assertEquals("cap1", w.staffId)
    }

    @Test
    fun closesAtItsFixedDeadlineNotLater() {
        val w = GuestWindow()
        w.open(4, "cap1", nowMs = 0, maxSec = 300)
        assertTrue(w.isOpen(299_999))
        assertFalse(w.isOpen(300_001))
        assertEquals(0, w.msLeft(400_000))
    }

    @Test
    fun theDeadlineDoesNotSlide() {
        // Speech inside the window must not keep it open — 5 minutes is the cost cap.
        val w = GuestWindow()
        w.open(4, "cap1", nowMs = 0, maxSec = 300)
        w.isOpen(200_000)
        assertFalse(w.isOpen(301_000))
    }

    @Test
    fun closeShutsIt() {
        val w = GuestWindow()
        w.open(4, "cap1", 0, 300)
        w.close()
        assertFalse(w.isOpen(1))
        assertNull(w.table)
        assertNull(w.staffId)
    }

    @Test
    fun aPunchForAnotherTableLeavesThisOneOpen() {
        val w = GuestWindow()
        w.open(4, "cap1", 0, 300)
        w.closeFor(7)
        assertTrue(w.isOpen(1))
        w.closeFor(4)
        assertFalse(w.isOpen(1))
    }

    @Test
    fun aPunchWithNoTableClosesWhateverIsOpen() {
        val w = GuestWindow()
        w.open(4, "cap1", 0, 300)
        w.closeFor(null)
        assertFalse(w.isOpen(1))
    }

    @Test
    fun openingAnotherTableReopensForIt() {
        val w = GuestWindow()
        w.open(4, "cap1", 0, 300)
        w.open(9, "cap2", 100_000, 300)
        assertEquals(9, w.table)
        assertEquals("cap2", w.staffId)
        assertTrue(w.isOpen(350_000))
    }

    @Test
    fun neverOpenedIsClosed() {
        assertFalse(GuestWindow().isOpen(0))
    }
}
