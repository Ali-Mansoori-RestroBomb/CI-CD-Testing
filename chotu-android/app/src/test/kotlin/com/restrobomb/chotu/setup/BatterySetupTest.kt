package com.restrobomb.chotu.setup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BatterySetupTest {

    @Test
    fun theIndianMarketBrandsAllHaveAnAutostartScreen() {
        // These are the brands that dominate the phones staff actually carry, and
        // the ones that kill background services hardest.
        for (m in listOf("Xiaomi", "Redmi", "POCO", "OPPO", "realme", "vivo", "OnePlus")) {
            assertNotNull("$m should have a known autostart screen", oemAutostartFor(m))
        }
    }

    @Test
    fun manufacturerMatchingIsCaseInsensitive() {
        assertEquals(oemAutostartFor("Xiaomi"), oemAutostartFor("xiaomi"))
        assertEquals(oemAutostartFor("OPPO"), oemAutostartFor("oppo"))
    }

    @Test
    fun redmiAndPocoUseTheXiaomiScreen() {
        // Same MIUI underneath — sold as different brands.
        assertEquals(oemAutostartFor("Xiaomi"), oemAutostartFor("Redmi"))
        assertEquals(oemAutostartFor("Xiaomi"), oemAutostartFor("POCO"))
    }

    @Test
    fun realmeUsesTheColorOsScreen() {
        assertEquals(oemAutostartFor("OPPO"), oemAutostartFor("realme"))
    }

    @Test
    fun stockAndroidHasNoOemScreenToOpen() {
        assertNull(oemAutostartFor("Google"))
        assertNull(oemAutostartFor("unknown-brand"))
    }

    @Test
    fun aFullyConfiguredStockPhoneHasNothingLeftToDo() {
        assertTrue(pendingSteps(ignoringBatteryOptimisation = true, manufacturer = "Google").isEmpty())
    }

    @Test
    fun batteryOptimisationIsListedWhenNotYetExempt() {
        val steps = pendingSteps(ignoringBatteryOptimisation = false, manufacturer = "Google")
        assertEquals(listOf(SetupStep.BATTERY_OPTIMISATION), steps)
    }

    @Test
    fun anOemPhoneAlwaysListsAutostartBecauseItCannotBeDetected() {
        // There is no API to read the OEM autostart flag, so we cannot know it is
        // done. Better to keep asking than to assume and have Chotu die at hour 3.
        val steps = pendingSteps(ignoringBatteryOptimisation = true, manufacturer = "Xiaomi")
        assertEquals(listOf(SetupStep.OEM_AUTOSTART), steps)
    }

    @Test
    fun anUnconfiguredOemPhoneListsBothInOrder() {
        val steps = pendingSteps(ignoringBatteryOptimisation = false, manufacturer = "vivo")
        assertEquals(listOf(SetupStep.BATTERY_OPTIMISATION, SetupStep.OEM_AUTOSTART), steps)
    }

    @Test
    fun everyStepCarriesInstructionsAStaffMemberCouldFollow() {
        for (step in SetupStep.values()) {
            assertTrue(step.title.isNotBlank())
            assertTrue(step.instruction.length > 20)
        }
    }
}
