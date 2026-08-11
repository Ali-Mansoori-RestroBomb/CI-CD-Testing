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

    /**
     * The claim limiter is 5 per minute per IP, and every screen in a kitchen
     * shares one NAT IP. Seconds of backoff cannot clear that window, so a 429
     * waits out the whole minute instead of hammering it and staying limited.
     */
    const val RATE_LIMIT_COOLDOWN_MS = 60_000L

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
 *   [State.Retrying]  — transient failure; retrying on its own, with a [RetryCause]
 *                       so "no network" and "wrong address" do not read alike
 *   [State.Rejected]  — the operator has to do something. Retrying cannot fix
 *                       it, so it does not.
 *
 * No user-facing strings live here: states carry causes, and PairingActivity
 * maps them to `strings.xml`.
 */
class PairingViewModel(
    private val store: DeviceStore,
    private val appVersion: String = BuildConfig.VERSION_NAME,
    private val defaultServerUrl: String = BuildConfig.DEFAULT_SERVER_URL,
    /** Injected so tests drive the wire without a device. Production: HttpPoster. */
    private val posterFor: (String) -> suspend (String, String) -> String =
        { origin -> HttpPoster(origin)::post },
) : ViewModel() {

    /** Why a claim is being retried. Each reads differently to the operator. */
    enum class RetryCause { UNREACHABLE, RATE_LIMITED, NOT_OUR_SERVER }

    /** Why a claim stopped. Each needs a different thing from the operator. */
    sealed class Failure {
        /** The server refused the code, in its own words. */
        data class CodeRefused(val serverMessage: String) : Failure()

        /**
         * The origin is `http://`. Android blocks cleartext from targetSdk 28
         * and this app ships no network-security config, so it can never
         * connect — telling the operator to wait for a retry would be a lie.
         */
        data object InsecureOrigin : Failure()
    }

    sealed class State {
        data object Loading : State()
        data class Paired(val config: DeviceConfig) : State()
        data class NeedsCode(val serverUrl: String, val deviceId: String) : State()
        data object Claiming : State()
        data class Retrying(val attempt: Int, val nextRetryInMs: Long, val cause: RetryCause) : State()
        data class Rejected(val failure: Failure) : State()
    }

    private val _state = MutableStateFlow<State>(State.Loading)
    val state: StateFlow<State> = _state

    /** Kept so the operator can point a screen at staging or a self-hosted outlet. */
    private var serverUrl: String = defaultServerUrl
    private var deviceId: String = ""
    private var claimJob: Job? = null

    /**
     * Read the stored token and decide where this launch goes.
     *
     * Runs on every onStart, not just the first, so returning from the board
     * after an unpair lands on the entry field. That means it must not walk over
     * a claim already in flight: someone presses HOME during a retry loop, comes
     * back, and the screen would drop to NeedsCode with a Pair button that does
     * nothing (submit() refuses while claimJob is alive).
     */
    fun start() {
        val current = _state.value
        if (current !is State.Loading && current !is State.NeedsCode && current !is State.Paired) return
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
     * Keeps retrying transient failures on its own; stops dead when only the
     * operator can move things forward.
     */
    fun submit(code: String) {
        if (claimJob?.isActive == true) return
        val trimmed = code.trim()
        if (trimmed.isEmpty()) return

        if (!serverUrl.startsWith("https://", ignoreCase = true)) {
            _state.value = State.Rejected(Failure.InsecureOrigin)
            return
        }

        claimJob = viewModelScope.launch {
            val api = PairingApi(posterFor(serverUrl))
            var attempt = 0
            while (true) {
                _state.value = State.Claiming
                val outcome = try {
                    api.claim(code = trimmed, deviceId = deviceId, appVersion = appVersion)
                } catch (ce: CancellationException) {
                    throw ce
                } catch (t: Throwable) {
                    attempt += 1
                    val cause = when (t) {
                        is ClaimRateLimitedException -> RetryCause.RATE_LIMITED
                        is NotOurServerException -> RetryCause.NOT_OUR_SERVER
                        else -> RetryCause.UNREACHABLE
                    }
                    val wait = if (cause == RetryCause.RATE_LIMITED) {
                        maxOf(Backoff.RATE_LIMIT_COOLDOWN_MS, Backoff.delayMs(attempt))
                    } else {
                        Backoff.delayMs(attempt)
                    }
                    _state.value = State.Retrying(attempt, wait, cause)
                    delay(wait)
                    continue
                }

                when (outcome) {
                    is ClaimOutcome.Rejected -> {
                        // Definitive. The code is wrong, expired, or already claimed by
                        // another screen — only a fresh code from the dashboard helps.
                        // The server's own wording says which.
                        _state.value = State.Rejected(Failure.CodeRefused(outcome.serverMessage))
                        return@launch
                    }

                    is ClaimOutcome.Paired -> {
                        // The operator's origin wins over the server's `serverUrl` echo. That
                        // echo is PUBLIC_API_BASE_URL/API_BASE_URL and falls back to a
                        // hardcoded host when neither is set (pairing.controller.js), which
                        // would point a correctly-configured TV at the wrong deployment. The
                        // print agent makes the same call for the same reason.
                        store.save(outcome.result.token, serverUrl)
                        _state.value = State.Paired(DeviceConfig(outcome.result.token, serverUrl, deviceId))
                        return@launch
                    }
                }
            }
        }
    }

    /** Operator gave up on a retry loop, or wants to correct a typo. */
    fun cancelClaim() {
        claimJob?.cancel()
        claimJob = null
        _state.value = State.NeedsCode(serverUrl, deviceId)
    }
}
