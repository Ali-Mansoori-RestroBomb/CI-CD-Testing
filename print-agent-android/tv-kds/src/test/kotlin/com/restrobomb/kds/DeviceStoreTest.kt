package com.restrobomb.kds

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.job
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * Exercises the REAL DataStore against a temp file, not a fake map. The point of
 * these tests is that a token survives the process — asserting that against an
 * in-memory stand-in would prove nothing about the thing that actually persists.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class DeviceStoreTest {

    @get:Rule
    val tmp = TemporaryFolder()

    private fun storeAt(scope: CoroutineScope, name: String = "kds_device") = DeviceStore(
        PreferenceDataStoreFactory.create(scope = scope) {
            tmp.root.resolve("$name.preferences_pb")
        },
    )

    @Test
    fun `an unpaired screen has no config`() = runTest {
        val store = storeAt(CoroutineScope(SupervisorJob() + UnconfinedTestDispatcher(testScheduler)))
        assertNull(store.config())
    }

    @Test
    fun `the device id is minted once and then stays put`() = runTest {
        val store = storeAt(CoroutineScope(SupervisorJob() + UnconfinedTestDispatcher(testScheduler)))
        val first = store.deviceId()
        assertTrue("expected a uuid, got '$first'", first.length >= 32)
        assertEquals(first, store.deviceId())
        assertEquals(first, store.deviceId())
    }

    @Test
    fun `a saved token is readable back`() = runTest {
        val store = storeAt(CoroutineScope(SupervisorJob() + UnconfinedTestDispatcher(testScheduler)))
        val id = store.deviceId()
        store.save("tok-1", "https://app.restrobomb.com")

        val config = store.config()
        assertNotNull(config)
        assertEquals("tok-1", config!!.token)
        assertEquals("https://app.restrobomb.com", config.serverUrl)
        assertEquals(id, config.deviceId)
    }

    @Test
    fun `a trailing slash is stripped so the board url cannot double up`() = runTest {
        val store = storeAt(CoroutineScope(SupervisorJob() + UnconfinedTestDispatcher(testScheduler)))
        store.deviceId()
        store.save("tok-1", "https://app.restrobomb.com/")
        assertEquals("https://app.restrobomb.com", store.config()!!.serverUrl)
    }

    @Test
    fun `the token survives a new DeviceStore over the same file — the reboot case`() = runTest {
        val firstBoot = CoroutineScope(SupervisorJob() + UnconfinedTestDispatcher(testScheduler))
        val first = storeAt(firstBoot, "reboot")
        first.deviceId()
        first.save("tok-reboot", "https://app.restrobomb.com")

        // Tear the first instance down: DataStore refuses two live instances over one
        // file, and a reboot is precisely "the old one is gone".
        firstBoot.cancel()
        firstBoot.coroutineContext.job.join()

        val secondBoot = CoroutineScope(SupervisorJob() + UnconfinedTestDispatcher(testScheduler))
        val afterReboot = storeAt(secondBoot, "reboot")
        assertEquals("tok-reboot", afterReboot.config()!!.token)
        assertEquals("https://app.restrobomb.com", afterReboot.config()!!.serverUrl)
    }

    @Test
    fun `unpairing drops the token but keeps the screen's identity`() = runTest {
        val store = storeAt(CoroutineScope(SupervisorJob() + UnconfinedTestDispatcher(testScheduler)))
        val id = store.deviceId()
        store.save("tok-1", "https://app.restrobomb.com")

        store.clear()

        assertNull("a cleared screen must fall back to the pairing gate", store.config())
        assertEquals(
            "re-pairing the same TV must reuse its id, or it leaves an orphan row in kdsDevices[]",
            id,
            store.deviceId(),
        )
    }
}
