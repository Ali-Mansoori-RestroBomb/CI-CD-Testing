package com.restrobomb.chotu.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PeopleTest {
    private val rajesh = Person("s1", "r1", "Rajesh", "c-raj")
    private val meena = Person("s2", "r1", "Meena", "c-mee")

    @Test
    fun peopleCheckInOneAfterAnother() {
        val r = rosterAfterCheckIn(rosterAfterCheckIn(emptyList(), rajesh), meena)
        assertEquals(listOf("s1", "s2"), r.map { it.staffId })
    }

    @Test
    fun checkingInAgainRefreshesTheLoginNotADuplicate() {
        val r = rosterAfterCheckIn(listOf(rajesh, meena), rajesh.copy(cookie = "c-new"))
        assertEquals(2, r.size)
        assertEquals("c-new", r.first { it.staffId == "s1" }.cookie)
    }

    @Test
    fun aLoginForAnotherOutletReplacesEveryone() {
        val other = Person("s9", "r2", "Asha", "c-ash")
        assertEquals(listOf("s9"), rosterAfterCheckIn(listOf(rajesh, meena), other).map { it.staffId })
    }

    @Test
    fun checkOutRemovesOnlyThatPerson() {
        assertEquals(listOf("s2"), rosterAfterCheckOut(listOf(rajesh, meena), "s1").map { it.staffId })
    }

    @Test
    fun rosterSurvivesARoundTripAndCorruptionIsEmpty() {
        assertEquals(listOf(rajesh, meena), PeopleStore.decode(PeopleStore.encode(listOf(rajesh, meena))))
        assertTrue(PeopleStore.decode("not json").isEmpty())
        assertTrue(PeopleStore.decode(null).isEmpty())
    }
}
