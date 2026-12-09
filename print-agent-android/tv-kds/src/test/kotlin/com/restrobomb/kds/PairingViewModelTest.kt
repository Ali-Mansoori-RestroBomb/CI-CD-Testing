package com.restrobomb.kds

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.IOException

/**
 * The pairing state machine, driven over virtual time.
 *
 * The seam under test is the injected poster — the same one the brief designed
 * into PairingApi — so the retry curve, the stored token and the give-up-on-a-bad-
 * code rule are all asserted against the real ViewModel and the real DataStore.
 * Only the socket is stood in for.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PairingViewModelTest {

    @get:Rule
    val tmp = TemporaryFolder()

    private val dispatcher = StandardTestDispatcher()

    @Before fun setUp() = Dispatchers.setMain(dispatcher)
    @After fun tearDown() = Dispatchers.resetMain()

    private fun TestScope.newStore(name: String = "vm") = DeviceStore(
        PreferenceDataStoreFactory.create(
            scope = CoroutineScope(SupervisorJob() + UnconfinedTestDispatcher(testScheduler)),
        ) { tmp.root.resolve("$name.preferences_pb") },
    )

    /** Records every call so a test can assert the wire body and the retry count. */
    private class RecordingPoster(
        private val respond: (attempt: Int) -> String,
    ) : (String) -> suspend (String, String) -> String {
        val origins = mutableListOf<String>()
        val paths = mutableListOf<String>()
        val bodies = mutableListOf<String>()
        override fun invoke(origin: String): suspend (String, String) -> String = { path, body ->
            origins += origin
            paths += path
            bodies += body
            respond(bodies.size)
        }
    }

    private fun ok(token: String = "tok-1", serverUrl: String = "https://echo.example") =
        """{"token":"$token","serverUrl":"$serverUrl"}"""

    private val rejected = """{"error":"That code is not valid. Ask for a new one."}"""

    // ---- launch routing -----------------------------------------------------

    @Test
    fun `an unpaired screen asks for a code`() = runTest {
        val vm = PairingViewModel(newStore(), "1.0.0", "https://app.restrobomb.com", RecordingPoster { ok() })

        vm.start()
        advanceUntilIdle()

        val state = vm.state.value
        assertTrue("$state", state is PairingViewModel.State.NeedsCode)
        assertEquals("https://app.restrobomb.com", (state as PairingViewModel.State.NeedsCode).serverUrl)
        assertTrue("a screen must know its own id before it claims", state.deviceId.isNotEmpty())
    }

    @Test
    fun `an already-paired screen goes straight to the board`() = runTest {
        val store = newStore()
        store.deviceId()
        store.save("tok-existing", "https://app.restrobomb.com")
        val vm = PairingViewModel(store, "1.0.0", "https://app.restrobomb.com", RecordingPoster { ok() })

        vm.start()
        advanceUntilIdle()

        val state = vm.state.value
        assertTrue("$state", state is PairingViewModel.State.Paired)
        assertEquals("tok-existing", (state as PairingViewModel.State.Paired).config.token)
    }

    // ---- the claim ----------------------------------------------------------

    @Test
    fun `a successful claim stores the token and shows the board`() = runTest {
        val store = newStore()
        val poster = RecordingPoster { ok(token = "tok-live") }
        val vm = PairingViewModel(store, "1.0.0", "https://app.restrobomb.com", poster)
        vm.start()
        advanceUntilIdle()

        vm.submit("ABC234")
        advanceUntilIdle()

        assertTrue("${vm.state.value}", vm.state.value is PairingViewModel.State.Paired)
        assertEquals("tok-live", store.config()!!.token)

        assertEquals(1, poster.bodies.size)
        assertEquals("/api/v1/kds/pair/claim", poster.paths.single())
        val body = JSONObject(poster.bodies.single())
        assertEquals("ABC234", body.getString("code"))
        assertEquals("android_tv", body.getString("platform"))
        assertEquals("1.0.0", body.getString("appVersion"))
        assertEquals(store.config()!!.deviceId, body.getString("deviceId"))
    }

    @Test
    fun `the operator's origin is stored, not the server's echo`() = runTest {
        // pairing.controller.js echoes PUBLIC_API_BASE_URL/API_BASE_URL and falls back to a
        // hardcoded host when neither is set. A TV that trusted it would leave a correctly
        // configured deployment for the wrong one.
        val store = newStore()
        val poster = RecordingPoster { ok(serverUrl = "https://api.restrobomb.com") }
        val vm = PairingViewModel(store, "1.0.0", "https://app.restrobomb.com", poster)
        vm.start()
        advanceUntilIdle()

        vm.setServerUrl("https://staging.restrobomb.com/")
        vm.submit("ABC234")
        advanceUntilIdle()

        assertEquals("https://staging.restrobomb.com", store.config()!!.serverUrl)
        assertEquals("https://staging.restrobomb.com", poster.origins.single())
    }

    @Test
    fun `a rejected code stops dead — retrying cannot make a wrong code right`() = runTest {
        val store = newStore()
        val poster = RecordingPoster { rejected }
        val vm = PairingViewModel(store, "1.0.0", "https://app.restrobomb.com", poster)
        vm.start()
        advanceUntilIdle()

        vm.submit("BADBAD")
        advanceUntilIdle()

        val state = vm.state.value
        assertTrue("$state", state is PairingViewModel.State.Rejected)
        // The server's wording reaches the screen: "expired" and "already claimed"
        // need different things from the operator.
        assertEquals(
            "That code is not valid. Ask for a new one.",
            ((state as PairingViewModel.State.Rejected).failure
                as PairingViewModel.Failure.CodeRefused).serverMessage,
        )
        assertEquals("one attempt, no retry loop", 1, poster.bodies.size)
        assertNull("nothing may be stored for a code the server refused", store.config())
    }

    @Test
    fun `a rate-limited claim waits out the window instead of calling the code dead`() = runTest {
        // 5/min/IP, and every screen in a kitchen shares one NAT IP — so pairing a
        // second TV trips the limiter on a perfectly good code.
        val poster = RecordingPoster { attempt ->
            if (attempt == 1) throw ClaimRateLimitedException() else ok()
        }
        val store = newStore()
        val vm = PairingViewModel(store, "1.0.0", "https://app.restrobomb.com", poster)
        vm.start()
        advanceUntilIdle()

        val seen = mutableListOf<PairingViewModel.State>()
        backgroundScope.launch(dispatcher) { vm.state.collect { seen += it } }

        val startedAt = testScheduler.currentTime
        vm.submit("ABC234")
        advanceUntilIdle()

        val retry = seen.filterIsInstance<PairingViewModel.State.Retrying>().single()
        assertEquals(PairingViewModel.RetryCause.RATE_LIMITED, retry.cause)
        assertEquals("seconds of backoff cannot clear a per-minute window", 60_000L, retry.nextRetryInMs)
        assertEquals(60_000L, testScheduler.currentTime - startedAt)
        assertTrue("${vm.state.value}", vm.state.value is PairingViewModel.State.Paired)
        assertEquals("tok-1", store.config()!!.token)
    }

    @Test
    fun `a wrong address does not read as no network`() = runTest {
        val poster = RecordingPoster { attempt ->
            // An nginx 404 page: something answered, but not our server.
            if (attempt == 1) "<html>404</html>" else ok()
        }
        val vm = PairingViewModel(newStore(), "1.0.0", "https://app.restrobomb.com", poster)
        vm.start()
        advanceUntilIdle()

        val seen = mutableListOf<PairingViewModel.State>()
        backgroundScope.launch(dispatcher) { vm.state.collect { seen += it } }

        vm.submit("ABC234")
        advanceUntilIdle()

        assertEquals(
            PairingViewModel.RetryCause.NOT_OUR_SERVER,
            seen.filterIsInstance<PairingViewModel.State.Retrying>().single().cause,
        )
    }

    @Test
    fun `an http origin is refused up front rather than retried forever`() = runTest {
        // targetSdk 34 blocks cleartext and this app ships no network-security config,
        // so an http:// address can never connect. Retrying it would be a lie, and the
        // editable address field exists precisely so someone will type one.
        val poster = RecordingPoster { ok() }
        val vm = PairingViewModel(newStore(), "1.0.0", "https://app.restrobomb.com", poster)
        vm.start()
        advanceUntilIdle()

        vm.setServerUrl("http://192.168.1.50:5000")
        vm.submit("ABC234")
        advanceUntilIdle()

        val state = vm.state.value
        assertTrue("$state", state is PairingViewModel.State.Rejected)
        assertTrue(
            "$state",
            (state as PairingViewModel.State.Rejected).failure is PairingViewModel.Failure.InsecureOrigin,
        )
        assertEquals("nothing should have gone on the wire", 0, poster.bodies.size)
    }

    @Test
    fun `a second code can be entered after a rejection`() = runTest {
        val store = newStore()
        val poster = RecordingPoster { attempt -> if (attempt == 1) rejected else ok(token = "tok-2nd") }
        val vm = PairingViewModel(store, "1.0.0", "https://app.restrobomb.com", poster)
        vm.start()
        advanceUntilIdle()
        vm.submit("BADBAD")
        advanceUntilIdle()
        assertTrue(vm.state.value is PairingViewModel.State.Rejected)

        vm.submit("GOOD23")
        advanceUntilIdle()

        assertTrue("${vm.state.value}", vm.state.value is PairingViewModel.State.Paired)
        assertEquals("tok-2nd", store.config()!!.token)
    }

    @Test
    fun `coming back from the board mid-retry does not strand the claim`() = runTest {
        // HOME during a retry loop, then back. onStart calls start() again; if that
        // reset the state to NeedsCode the Pair button would be live but inert,
        // because submit() refuses while a claim job is still running.
        val poster = RecordingPoster { throw IOException("offline") }
        val vm = PairingViewModel(newStore(), "1.0.0", "https://app.restrobomb.com", poster)
        vm.start()
        advanceUntilIdle()
        vm.submit("ABC234")
        testScheduler.advanceTimeBy(1_500)
        assertTrue("${vm.state.value}", vm.state.value is PairingViewModel.State.Retrying)

        vm.start()
        testScheduler.advanceTimeBy(1)

        assertTrue("${vm.state.value}", vm.state.value is PairingViewModel.State.Retrying)
        // This poster never recovers, so stop the loop rather than let runTest drain
        // an infinite retry at teardown.
        vm.cancelClaim()
        advanceUntilIdle()
    }

    // ---- network down -------------------------------------------------------

    @Test
    fun `a screen with no network keeps trying on its own, backing off 1-2-4 seconds`() = runTest {
        val store = newStore()
        // Fails three times — a TV that booted before its Wi-Fi did — then succeeds.
        val poster = RecordingPoster { attempt ->
            if (attempt <= 3) throw IOException("connect refused") else ok()
        }
        val vm = PairingViewModel(store, "1.0.0", "https://app.restrobomb.com", poster)
        vm.start()
        advanceUntilIdle()

        val seen = mutableListOf<PairingViewModel.State>()
        backgroundScope.launch(dispatcher) { vm.state.collect { seen += it } }

        val startedAt = testScheduler.currentTime
        vm.submit("ABC234")
        advanceUntilIdle()

        assertEquals("waited 1s + 2s + 4s", 7_000L, testScheduler.currentTime - startedAt)
        assertEquals(4, poster.bodies.size)
        assertTrue("${vm.state.value}", vm.state.value is PairingViewModel.State.Paired)
        assertEquals("tok-1", store.config()!!.token)

        val waits = seen.filterIsInstance<PairingViewModel.State.Retrying>().map { it.nextRetryInMs }
        assertEquals(listOf(1_000L, 2_000L, 4_000L), waits)
    }

    @Test
    fun `an operator can stop a retry loop and get the entry field back`() = runTest {
        val poster = RecordingPoster { throw IOException("offline") }
        val vm = PairingViewModel(newStore(), "1.0.0", "https://app.restrobomb.com", poster)
        vm.start()
        advanceUntilIdle()

        vm.submit("ABC234")
        testScheduler.advanceTimeBy(1_500)   // one failure, now waiting out the backoff
        val callsBeforeCancel = poster.bodies.size

        vm.cancelClaim()
        advanceUntilIdle()

        assertTrue("${vm.state.value}", vm.state.value is PairingViewModel.State.NeedsCode)
        assertEquals("the loop must actually stop, not just repaint", callsBeforeCancel, poster.bodies.size)
    }

    // ---- revocation ---------------------------------------------------------

    @Test
    fun `a revoked screen unpaired at the TV comes back to the code entry`() = runTest {
        // The production sequence: KdsActivity's "Unpair this screen" clears the store
        // and returns to PairingActivity, whose onStart calls start() again.
        val store = newStore()
        store.deviceId()
        store.save("tok-revoked", "https://app.restrobomb.com")
        val vm = PairingViewModel(store, "1.0.0", "https://app.restrobomb.com", RecordingPoster { ok() })
        vm.start()
        advanceUntilIdle()
        assertTrue(vm.state.value is PairingViewModel.State.Paired)

        store.clear()
        vm.start()
        advanceUntilIdle()

        assertTrue("${vm.state.value}", vm.state.value is PairingViewModel.State.NeedsCode)
        assertNull(store.config())
    }

    // ---- backoff curve ------------------------------------------------------

    @Test
    fun `backoff doubles then holds at 30 seconds so an unattended screen still recovers`() {
        assertEquals(1_000L, Backoff.delayMs(1))
        assertEquals(2_000L, Backoff.delayMs(2))
        assertEquals(4_000L, Backoff.delayMs(3))
        assertEquals(8_000L, Backoff.delayMs(4))
        assertEquals(16_000L, Backoff.delayMs(5))
        assertEquals(30_000L, Backoff.delayMs(6))
        assertEquals(30_000L, Backoff.delayMs(50))
        assertEquals(30_000L, Backoff.delayMs(5_000))
    }
}
