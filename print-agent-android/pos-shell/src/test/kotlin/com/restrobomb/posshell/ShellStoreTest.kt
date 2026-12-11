package com.restrobomb.posshell

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.job
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * Exercises the REAL DataStore against a temp file, not a fake map — the same
 * choice tv-kds's DeviceStoreTest makes and for the same reason. The whole claim
 * of this class is "the address survives the process"; asserting that against an
 * in-memory stand-in would prove nothing about the thing that actually persists.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ShellStoreTest {

    @get:Rule
    val tmp = TemporaryFolder()

    private fun scope() = CoroutineScope(SupervisorJob() + UnconfinedTestDispatcher())

    private fun storeAt(
        scope: CoroutineScope,
        name: String = "pos_shell",
        default: String = "https://app.example.test",
    ) = ShellStore(
        PreferenceDataStoreFactory.create(scope = scope) {
            tmp.root.resolve("$name.preferences_pb")
        },
        defaultServerUrl = default,
    )

    // ---- the server URL ----

    /**
     * The injected default is returned verbatim. Deliberately NOT the BuildConfig
     * value: if this asserted the shipping constant it would still pass against a
     * ShellStore that ignored its parameter and hardcoded the same string.
     */
    @Test
    fun `a fresh install reports the default it was given, not one of its own`() = runTest {
        val store = storeAt(scope(), default = "https://staging.example.test")
        assertEquals("https://staging.example.test", store.serverUrl())
    }

    /**
     * The wiring test, separate from the one above: the no-argument production path
     * must reach BuildConfig and not some second copy of the address.
     */
    @Test
    fun `the shipped default is the BuildConfig origin`() = runTest {
        val store = ShellStore(
            PreferenceDataStoreFactory.create(scope = scope()) {
                tmp.root.resolve("shipped.preferences_pb")
            },
        )
        assertEquals(BuildConfig.DEFAULT_SERVER_URL, store.serverUrl())
    }

    /**
     * An invariant of the build, not of this class — but nothing else checks it, and
     * UrlPolicy will refuse to load a non-https cloud origin, so a DEFAULT_SERVER_URL
     * typo'd to http:// or left with a trailing slash would brick every fresh install
     * with a blank screen and no error anyone at a counter could act on.
     */
    @Test
    fun `the BuildConfig origin is a bare https origin`() {
        val url = BuildConfig.DEFAULT_SERVER_URL
        assertTrue("expected https, got '$url'", url.startsWith("https://"))
        assertFalse("a trailing slash doubles up in every URL built from it", url.endsWith("/"))
        assertFalse("the default must be an origin, not a path: '$url'", url.substringAfter("https://").contains("/"))
    }

    @Test
    fun `an operator override replaces the default`() = runTest {
        val store = storeAt(scope())
        store.saveServerUrl("https://outlet.example.test")
        assertEquals("https://outlet.example.test", store.serverUrl())
    }

    @Test
    fun `a trailing slash is stripped so every URL built from it cannot double up`() = runTest {
        val store = storeAt(scope())
        store.saveServerUrl("https://outlet.example.test/")
        assertEquals("https://outlet.example.test", store.serverUrl())
    }

    /**
     * Operators type into this field on a tablet keyboard, which loves to add a
     * trailing space. A stored " https://x " would fail every URL parse afterwards.
     */
    @Test
    fun `surrounding whitespace is stripped`() = runTest {
        val store = storeAt(scope())
        store.saveServerUrl("  https://outlet.example.test  ")
        assertEquals("https://outlet.example.test", store.serverUrl())
    }

    /**
     * Clearing the box and pressing Save must mean "go back to normal", not "this
     * till now points at the empty string". There is no other way back to the
     * default short of clearing app data.
     */
    @Test
    fun `saving an empty address returns the till to the default`() = runTest {
        val store = storeAt(scope(), default = "https://app.example.test")
        store.saveServerUrl("https://outlet.example.test")
        store.saveServerUrl("   ")
        assertEquals("https://app.example.test", store.serverUrl())
    }

    @Test
    fun `the override survives a new ShellStore over the same file — the reboot case`() = runTest {
        val firstBoot = scope()
        storeAt(firstBoot, "reboot").saveServerUrl("https://outlet.example.test")

        // Tear the first instance down: DataStore refuses two live instances over one
        // file, and a reboot is precisely "the old one is gone".
        firstBoot.cancel()
        firstBoot.coroutineContext.job.join()

        val secondBoot = scope()
        assertEquals("https://outlet.example.test", storeAt(secondBoot, "reboot").serverUrl())
    }

    // ---- the hub handoff URL, learned from the page ----

    @Test
    fun `a till that has never seen a hub has no handoff url`() = runTest {
        assertNull(storeAt(scope()).hubHandoffUrl())
    }

    /**
     * Stored verbatim, fragment and all. The web app owns this format
     * (client/src/services/hubSwitch.js buildHandoffUrl); the shell is only a
     * clipboard for it. Trimming, re-encoding or rebuilding it here is exactly the
     * cross-repo drift BoardUrl.kt's comment warns about.
     */
    @Test
    fun `the handoff url is stored byte for byte, fragment included`() = runTest {
        val store = storeAt(scope())
        val handoff = "http://192.168.0.10:7180/spot-map#rbhandoff=eyJ0YWJsZSI6IlQ1In0="
        store.saveHubHandoffUrl(handoff)
        assertEquals(handoff, store.hubHandoffUrl())
    }

    /**
     * The bridge returns null once a hub is undesignated, and that has to erase the
     * old address. A shell that kept a stale handoff URL would, on the next outage,
     * probe and possibly jump to a machine the owner has since removed.
     */
    @Test
    fun `a null from the page erases the address rather than being ignored`() = runTest {
        val store = storeAt(scope())
        store.saveHubHandoffUrl("http://192.168.0.10:7180/")
        store.saveHubHandoffUrl(null)
        assertNull(store.hubHandoffUrl())
    }

    @Test
    fun `the handoff url survives a reboot, because an outage may start during one`() = runTest {
        val firstBoot = scope()
        storeAt(firstBoot, "hub-reboot").saveHubHandoffUrl("http://10.1.2.3:7180/spot-map")
        firstBoot.cancel()
        firstBoot.coroutineContext.job.join()

        val secondBoot = scope()
        assertEquals("http://10.1.2.3:7180/spot-map", storeAt(secondBoot, "hub-reboot").hubHandoffUrl())
    }

    // ---- the failure stamp ----

    @Test
    fun `a till that has never failed over reports no failure`() = runTest {
        assertEquals(0L, storeAt(scope()).lastHubFailureAt())
    }

    @Test
    fun `a recorded failure is readable back and clearable`() = runTest {
        val store = storeAt(scope())
        store.recordHubFailure(1_700_000_000_000L)
        assertEquals(1_700_000_000_000L, store.lastHubFailureAt())
        store.clearHubFailure()
        assertEquals(0L, store.lastHubFailureAt())
    }

    // ---- the whole picture in one read ----

    /**
     * PosActivity reads all three on the failure path, where every extra suspend is
     * another chance to be cancelled halfway. One read, one consistent snapshot.
     */
    @Test
    fun `config reads all three in a single pass`() = runTest {
        val store = storeAt(scope(), default = "https://app.example.test")
        store.saveServerUrl("https://outlet.example.test")
        store.saveHubHandoffUrl("http://172.16.5.4:7180/")
        store.recordHubFailure(42L)

        val config = store.config()
        assertEquals("https://outlet.example.test", config.serverUrl)
        assertEquals("http://172.16.5.4:7180/", config.hubHandoffUrl)
        assertEquals(42L, config.lastHubFailureAt)
    }

    @Test
    fun `config falls back to the default on a fresh install`() = runTest {
        val config = storeAt(scope(), default = "https://app.example.test").config()
        assertEquals("https://app.example.test", config.serverUrl)
        assertNull(config.hubHandoffUrl)
        assertEquals(0L, config.lastHubFailureAt)
    }
}
