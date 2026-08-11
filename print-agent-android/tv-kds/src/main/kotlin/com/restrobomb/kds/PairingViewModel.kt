package com.restrobomb.kds

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * How long to wait before retrying a claim that failed for a transient reason.
 *
 * 1s, 2s, 4s, 8s, 16s, then 30s forever. The cap matters more than the curve: a
 * TV mounted on a kitchen wall is unattended, so once the Wi-Fi comes back the
 * pairing must complete without anyone walking over to press anything, and a
 * doubling-without-cap backoff would leave it idle for hours.
 */
internal object Backoff {
    const val MAX_MS = 30_000L
    fun delayMs(attempt: Int): Long {
        require(attempt >= 1) { "attempt is 1-based" }
        if (attempt >= 6) return MAX_MS
        return (1_000L shl (attempt - 1)).coerceAtMost(MAX_MS)
    }
}

/**
 * The pairing screen's state machine.
 *
 * The states are the ones a kitchen actually reaches, in order:
 *   [State.Loading]   — reading the stored token on launch
 *   [State.Paired]    — already paired; the activity goes straight to the board
 *   [State.NeedsCode] — not paired; show the entry field
 *   [State.Claiming]  — a code was submitted
 *   [State.Retrying]  — network down mid-claim; retrying on its own
 *   [State.Rejected]  — wrong / expired / already-used code; ask the dashboard
 *                       for a new one. Retrying cannot fix this, so it does not.
 */
class PairingViewModel(
    private val store: DeviceStore,
    private val appVersion: String = BuildConfig.VERSION_NAME,
    private val defaultServerUrl: String = BuildConfig.DEFAULT_SERVER_URL,
    /** Injected so tests drive the wire without a device. Production: HttpPoster. */
    private val posterFor: (String) -> suspend (String, String) -> String =
        { origin -> HttpPoster(origin)::post },
) : ViewModel() {

    sealed class State {
        data object Loading : State()
        data class Paired(val config: DeviceConfig) : State()
        data class NeedsCode(val serverUrl: String, val deviceId: String) : State()
        data object Claiming : State()
        data class Retrying(val attempt: Int, val nextRetryInMs: Long) : State()
        data class Rejected(val message: String) : State()
    }

    private val _state = MutableStateFlow<State>(State.Loading)
    val state: StateFlow<State> = _state

    /** Kept so the operator can point a screen at staging or a self-hosted outlet. */
    private var serverUrl: String = defaultServerUrl
    private var deviceId: String = ""
    private var claimJob: Job? = null

    /** Read the stored token and decide where this launch goes. */
    fun start() {
        viewModelScope.launch {
            deviceId = store.deviceId()
            val config = store.config()
            _state.value = if (config != null) {
                State.Paired(config)
            } else {
                State.NeedsCode(serverUrl, deviceId)
            }
        }
    }

    fun setServerUrl(url: String) {
        val trimmed = url.trim().trimEnd('/')
        if (trimmed.isEmpty()) return
        serverUrl = trimmed
        if (_state.value is State.NeedsCode) _state.value = State.NeedsCode(serverUrl, deviceId)
    }

    /**
     * Submit the code the owner read off the dashboard.
     *
     * Keeps retrying transient failures on its own; stops dead on a rejection.
     */
    fun submit(code: String) {
        if (claimJob?.isActive == true) return
        val trimmed = code.trim()
        if (trimmed.isEmpty()) return

        claimJob = viewModelScope.launch {
            val api = PairingApi(posterFor(serverUrl))
            var attempt = 0
            while (true) {
                _state.value = State.Claiming
                val result = try {
                    api.claim(code = trimmed, deviceId = deviceId, appVersion = appVersion)
                } catch (ce: CancellationException) {
                    throw ce
                } catch (_: Throwable) {
                    // Transient: unreachable server, 5xx, unparseable body. Wait and retry.
                    attempt += 1
                    val wait = Backoff.delayMs(attempt)
                    _state.value = State.Retrying(attempt, wait)
                    delay(wait)
                    continue
                }

                if (result == null) {
                    // Definitive. The code is wrong, expired, or already claimed by
                    // another screen — only a fresh code from the dashboard helps.
                    _state.value = State.Rejected(
                        "That code did not work. Start pairing again in the dashboard and enter the new code.",
                    )
                    return@launch
                }

                // The operator's origin wins over the server's `serverUrl` echo. That echo
                // is PUBLIC_API_BASE_URL/API_BASE_URL and falls back to a hardcoded host
                // when neither is set (pairing.controller.js), which would point a
                // correctly-configured TV at the wrong deployment. The print agent makes
                // the same call for the same reason.
                store.save(result.token, serverUrl)
                _state.value = State.Paired(DeviceConfig(result.token, serverUrl, deviceId))
                return@launch
            }
        }
    }

    /** Operator gave up on a retry loop, or wants to correct a typo. */
    fun cancelClaim() {
        claimJob?.cancel()
        claimJob = null
        _state.value = State.NeedsCode(serverUrl, deviceId)
    }

    /** Back to the entry field after a rejection. */
    fun dismissRejection() {
        if (_state.value is State.Rejected) _state.value = State.NeedsCode(serverUrl, deviceId)
    }

    /**
     * Unpair this screen.
     *
     * The one recovery path on the TV itself. A screen revoked from the dashboard
     * cannot be told so — the board runs in Chrome, and every device-scoped route
     * is under /restaurants/:restaurantId/, an id the claim response never gives
     * us — so someone standing at the TV unpairs it and enters a fresh code.
     */
    fun unpair() {
        viewModelScope.launch {
            claimJob?.cancel()
            claimJob = null
            store.clear()
            _state.value = State.NeedsCode(serverUrl, deviceId)
        }
    }
}
